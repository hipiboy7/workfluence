import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DOCK,
  DOCK_ERRORS,
  askSessionId,
  dockTarget,
  encodeDockUserName,
  filterRequestHeaders,
  filterResponseHeaders,
  isDockUrl,
  type DockErrorCode,
} from '@workfluence/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { AuditService } from '../audit/audit.service';
import { checkSession, liveSession } from '../auth/session-check';
import type { SessionMiddlewares } from '../auth/session-middleware';
import { logLine } from '../common/log-line';
import { currentRequest } from '../common/request-context';
import { RevocationBus } from '../common/revocation.bus';
import { DB, type Db } from '../db/db.module';
import type { UserRow } from '../db/schema';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';
import { DockHealth } from './dock.health';
import { DOCK_UPSTREAM, type DockUpstream } from './dock.upstream';

/** 기다림과 재판정의 주기 — 시험이 짧게 준다 */
export class DockRelayConfig {
  constructor(
    readonly timeoutMs: number,
    readonly recheckMs: number = DOCK.recheckMs,
    /** 답을 먼저 마친 요청의 남은 본문을 읽어 버리는 시간. 넘으면 연결을 닫는다 — 끝없는 본문에 매이지 않게 */
    readonly drainMs: number = 10_000,
  ) {}
}

/** 열려 있는 중계 하나. 세션을 읽은 **직후에** 적는다 — 판정하는 사이 세션이 끊겨도 놓치지 않게 */
type Slot = {
  userId: string;
  sid: string;
  checkedAt: number;
  /** 세션이 끝났다 — 판정이 아직이면 401로, 흐르던 중이면 끊는다 */
  revoked: boolean;
  /** 끊는 법. 아직 모듈에 가지 않았으면 없다 */
  cut: (() => void) | null;
};

const READS = new Set(['GET', 'HEAD']);

/**
 * 도킹의 중계 (P25_설계서_Dock C절, 규격 5절). `/dock/…`를 받아 세션을 보고 머리말을 새로 만들어 모듈에 흘려보내고, 답을 오는 대로 돌려준다.
 *
 * **미들웨어 하나이고 여기서 끝난다**(`bootstrap.ts`) — JSON 본문 처리기·Nest의 가드·SPA 정적 서빙이 `/dock/`을 보지 않는다. 그래서 가드가 하던 것(세션·
 * 활성·비밀번호 변경 강제·CSRF)을 여기서 한다. 본문과 답은 **읽지도 모으지도 않는다** — 세는 것은 바이트 수뿐이다.
 */
@Injectable()
export class DockRelay implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Dock');
  private readonly slots = new Set<Slot>();
  private unsubscribe?: () => void;
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(DOCK_UPSTREAM) private readonly upstream: DockUpstream,
    private readonly health: DockHealth,
    private readonly users: UsersService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly revocation: RevocationBus,
    private readonly config: DockRelayConfig,
  ) {}

  onModuleInit(): void {
    if (!this.health.enabled) return;
    this.unsubscribe = this.revocation.onRevoke((userId, sid) => {
      this.closeWhere((s) => s.userId === userId && (sid === undefined || s.sid === sid), '세션 파기', userId);
      // 한 기기의 로그아웃에는 보내지 않는다 (규격 6절). 기다리지 않는다 — 세션을 끊는 일이 모듈에 묶이지 않게
      if (sid === undefined) void this.stop(userId);
    });
    this.timer = setInterval(() => void this.recheck(), this.config.recheckMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.unsubscribe?.();
    for (const s of this.slots) s.cut?.();
  }

  /** 지금 열린 중계 수 — 시험과 운영 점검용 */
  get openCount(): number {
    return this.slots.size;
  }

  handler(sessions: SessionMiddlewares): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
      // **원래 주소로 본다** — 라우터가 접거나 푼 주소가 아니다 (C.2)
      if (!isDockUrl(req.originalUrl)) return next();
      // 앞의 보안 머리말이 붙인 우리 화면의 CSP를 규격의 것으로 바꾼다 — 스스로 답하는 오류에도 붙는다 (H-10)
      res.setHeader('Content-Security-Policy', DOCK.csp);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'no-store');
      if (!this.health.enabled) return this.refuse(req, res, 'OFF');
      // **읽기는 세션을 늘리지 않는다** (FR-2805) — 칸이 스스로 여는 SSE와 주기 요청이 유휴 만료를 없앤다. 질문을 보내는 것은 사람이 한 일이다
      const session = READS.has(req.method) ? sessions.quiet : sessions.normal;
      session(req, res, (err?: unknown) => {
        if (err) {
          this.log.error(logLine('dock.proxy_failed', '도킹의 세션을 읽지 못했다', { code: 'INTERNAL', method: req.method }, err));
          return this.refuse(req, res, 'INTERNAL');
        }
        this.enter(req, res).catch((e: unknown) => {
          this.log.error(logLine('dock.proxy_failed', '도킹 중계에서 예기치 못한 오류', { code: 'INTERNAL', method: req.method }, e));
          this.refuse(req, res, 'INTERNAL');
        });
      });
    };
  }

  /** 규격 5.1의 차례대로 — 사용자 → 메서드 → CSRF → 주소 → 크기. 다 맞으면 넘긴다 */
  private async enter(req: Request, res: Response): Promise<void> {
    // **세션을 읽는 사이 끊겼으면 `close`는 이미 지나갔다** — 지금 자리를 잡으면 아무도 비우지 않아, 여덟 번이면 그 사람이 재기동까지 429다.
    // 여기부터 `close`를 거는 데까지 기다림(await)이 없어야 한다
    if (res.destroyed || res.closed || req.socket.destroyed) return;
    if (!req.session?.userId) return this.refuse(req, res, 'AUTH');
    const slot: Slot = { userId: req.session.userId, sid: req.sessionID, checkedAt: Date.now(), revoked: false, cut: null };
    const mine = [...this.slots].filter((s) => s.userId === slot.userId).length;
    this.slots.add(slot);
    res.on('close', () => this.slots.delete(slot));

    const checked = await checkSession(req.session, this.users, this.settings);
    if (!checked.ok || slot.revoked) return this.refuse(req, res, 'AUTH');
    if (checked.user.mustChangePassword) return this.refuse(req, res, 'FORBIDDEN');
    if (!(DOCK.methods as readonly string[]).includes(req.method)) {
      res.setHeader('Allow', DOCK.methods.join(', '));
      return this.refuse(req, res, 'METHOD');
    }
    if (!READS.has(req.method) && !fromOurPage(req)) return this.refuse(req, res, 'CSRF');
    const target = dockTarget(req.originalUrl);
    if (!target.ok) return this.refuse(req, res, target.error);
    if (Number(req.headers['content-length'] ?? 0) > DOCK.bodyMaxBytes) return this.refuse(req, res, 'TOO_LARGE');
    if (mine >= DOCK.maxPerUser) return this.refuse(req, res, 'TOO_MANY');
    // 판이 다른 모듈은 쓰지 않는다 (규격 6절). 닿지 않는 것은 그대로 보내 본다 — 막 살아났을 수 있다
    if ((await this.health.check()).reason === 'contract') return this.refuse(req, res, 'BAD_UPSTREAM');
    // **넘기기 직전에 세션 행을 다시 읽는다** — 행을 읽은 뒤 자리를 잡기 전에 온 파기는 버스가 놓친다(닫을 자리가 아직 없다). 이 조회 뒤의 파기는
    // `revoked`가 잡는다: 여기부터 넘기는 데까지 기다림이 없다
    const live = await liveSession(this.db, this.settings, slot.sid);
    if (!live || slot.revoked) return this.refuse(req, res, 'AUTH');
    if (res.destroyed) return;
    this.forward(req, res, slot, checked.user, target);
  }

  private forward(req: Request, res: Response, slot: Slot, user: UserRow, target: { url: string; rest: string }): void {
    const started = performance.now();
    const hasBody = !READS.has(req.method);
    let bytes = 0;
    let done = false;
    let timer: NodeJS.Timeout | undefined;

    const askId = askSessionId(req.method, target.rest);
    let asked = askId === null;
    // 모듈의 답 상태. 본문이 아직 오는 중이면 **기억만 하고** 적지 않는다 — 그때의 바이트 수는 보낸 것보다 적다
    let answered: number | null = null;
    let bodyEnded = !hasBody;
    /** 한 번만 적는다 — 본문이 끝났거나 중계가 끝날 때 */
    const recordAsk = (status: number | null) => {
      if (asked) return;
      asked = true;
      this.recordAsk(user.id, askId as string, bytes, answered ?? status, req.ip ?? null);
    };

    let up: ClientRequest;
    try {
      up = this.upstream.open(req.method, target.url, this.headersFor(req, user, hasBody));
    } catch (e) {
      // 머리말에 실을 수 없는 글자 — 받은 요청 탓이다
      this.log.warn(logLine('dock.proxy_failed', '모듈에 보낼 요청을 만들지 못했다', { code: 'BAD_PATH', method: req.method }, e));
      return this.refuse(req, res, 'BAD_PATH');
    }

    const finish = () => {
      done = true;
      clearTimeout(timer);
      up.destroy();
      // 남은 본문은 버리며 읽는다 — 읽지 않으면 이 연결의 다음 요청이 막힌다
      req.resume();
    };
    const fail = (code: DockErrorCode, err?: unknown) => {
      if (done) return;
      const cutShort = res.headersSent;
      finish();
      recordAsk(cutShort ? res.statusCode : DOCK_ERRORS[code].status);
      if (code !== 'TOO_LARGE') {
        this.health.forget();
        this.log.warn(
          logLine(
            'dock.proxy_failed',
            cutShort ? '모듈의 답이 가운데서 끊겼다' : '모듈에 넘기지 못했다',
            { code, method: req.method, status: cutShort ? res.statusCode : DOCK_ERRORS[code].status, bytes, durationMs: Math.round(performance.now() - started) },
            err,
          ),
        );
      }
      // 이미 흘려보내던 답은 되돌릴 수 없다 — 연결을 끊어 잘렸음을 알린다(조용히 끝내면 온전한 답으로 보인다)
      if (cutShort) res.destroy();
      else this.refuse(req, res, code);
    };
    // 첫 답을 기다리는 시간 — **본문이 흐르는 동안은 다시 센다.** 15 MiB를 느린 망으로 올리는 것은 모듈이 늦은 것이 아니다
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('UPSTREAM_TIMEOUT'), this.config.timeoutMs);
    };

    slot.cut = () => {
      if (done) return;
      const started = res.headersSent;
      finish();
      recordAsk(null);
      if (started) res.destroy();
      else this.refuse(req, res, 'AUTH');
    };
    // 받는 쪽이 끊으면 모듈 쪽도 바로 끊는다 (H-07). 다 보낸 뒤의 `close`에도 온다 — 모듈이 본문을 다 받지 않고 답했으면 여기서 정리된다
    res.on('close', () => {
      if (done) return;
      recordAsk(res.headersSent ? res.statusCode : null);
      finish();
    });

    up.on('error', (e: NodeJS.ErrnoException) => fail(e.code?.startsWith('HPE_') ? 'BAD_UPSTREAM' : 'UPSTREAM_DOWN', e));
    // 101 — 규격은 WebSocket을 쓰지 않는다
    up.on('upgrade', (_r, socket) => {
      socket.destroy();
      fail('BAD_UPSTREAM');
    });
    up.on('response', (r) => {
      if (done) return void r.destroy();
      clearTimeout(timer);
      const status = r.statusCode ?? 0;
      // 넘겨주기는 따르지도 돌려주지도 않는다 (H-09)
      if (status < 200 || (status >= 300 && status < 400)) return fail('BAD_UPSTREAM');
      answered = status;
      if (bodyEnded) recordAsk(status);
      this.respond(res, r, status);
      r.on('error', (e) => fail('UPSTREAM_DOWN', e));
      r.on('close', () => {
        if (!r.complete) fail('UPSTREAM_DOWN');
      });
      // 모듈이 본문을 다 받지 않고 답을 마쳤을 수 있다 — 남은 본문은 더 넘기지 않는다
      r.on('end', () => {
        if (done) return;
        recordAsk(status);
        finish();
        endAfterBody(req, res, this.config.drainMs);
      });
      r.pipe(res, { end: false });
    });

    wait();
    if (!hasBody) {
      up.end();
      return;
    }
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      bytes += chunk.length;
      // 길이를 알리지 않은 본문(chunked)은 흐르는 동안 센다
      if (bytes > DOCK.bodyMaxBytes) return fail('TOO_LARGE');
      if (!res.headersSent) wait();
      if (!up.write(chunk)) req.pause();
    });
    up.on('drain', () => req.resume());
    req.on('end', () => {
      bodyEnded = true;
      if (done) return;
      if (answered !== null) recordAsk(answered);
      up.end();
    });
  }

  /** 모듈에 보낼 머리말을 **새로 만든다** — 받은 것에서 빼지 않는다 (규격 5.2, A.1-6). 비밀 글과 판은 `DockUpstream`이 붙인다 */
  private headersFor(req: Request, user: UserRow, hasBody: boolean): Record<string, string> {
    const h = filterRequestHeaders(req.headers);
    if (!hasBody) {
      // 읽기의 본문은 넘기지 않는다 — 길이만 남으면 모듈이 오지 않을 본문을 기다린다
      delete h['content-length'];
      delete h['content-type'];
    } else if (h['content-length'] === undefined) {
      // 본문의 경계는 우리가 정한다 — 받은 `Transfer-Encoding`을 옮기지 않는다. 아무 본문도 없으면 0이다
      if (req.headers['transfer-encoding'] === undefined) h['content-length'] = '0';
      else h['transfer-encoding'] = 'chunked';
    }
    const name = encodeDockUserName(user.displayName);
    const requestId = currentRequest()?.requestId;
    return {
      ...h,
      'accept-encoding': 'identity',
      [DOCK.headers.user]: user.id.toLowerCase(),
      ...(name ? { [DOCK.headers.userName]: name } : {}),
      [DOCK.headers.prefix]: DOCK.prefix,
      ...(requestId ? { 'x-request-id': requestId } : {}),
    };
  }

  private respond(res: Response, r: IncomingMessage, status: number): void {
    res.statusCode = status;
    for (const [k, v] of Object.entries(filterResponseHeaders(r.headers))) res.setHeader(k, v);
    // 앞의 nginx가 조각을 모으지 않게 (H-07)
    if (/^text\/event-stream\b/i.test(r.headers['content-type'] ?? '') && !res.hasHeader('X-Accel-Buffering')) res.setHeader('X-Accel-Buffering', 'no');
    // 첫 조각을 기다리지 않고 머리말부터 — SSE는 첫 글자가 늦을 수 있다
    res.flushHeaders();
  }

  /** 호스트가 스스로 답한다 (규격 5.4) */
  private refuse(req: Request, res: Response, code: DockErrorCode): void {
    if (res.headersSent) return void res.destroy();
    const { status, message } = DOCK_ERRORS[code];
    res.statusCode = status;
    res.setHeader(DOCK.headers.from, DOCK.fromHost);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const body = JSON.stringify({ dockError: code, message });
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.write(body);
    req.resume();
    endAfterBody(req, res, this.config.drainMs);
  }

  /** 질문 한 건 (FR-2808) — 누가·어느 대화·바이트 수·결과 상태. 내용은 우리도 보지 않았다. 실패해도 질문은 갔다(A.1-4) */
  private recordAsk(userId: string, sessionId: string, bytes: number, status: number | null, ip: string | null): void {
    void this.audit
      .record({ action: 'dock.ask', actorId: userId, targetType: 'dock.session', targetId: sessionId.slice(0, 100), detail: { bytes, status }, ip })
      .catch((e: unknown) => this.log.error(logLine('dock.audit_failed', '모듈에 보낸 질문의 감사 기록을 남기지 못했다', { bytes }, e)));
  }

  // ---- 세션이 끝날 때 ----

  private closeWhere(pred: (s: Slot) => boolean, why: string, targetUserId: string): void {
    let n = 0;
    for (const s of [...this.slots]) {
      if (!pred(s) || s.revoked) continue;
      s.revoked = true;
      s.cut?.();
      this.slots.delete(s);
      n += 1;
    }
    if (n) this.log.log(logLine('dock.revoked', '세션이 끝나 열려 있던 도킹 중계를 닫았다', { targetUserId, count: n, reason: why }));
  }

  /** 그 사람이 모듈에서 받던 답을 멈추라고 알린다 (규격 6절, H-13). 던지지 않는다 — 세션은 이미 끊겼다 */
  private async stop(userId: string): Promise<void> {
    try {
      const r = await this.upstream.admin('POST', `/users/${userId.toLowerCase()}/stop`);
      if (r.status !== 200) this.log.warn(logLine('dock.stop_failed', '모듈이 멈춤 알림을 받지 않았다', { targetUserId: userId, httpStatus: r.status }));
    } catch (e) {
      this.log.warn(logLine('dock.stop_failed', '모듈에 멈춤을 알리지 못했다', { targetUserId: userId }, e));
    }
  }

  /** 버스가 모르는 끝(유휴·절대 만료) — 오래 열린 중계의 세션을 다시 본다. 판정을 못 하면 끊지 않는다(다음 주기) */
  private async recheck(): Promise<void> {
    const now = Date.now();
    for (const s of [...this.slots]) {
      if (now - s.checkedAt < this.config.recheckMs / 2) continue;
      s.checkedAt = now;
      try {
        const live = await liveSession(this.db, this.settings, s.sid);
        const user = live ? await this.users.findById(live.userId) : undefined;
        if (!user || user.status !== 'active' || user.mustChangePassword) this.closeWhere((x) => x === s, '재판정', s.userId);
      } catch (e) {
        this.log.warn(logLine('dock.recheck_failed', '열린 도킹 중계의 재판정 실패', { targetUserId: s.userId }, e));
      }
    }
  }
}

/**
 * 답을 다 썼다 — **받는 본문이 남았으면 마저 읽은 뒤에 끝낸다.** 앞의 nginx는 `Connection: close`로 부르고 본문을 모으지 않는다: 본문이 오는 중에 끝내면 Node가
 * 연결을 닫고 커널이 RST를 보내, nginx는 이미 받은 413을 버리고 502를 낸다(컨테이너 확인에서 25 MiB로 찾았다). 답은 이미 나갔으므로 부르는 쪽은 기다리지 않는다.
 * 시간이 넘으면 연결째 닫는다 — 끝내기만 하면 오지 않을 본문을 기다리는 연결이 남는다
 */
function endAfterBody(req: Request, res: Response, drainMs: number): void {
  if (req.complete || req.destroyed) return void res.end();
  const timer = setTimeout(() => {
    end();
    req.destroy();
  }, drainMs);
  function end(): void {
    clearTimeout(timer);
    if (!res.writableEnded) res.end();
  }
  req.once('end', end);
  req.once('close', end);
}

/**
 * 우리 화면(칸)이 보낸 요청인가 (규격 5.1의 4, H-05). 머리말 `X-Dock-Csrf`는 다른 출처의 화면이 붙이면 preflight가 걸린다 — 우리는 허용하지 않는다.
 * `Origin`은 **호스트만** 견준다(스킴은 보지 않는다 — 앞단이 TLS를 끝내면 갈린다, 편집·채팅 연결과 같은 판단 P7 FR-806)
 */
function fromOurPage(req: Request): boolean {
  if (req.headers[DOCK.headers.csrf] !== DOCK.csrfValue) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host?.toLowerCase();
  } catch {
    return false;
  }
}
