import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, DOCK, type DockStatus } from '@workfluence/shared';
import { sign } from 'cookie-signature';
import { eq } from 'drizzle-orm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { request, type ClientRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RevocationBus } from '../common/revocation.bus';
import { auditEvents, llmConversations, users } from '../db/schema';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';
import { startDockModule, type DockModule } from '../test/dock-module';
import type { DockHealth } from './dock.health';
import type { DockRelay, DockRelayConfig } from './dock.relay';

/**
 * B등급 통합 — 도킹의 호스트 쪽 (P25_설계서_Dock, 규격 사본 P25_규격_Dock 12절의 H-번호가 시험 이름에 있다).
 *
 * **앱을 통째로 띄운다** — `main.ts`와 같은 `AppModule`·`configureApp`이고 HTTP와 PostgreSQL은 진짜다. 중계가 JSON 본문 처리기 앞에 서는지, 보안 머리말이
 * 바뀌는지는 배선의 일이라 서비스만 만들어서는 보이지 않는다. 모듈은 가짜(`test/dock-module.ts`)다. 부르는 쪽은 `fetch`가 아니라 `node:http`다 — `fetch`는
 * 주소를 정규화해 `..`이 서버에 닿지 않는다.
 */

const SECRET = randomBytes(32).toString('hex');
const SESSION_SECRET = 'dock-integration-session-secret-0123';
const ALICE = '3F0A0000-0000-4000-8000-0000000000A1'; // 대문자로 넣어도 DB가 소문자로 준다
const BOB = '3f0a0000-0000-4000-8000-0000000000b2';

// 앱 모듈은 환경 변수를 정한 뒤에 불러온다 — 여기서는 타입만 쓴다
type AuditService = import('../audit/audit.service').AuditService;
type App = { app: NestExpressApplication; port: number; relay: DockRelay; health: DockHealth; audit: AuditService; bus: RevocationBus };
let db: TestDb;
let pool: Pool;
let mod: DockModule;
let on: App;
const logs: string[] = [];

async function startApp(over: Record<string, string>): Promise<App> {
  const saved = { ...process.env };
  Object.assign(process.env, { WF_ENV: 'test', WF_SESSION_SECRET: SESSION_SECRET, WF_SERVE_WEB: 'false', WF_LOG_LEVEL: 'trace', WF_DOCK_URL: '', WF_DOCK_SECRET: '', WF_DOCK_NAME: '', ...over });
  try {
    const [{ AppModule }, { configureApp, attachGateways }, { APP_ENV }, { createLogger, PinoNestLogger }, relay, health, audit, bus] = await Promise.all([
      import('../app.module'),
      import('../bootstrap'),
      import('../config/config.module'),
      import('../common/logger'),
      import('./dock.relay'),
      import('./dock.health'),
      import('../audit/audit.service'),
      import('../common/revocation.bus'),
    ]);
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
    const env = app.get(APP_ENV);
    // 운영과 같은 로거로 적는다 — 로그 대조(H-16)는 진짜 줄을 본다
    const logger = createLogger(env.WF_LOG_LEVEL, { write: (s: string) => void logs.push(s) });
    app.useLogger(new PinoNestLogger(logger));
    // 재판정 주기는 설계 고정값이다 — 시험만 짧게 준다(`onModuleInit` 전)
    Object.assign(app.get<DockRelayConfig>(relay.DockRelayConfig), { recheckMs: 200 });
    configureApp(app, env, logger);
    await app.listen(0, '127.0.0.1');
    attachGateways(app);
    return { app, port: (app.getHttpServer().address() as AddressInfo).port, relay: app.get(relay.DockRelay), health: app.get(health.DockHealth), audit: app.get(audit.AuditService), bus: app.get(bus.RevocationBus) };
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

type Res = { status: number; headers: IncomingHttpHeaders; body: string; json: () => any };
type Opts = { method?: string; headers?: Record<string, string>; body?: Buffer | string; chunked?: boolean; port?: number };

function open(path: string, o: Opts = {}): { req: ClientRequest; res: Promise<IncomingMessage> } {
  const req = request({ host: '127.0.0.1', port: o.port ?? on.port, path, method: o.method ?? 'GET', headers: o.headers, agent: false });
  const res = new Promise<IncomingMessage>((ok, no) => {
    req.on('response', ok);
    req.on('error', no);
  });
  // 적지 않으면 Node가 한 번에 준 본문의 길이를 스스로 적는다 — chunked를 시험하려면 시켜야 한다
  if (o.chunked) req.setHeader('transfer-encoding', 'chunked');
  else if (o.body !== undefined) req.setHeader('content-length', Buffer.byteLength(o.body));
  req.end(o.body);
  return { req, res };
}

async function call(path: string, o: Opts = {}): Promise<Res> {
  const r = await open(path, o).res;
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString('utf8');
  return { status: r.statusCode ?? 0, headers: r.headers, body, json: () => JSON.parse(body) };
}

/** 로그인한 세션을 저장소에 바로 만든다. 만료를 정확히 견주려고 시각을 우리가 정한다 */
async function login(userId: string, over: { idleMs?: number; createdAt?: number } = {}): Promise<{ sid: string; cookie: string }> {
  const sid = randomUUID();
  const sess = { cookie: { originalMaxAge: 1_800_000, httpOnly: true, sameSite: 'lax', secure: false, path: '/' }, userId: userId.toLowerCase(), createdAt: over.createdAt ?? Date.now() };
  await pool.query('INSERT INTO sessions (sid, sess, expire) VALUES ($1, $2, $3)', [sid, sess, new Date(Date.now() + (over.idleMs ?? 600_000))]);
  return { sid, cookie: `wf.sid=${encodeURIComponent(`s:${sign(sid, SESSION_SECRET)}`)}` };
}

const expireOf = async (sid: string) => (await pool.query<{ expire: Date }>('SELECT expire FROM sessions WHERE sid = $1', [sid])).rows[0]?.expire.getTime();
const csrf = { [DOCK.headers.csrf]: '1' };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const until = (fn: () => unknown) => vi.waitFor(async () => { if (!(await fn())) throw new Error('아직'); }, { timeout: 5000, interval: 20 });
const asks = () => db.select().from(auditEvents).where(eq(auditEvents.action, 'dock.ask'));
const err = (r: Res) => [r.status, r.json().dockError, r.headers['x-dock-from']];

/** 세션 행을 **읽은 뒤** 돌려주지 않고 붙잡는다 — 그 사이에 끊김·파기가 오는 때를 만든다. `reached`는 붙잡힌 수, `release`가 놓는다 */
async function holdSessionReads(): Promise<{ reached: () => number; release: () => void }> {
  const { PG_POOL } = await import('../db/db.module');
  const appPool = on.app.get<Pool>(PG_POOL);
  const query = appPool.query.bind(appPool) as (...a: unknown[]) => Promise<unknown>;
  let n = 0;
  let release = (): void => undefined;
  const gate = new Promise<void>((ok) => (release = ok));
  vi.spyOn(appPool, 'query').mockImplementation((async (...a: unknown[]) => {
    const r = await query(...a);
    // 세션 저장소는 글자로 부른다. drizzle(재판정)은 객체로 부른다 — 그것은 붙잡지 않는다
    if (typeof a[0] === 'string' && /^SELECT sess /i.test(a[0])) {
      n += 1;
      await gate;
    }
    return r;
  }) as never);
  return { reached: () => n, release };
}

let alice: { sid: string; cookie: string };

beforeAll(async () => {
  ({ db, pool } = await openTestDb());
  await resetTables(db);
  mod = await startDockModule({ secret: SECRET, sseIntervalMs: 150 });
  on = await startApp({ WF_DOCK_URL: mod.url, WF_DOCK_SECRET: SECRET, WF_DOCK_TIMEOUT_MS: '1000', WF_DOCK_NAME: '설정의 이름' });
}, 60_000);

afterAll(async () => {
  await on?.app.close();
  await mod?.close();
  await closeTestDb();
});

beforeEach(async () => {
  await resetTables(db);
  await db.insert(users).values([
    { id: ALICE, username: 'alice', displayName: '홍 길동', email: 'a@example.internal', role: 'member', status: 'active', passwordHash: 'x' },
    { id: BOB, username: 'bob', displayName: 'Bob', email: 'b@example.internal', role: 'member', status: 'active', passwordHash: 'x' },
  ]);
  mod.requests.length = 0;
  Object.assign(mod.options, { contract: 1, name: '시험 도우미', healthy: true, slowMs: 60_000, earlyAnswer: false });
  on.health.forget();
  logs.length = 0;
  alice = await login(ALICE);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await until(() => on.relay.openCount === 0);
});

describe('주소와 머리말', () => {
  it('H-01 `/dock/x/y?a=1`이 모듈의 `/x/y?a=1`로 간다 — 인코딩과 질의가 글자 그대로다', async () => {
    const r = await call('/dock/x/y?a=1', { headers: { cookie: alice.cookie } });
    expect(r.status).toBe(200);
    expect(r.json().url).toBe('/x/y?a=1');
    expect(r.headers['x-dock-from']).toBeUndefined();
    const odd = '/%ED%95%9C%20a//b%2Fc?q=%2e%2e/..&z=%5c';
    expect((await call(`/dock${odd}`, { headers: { cookie: alice.cookie } })).json().url).toBe(odd);
    expect((await call('/dock/?theme=dark', { headers: { cookie: alice.cookie } })).body).toContain('시험 도우미');
  });

  it('H-02 모듈이 받은 요청에 판·비밀 글·사용자(소문자 UUID)·이름·앞머리·요청 번호가 있다', async () => {
    const r = await call('/dock/who', { headers: { cookie: alice.cookie } });
    const h = mod.relayed()[0].headers;
    expect([h['x-dock-contract'], h['x-dock-secret'], h['x-dock-user'], h['x-dock-prefix']]).toEqual(['1', SECRET, ALICE.toLowerCase(), '/dock']);
    expect(decodeURIComponent(h['x-dock-user-name'] as string)).toBe('홍 길동');
    expect(h['accept-encoding']).toBe('identity');
    expect(h.host).toBe(`127.0.0.1:${mod.port}`);
    expect(h['x-request-id']).toBe(r.headers['x-request-id']);
  });

  it('H-03 쿠키·Authorization·Origin·Referer는 가지 않고 브라우저가 거짓으로 보낸 `X-Dock-*`는 버려진다', async () => {
    await call('/dock/api/x', {
      method: 'POST',
      body: '{}',
      headers: {
        ...csrf, cookie: alice.cookie, authorization: 'Bearer x', origin: `http://127.0.0.1:${on.port}`, referer: 'http://a/', 'content-type': 'application/json', accept: 'application/json', 'accept-language': 'ko', 'last-event-id': '7',
        'x-dock-user': BOB, 'X-Dock-Secret': 'fake', 'x-dock-user-name': 'fake', 'x-dock-prefix': '/evil', 'x-forwarded-for': '9.9.9.9', 'x-anything': '1',
      },
    });
    const h = mod.relayed()[0].headers;
    expect(Object.keys(h).sort()).toEqual(
      ['accept', 'accept-encoding', 'accept-language', 'connection', 'content-length', 'content-type', 'host', 'last-event-id', 'x-dock-contract', 'x-dock-prefix', 'x-dock-secret', 'x-dock-user', 'x-dock-user-name', 'x-request-id'].sort(),
    );
    expect([h['x-dock-user'], h['x-dock-secret'], h['x-dock-prefix']]).toEqual([ALICE.toLowerCase(), SECRET, '/dock']);
  });

  it('H-06 `/_dock/`은 404, `..`은 400 — 어떤 표기로도 모듈에 가지 않는다', async () => {
    for (const p of ['/dock/_dock/health', '/dock/%5fdock/health', '/dock//_dock/health', '/dock/_DOCK/health', '/dock/%255fdock/health', `/dock/_dock/users/${BOB}/stop`]) expect(err(await call(p, { headers: { cookie: alice.cookie } })), p).toEqual([404, 'NOT_FOUND', 'host']);
    for (const p of ['/dock/a/../b', '/dock/a/%2e%2e/b', '/dock/..%2f_dock/health', '/dock/a%5cb', '/dock//x/_dock/health', '/dock/a/%252e%252e/b']) expect(err(await call(p, { headers: { cookie: alice.cookie } })), p).toEqual([400, 'BAD_PATH', 'host']);
    expect(mod.relayed()).toEqual([]);
  });

  it('H-09 모듈의 `Set-Cookie`·`Location`·CSP가 브라우저에 가지 않고, 3xx는 502 `BAD_UPSTREAM`이다', async () => {
    const c = await call('/dock/cookie', { headers: { cookie: alice.cookie } });
    expect(c.status).toBe(200);
    for (const k of ['set-cookie', 'location', 'access-control-allow-origin', 'x-frame-options', 'strict-transport-security']) expect(c.headers[k], k).toBeUndefined();
    expect(c.headers['content-security-policy']).toBe(DOCK.csp);
    const r = await call('/dock/redirect', { headers: { cookie: alice.cookie } });
    expect(err(r)).toEqual([502, 'BAD_UPSTREAM', 'host']);
    expect(r.headers.location).toBeUndefined();
  });

  it('H-10 `/dock/`의 모든 응답에 규격의 CSP 한 줄이 붙고, 우리 화면의 CSP에는 `frame-src \'self\'`와 `frame-ancestors \'none\'`이 있다', async () => {
    const all = [
      await call('/dock/', { headers: { cookie: alice.cookie } }),
      await call('/dock/'), // 401
      await call('/dock/_dock/x', { headers: { cookie: alice.cookie } }),
      await call('/dock/x', { method: 'POST', headers: { cookie: alice.cookie } }), // 403
      await call('/dock/redirect', { headers: { cookie: alice.cookie } }), // 502
      await call('/dock'),
    ];
    for (const r of all) {
      expect(r.headers['content-security-policy']).toBe(
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
      );
      expect([r.headers['x-content-type-options'], r.headers['referrer-policy'], r.headers['cache-control']]).toEqual(['nosniff', 'same-origin', 'no-store']);
    }
    const host = (await call('/api/health')).headers['content-security-policy'];
    expect(host).toContain("frame-src 'self'");
    expect(host).toContain("frame-ancestors 'none'");
    // 모듈이 준 Cache-Control은 그대로다
    const sse = open('/dock/api/events', { headers: { cookie: alice.cookie } });
    expect((await sse.res).headers['cache-control']).toBe('no-cache');
    sse.req.destroy();
  });
});

describe('누가 쓰나', () => {
  it('H-04 로그인하지 않으면 401 `AUTH`이고 모듈에 가지 않는다 — API 토큰·위조한 쿠키도', async () => {
    const forged = `wf.sid=${encodeURIComponent(`s:${alice.sid}.${'A'.repeat(43)}`)}`;
    for (const headers of [{}, { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' }, { cookie: forged }, { cookie: 'wf.sid=nope' }] as Record<string, string>[]) {
      const r = await call('/dock/api/state', { headers });
      expect(err(r)).toEqual([401, 'AUTH', 'host']);
      expect(r.json().message).toContain('로그인');
    }
    expect(mod.relayed()).toEqual([]);
  });

  it('H-04 승인 대기·정지된 사용자는 401, 비밀번호 변경을 마치지 않은 사용자는 403 `FORBIDDEN`이다', async () => {
    for (const status of ['pending', 'suspended']) {
      await db.update(users).set({ status }).where(eq(users.id, ALICE));
      expect(err(await call('/dock/', { headers: { cookie: (await login(ALICE)).cookie } })), status).toEqual([401, 'AUTH', 'host']);
    }
    await db.update(users).set({ status: 'active', mustChangePassword: true }).where(eq(users.id, ALICE));
    expect(err(await call('/dock/', { headers: { cookie: (await login(ALICE)).cookie } }))).toEqual([403, 'FORBIDDEN', 'host']);
    // 절대 만료(12시간)
    await db.update(users).set({ mustChangePassword: false }).where(eq(users.id, ALICE));
    expect(err(await call('/dock/', { headers: { cookie: (await login(ALICE, { createdAt: Date.now() - 13 * 3_600_000 })).cookie } }))).toEqual([401, 'AUTH', 'host']);
    expect(mod.relayed()).toEqual([]);
  });

  it('H-05 `X-Dock-Csrf` 없는 `POST`와 출처가 다른 `POST`는 403 `CSRF`이고 모듈에 가지 않는다', async () => {
    const post = (headers: Record<string, string>, method = 'POST') => call('/dock/api/sessions/t1/prompt', { method, headers: { cookie: alice.cookie, ...headers }, body: '{}' });
    for (const h of [{}, { [DOCK.headers.csrf]: '0' }, { [CSRF_HEADER]: '1' }, { ...csrf, origin: 'https://evil.example.internal' }, { ...csrf, origin: 'null' }, { ...csrf, origin: `http://127.0.0.1:${on.port + 1}` }] as Record<string, string>[]) expect(err(await post(h)), JSON.stringify(h)).toEqual([403, 'CSRF', 'host']);
    for (const m of ['PUT', 'PATCH', 'DELETE']) expect((await post({}, m)).status, m).toBe(403);
    expect(mod.relayed()).toEqual([]);
    expect(await asks()).toEqual([]);
    expect((await post({ ...csrf, origin: `http://127.0.0.1:${on.port}` })).status).toBe(202);
  });

  it('정해 둔 메서드가 아니면 405다', async () => {
    const r = await call('/dock/', { method: 'OPTIONS', headers: { cookie: alice.cookie } });
    expect(err(r)).toEqual([405, 'METHOD', 'host']);
    expect(r.headers.allow).toBe('GET, HEAD, POST, PUT, PATCH, DELETE');
    expect(mod.relayed()).toEqual([]);
  });

  it('업그레이드 요청은 도킹에 닿지 않는다 — 소켓이 응답 없이 남지도 않는다', async () => {
    const text = await new Promise<string>((ok) => {
      let got = '';
      const s = connect(on.port, '127.0.0.1', () => s.write(`GET /dock/api/events HTTP/1.1\r\nHost: x\r\nCookie: ${alice.cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
      s.on('data', (d) => (got += d.toString()));
      s.on('close', () => ok(got));
    });
    expect(text).toMatch(/^HTTP\/1\.1 404/);
    expect(mod.relayed()).toEqual([]);
  });

  it('**길이가 둘인 요청(Content-Length와 Transfer-Encoding)은 서버가 받지 않는다** — 요청 밀수', async () => {
    const text = await new Promise<string>((ok) => {
      let got = '';
      const s = connect(on.port, '127.0.0.1', () => s.write(`POST /dock/api/x HTTP/1.1\r\nHost: 127.0.0.1:${on.port}\r\nCookie: ${alice.cookie}\r\nX-Dock-Csrf: 1\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /_dock/health HTTP/1.1\r\nHost: x\r\n\r\n`));
      s.on('data', (d) => (got += d.toString()));
      s.on('close', () => ok(got));
      s.on('error', () => ok(got));
    });
    expect(text).toMatch(/^HTTP\/1\.1 400/);
    expect(mod.relayed()).toEqual([]);
  });
});

describe('흐름', () => {
  it('H-07 SSE가 조각마다 바로 닿고, 브라우저가 끊으면 모듈 쪽 연결도 끊긴다', async () => {
    const s = open('/dock/api/events', { headers: { cookie: alice.cookie, accept: 'text/event-stream' } });
    const r = await s.res;
    expect(r.headers['content-type']).toBe('text/event-stream');
    expect(r.headers['x-accel-buffering']).toBe('no');
    const at: number[] = [];
    const seen: string[] = [];
    await new Promise<void>((ok) => {
      r.on('data', (c: Buffer) => {
        at.push(Date.now());
        seen.push(c.toString());
        if (at.length === 4) ok();
      });
    });
    // 한 조각에 한 줄 — 모아 두었다면 한 번에 여럿이 온다
    expect(seen).toEqual(['data: 0\n\n', 'data: 1\n\n', 'data: 2\n\n', 'data: 3\n\n']);
    expect(at[3] - at[0]).toBeGreaterThan(300);
    expect(mod.sockets()).toBeGreaterThan(0);
    s.req.destroy();
    r.on('error', () => undefined);
    await until(() => mod.sockets() === 0);
    expect(mod.relayed()[0].closedEarly).toBe(true);
  });

  it('H-08 3 MiB JSON과 15 MiB 본문이 깨지지 않고 간다 — 길이를 알린 것도 흘려보낸 것(chunked)도', async () => {
    const big = randomBytes(15 * 1024 * 1024);
    const json = Buffer.from(JSON.stringify({ text: 'ㄱ'.repeat(1024 * 1024) }));
    expect(json.length).toBeGreaterThan(3 * 1024 * 1024);
    for (const [body, type, chunked] of [[json, 'application/json', false], [big, 'application/octet-stream', false], [big, 'application/octet-stream', true]] as const) {
      const r = await call('/dock/api/files', { method: 'POST', body, chunked, headers: { ...csrf, cookie: alice.cookie, 'content-type': type } });
      expect(r.json()).toMatchObject({ bodyBytes: body.length, bodySha256: sha(body) });
    }
    // 꼭 20 MiB는 간다
    expect((await call('/dock/api/files', { method: 'PUT', body: Buffer.alloc(DOCK.bodyMaxBytes), headers: { ...csrf, cookie: alice.cookie } })).json().bodyBytes).toBe(DOCK.bodyMaxBytes);
  });

  it('H-08 20 MiB를 넘으면 413 `TOO_LARGE` — 길이를 알리면 모듈에 가지 않고, 알리지 않으면 넘는 순간 끊는다. 그 연결은 계속 쓴다', async () => {
    const body = Buffer.alloc(DOCK.bodyMaxBytes + 1);
    expect(err(await call('/dock/api/files', { method: 'POST', body, headers: { ...csrf, cookie: alice.cookie } }))).toEqual([413, 'TOO_LARGE', 'host']);
    expect(mod.relayed()).toEqual([]);
    expect(err(await call('/dock/api/files', { method: 'POST', body, chunked: true, headers: { ...csrf, cookie: alice.cookie } }))).toEqual([413, 'TOO_LARGE', 'host']);
    await until(() => mod.sockets() === 0);
    expect(mod.relayed()[0].closedEarly).toBe(true);
    // 우리 API의 2MB 상한은 그대로다 — 본문 처리기의 차례를 바꾸지 않았다
    expect((await call('/api/llm/ask', { method: 'POST', body: Buffer.alloc(3 * 1024 * 1024, 0x20), headers: { [CSRF_HEADER]: '1', cookie: alice.cookie, 'content-type': 'application/json' } })).status).toBe(413);
  });

  it('H-08 **본문을 다 보낸 뒤에야 답을 읽는 쪽(nginx)도 413을 받는다** — 본문이 오는 중에 연결을 닫으면 RST가 이미 보낸 답을 지워 502가 된다', async () => {
    const size = 25 * 1024 * 1024;
    const send = (path: string, cookie: string) =>
      new Promise<string>((ok) => {
        let got = '';
        const s = connect({ port: on.port, host: '127.0.0.1' });
        s.on('error', (e) => ok(`${got}오류 ${e.message}`));
        s.on('close', () => ok(got));
        s.pause();
        s.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${on.port}\r\nCookie: ${cookie}\r\nX-Dock-Csrf: 1\r\nContent-Length: ${size}\r\nConnection: close\r\n\r\n`);
        s.write(Buffer.alloc(size), () => {
          s.on('data', (d) => (got += d.toString()));
          s.resume();
        });
      });
    const big = await send('/dock/api/files', alice.cookie);
    expect(big).toMatch(/^HTTP\/1\.1 413 /);
    expect(big).toContain('"dockError":"TOO_LARGE"');
    expect(await send('/dock/api/files', 'x=1')).toMatch(/^HTTP\/1\.1 401 /);
    expect(mod.relayed()).toEqual([]);
  });

  it('본문이 없는 `POST`·`DELETE`와 `HEAD`가 매달리지 않는다', async () => {
    const h = { ...csrf, cookie: alice.cookie };
    const raw = (method: string) =>
      new Promise<string>((ok) => {
        let got = '';
        const s = connect(on.port, '127.0.0.1', () => s.write(`${method} /dock/api/x HTTP/1.1\r\nHost: 127.0.0.1:${on.port}\r\nCookie: ${h.cookie}\r\nX-Dock-Csrf: 1\r\nConnection: close\r\n\r\n`));
        s.on('data', (d) => (got += d.toString()));
        s.on('close', () => ok(got));
      });
    for (const m of ['POST', 'DELETE']) expect(await raw(m), m).toMatch(/^HTTP\/1\.1 200[\s\S]*"bodyBytes":0/);
    expect((await call('/dock/', { method: 'HEAD', headers: { cookie: alice.cookie } })).status).toBe(200);
    // 읽기에 붙은 본문은 넘기지 않는다
    expect((await call('/dock/api/x', { body: 'hello', headers: { cookie: alice.cookie } })).json().bodyBytes).toBe(0);
  });

  it('H-11 모듈이 꺼져 있으면 502 `UPSTREAM_DOWN`, 머리말이 늦으면 504 `UPSTREAM_TIMEOUT`', async () => {
    const started = Date.now();
    expect(err(await call('/dock/slow', { headers: { cookie: alice.cookie } }))).toEqual([504, 'UPSTREAM_TIMEOUT', 'host']);
    expect(Date.now() - started).toBeGreaterThan(900);
    await until(() => mod.sockets() === 0);

    const gone = await startDockModule({ secret: SECRET });
    await gone.close();
    const down = await startApp({ WF_DOCK_URL: gone.url, WF_DOCK_SECRET: SECRET });
    try {
      const r = await call('/dock/', { port: down.port, headers: { cookie: alice.cookie } });
      expect(err(r)).toEqual([502, 'UPSTREAM_DOWN', 'host']);
      expect(r.body).not.toContain(String(gone.port));
      expect((await call('/dock/x', { port: down.port, method: 'POST', body: Buffer.alloc(3_000_000), headers: { ...csrf, cookie: alice.cookie } })).status).toBe(502);
    } finally {
      await down.app.close();
    }
    expect(logs.join('')).toContain('"event":"dock.upstream_down"');
    expect(logs.join('')).toContain('"event":"dock.proxy_failed"');
  });

  it('**세션을 읽는 사이 끊긴 요청은 연결 자리를 차지하지 않는다** — 남으면 여덟 번 만에 그 사람이 재기동까지 429다', async () => {
    const hold = await holdSessionReads();
    const cut = Array.from({ length: DOCK.maxPerUser + 2 }, () => open('/dock/', { headers: { cookie: alice.cookie } }));
    for (const c of cut) c.res.catch(() => undefined);
    // 깨진 본문도 같은 자리에서 연결이 닫힌다
    const broken = connect(on.port, '127.0.0.1', () => broken.write(`POST /dock/x HTTP/1.1\r\nHost: 127.0.0.1:${on.port}\r\nCookie: ${alice.cookie}\r\nX-Dock-Csrf: 1\r\nTransfer-Encoding: chunked\r\n\r\n`));
    broken.on('error', () => undefined).resume();
    await until(() => hold.reached() === cut.length + 1);
    broken.write('zz\r\n');
    for (const c of cut) c.req.destroy();
    await new Promise((ok) => setTimeout(ok, 200));
    hold.release();
    await new Promise((ok) => setTimeout(ok, 200));
    expect(on.relay.openCount).toBe(0);
    expect((await call('/dock/', { headers: { cookie: alice.cookie } })).status).toBe(200);
    expect(mod.relayed()).toHaveLength(1);
  });

  it('거절한 뒤 본문을 끝내지 않는 연결은 닫는다', async () => {
    const { DockRelayConfig } = await import('./dock.relay');
    const config = on.app.get<{ drainMs: number }>(DockRelayConfig);
    const was = config.drainMs;
    config.drainMs = 200;
    try {
      const got = await new Promise<string>((ok) => {
        let text = '';
        const s = connect(on.port, '127.0.0.1', () => s.write(`POST /dock/x HTTP/1.1\r\nHost: 127.0.0.1:${on.port}\r\nContent-Length: 1000\r\n\r\nhalf`));
        s.on('data', (d) => (text += d.toString()));
        s.on('error', () => undefined);
        s.on('close', () => ok(text));
        setTimeout(() => (ok(`${text} 열려 있다`), s.destroy()), 3000).unref();
      });
      expect(got).toMatch(/^HTTP\/1\.1 401 /);
      expect(got).not.toContain('열려 있다');
    } finally {
      config.drainMs = was;
    }
  });

  it('**느린 업로드는 모듈이 늦은 것이 아니다** — 본문이 흐르는 동안은 기다림을 다시 센다', async () => {
    const req = request({ host: '127.0.0.1', port: on.port, path: '/dock/api/files', method: 'POST', agent: false, headers: { ...csrf, cookie: alice.cookie, 'content-length': '5' } });
    const res = new Promise<IncomingMessage>((ok) => req.on('response', ok));
    for (const c of 'hello') {
      req.write(c);
      await new Promise((ok) => setTimeout(ok, 400));
    }
    req.end();
    const r = await res;
    expect(r.statusCode).toBe(200);
    r.resume();
  });

  it('모듈이 답 가운데서 죽으면 **잘린 답으로 끝내지 않고** 연결을 끊는다 — 앱은 살아 있고 소켓이 남지 않는다', async () => {
    const r = await open('/dock/die', { headers: { cookie: alice.cookie } }).res;
    expect(r.statusCode).toBe(200);
    let got = '';
    const ended = await new Promise<string>((ok) => {
      r.on('data', (c: Buffer) => (got += c.toString()));
      r.on('end', () => ok('end'));
      r.on('error', () => ok('error'));
    });
    expect([got, ended]).toEqual(['앞부분', 'error']);
    await until(() => mod.sockets() === 0 && on.relay.openCount === 0);
    expect((await call('/api/health')).status).toBe(200);
    const line = logs.map((l) => JSON.parse(l)).find((l) => l.event === 'dock.proxy_failed');
    expect(line).toMatchObject({ level: 40, code: 'UPSTREAM_DOWN', status: 200, method: 'GET', userId: ALICE.toLowerCase() });
  });

  it('올리던 브라우저가 가운데서 끊으면 모듈 쪽도 끊긴다', async () => {
    const req = request({ host: '127.0.0.1', port: on.port, path: '/dock/api/files', method: 'POST', agent: false, headers: { ...csrf, cookie: alice.cookie, 'content-length': '1000' } });
    req.on('error', () => undefined);
    req.write('half');
    await until(() => mod.relayed().length === 1);
    req.destroy();
    await until(() => mod.sockets() === 0 && on.relay.openCount === 0);
    expect(mod.relayed()[0].bodyBytes).toBe(4);
  });

  it('한 사용자의 동시 연결은 8개 — 넘으면 429 `TOO_MANY`, 하나를 닫으면 다시 된다. 다른 사람은 막히지 않는다', async () => {
    const streams = [];
    for (let i = 0; i < DOCK.maxPerUser; i++) {
      const s = open('/dock/api/events', { headers: { cookie: alice.cookie } });
      (await s.res).on('error', () => undefined).resume();
      streams.push(s);
    }
    expect(err(await call('/dock/', { headers: { cookie: alice.cookie } }))).toEqual([429, 'TOO_MANY', 'host']);
    expect((await call('/dock/', { headers: { cookie: (await login(BOB)).cookie } })).status).toBe(200);
    streams[0].req.destroy();
    await until(() => on.relay.openCount === DOCK.maxPerUser - 1);
    expect((await call('/dock/', { headers: { cookie: alice.cookie } })).status).toBe(200);
    for (const s of streams) s.req.destroy();
  });
});

describe('세션 (FR-2805)', () => {
  it('**`GET` 중계는 유휴 만료를 밀지 않고 쿠키도 다시 보내지 않는다, `POST`는 민다**', async () => {
    const before = await expireOf(alice.sid);
    const g = await call('/dock/api/state', { headers: { cookie: alice.cookie } });
    expect([g.status, g.headers['set-cookie']]).toEqual([200, undefined]);
    expect((await call('/dock/', { method: 'HEAD', headers: { cookie: alice.cookie } })).status).toBe(200);
    expect(await expireOf(alice.sid)).toBe(before);
    const p = await call('/dock/api/sessions/t1/prompt', { method: 'POST', body: '{}', headers: { ...csrf, cookie: alice.cookie } });
    expect(p.status).toBe(202);
    expect(String(p.headers['set-cookie'])).toMatch(/^wf\.sid=/);
    expect(await expireOf(alice.sid)).toBeGreaterThan(before + 600_000);
  });

  it('H-13 세션을 모두 끊으면 열려 있던 SSE가 그 자리에서 닫히고 `stop`이 나간다 — 남의 것은 그대로다', async () => {
    const bob = await login(BOB);
    const mine = open('/dock/api/events', { headers: { cookie: alice.cookie } });
    const other = open('/dock/api/events', { headers: { cookie: bob.cookie } });
    const r = await mine.res;
    (await other.res).on('error', () => undefined).resume();
    const cut = new Promise<string>((ok) => {
      r.on('error', () => ok('cut'));
      r.on('end', () => ok('end'));
      r.resume();
    });
    await pool.query('DELETE FROM sessions WHERE sid = $1', [alice.sid]);
    on.bus.revoke(ALICE.toLowerCase());
    expect(await cut).toBe('cut');
    await until(() => mod.requests.some((x) => x.url === `/_dock/users/${ALICE.toLowerCase()}/stop`));
    const stop = mod.requests.find((x) => x.url.endsWith('/stop'))!;
    expect([stop.method, stop.bodyBytes, stop.headers['x-dock-secret'], stop.headers['x-dock-contract'], stop.headers['x-dock-user']]).toEqual(['POST', 2, SECRET, '1', undefined]);
    expect(on.relay.openCount).toBe(1);
    expect(err(await call('/dock/', { headers: { cookie: alice.cookie } }))).toEqual([401, 'AUTH', 'host']);
    other.req.destroy();
  });

  it('H-13 **세션을 읽은 뒤 자리를 잡기 전에 끊긴 세션도 모듈에 가지 않는다** — 버스는 아직 없는 자리를 닫지 못한다', async () => {
    const hold = await holdSessionReads();
    const asking = call('/dock/api/sessions/t1/prompt', { method: 'POST', body: '{}', headers: { ...csrf, cookie: alice.cookie } });
    await until(() => hold.reached() === 1);
    await pool.query('DELETE FROM sessions WHERE sid = $1', [alice.sid]);
    on.bus.revoke(ALICE.toLowerCase());
    hold.release();
    expect(err(await asking)).toEqual([401, 'AUTH', 'host']);
    expect(mod.relayed().filter((r) => !r.url.endsWith('/stop'))).toEqual([]);
    await until(() => mod.requests.some((r) => r.url.endsWith('/stop')));
  });

  it('H-13 한 기기의 로그아웃은 그 세션의 중계만 닫고 `stop`을 보내지 않는다', async () => {
    const phone = await login(ALICE);
    const a = open('/dock/api/events', { headers: { cookie: alice.cookie } });
    const b = open('/dock/api/events', { headers: { cookie: phone.cookie } });
    (await b.res).on('error', () => undefined).resume();
    const gone = new Promise((ok) => void a.res.then((r) => r.on('error', ok).resume()));
    await a.res;
    const out = await call('/api/auth/logout', { method: 'POST', headers: { [CSRF_HEADER]: '1', cookie: alice.cookie } });
    expect(out.status).toBe(201);
    await gone;
    expect(on.relay.openCount).toBe(1);
    expect(mod.requests.some((x) => x.url.endsWith('/stop'))).toBe(false);
    b.req.destroy();
  });

  it('H-13 모듈이 `stop`을 받지 못해도 세션을 끊는 일은 끝난다 — 로그만 남는다', async () => {
    mod.options.secret = 'other';
    on.bus.revoke(BOB);
    await until(() => logs.some((l) => l.includes('"event":"dock.stop_failed"')));
    mod.options.secret = SECRET;
    expect(logs.join('')).toContain('"httpStatus":403');
  });

  it('**버스가 모르는 끝(유휴 만료)은 재판정이 끊는다**', async () => {
    const keep = open('/dock/api/events', { headers: { cookie: alice.cookie } });
    (await keep.res).on('error', () => undefined).resume();
    const short = await login(ALICE, { idleMs: 1500 });
    const r = await open('/dock/api/events', { headers: { cookie: short.cookie } }).res;
    // **바로 듣는다** — 듣는 이가 없으면 Node는 끊김을 알리지 않는다
    const cut = new Promise<void>((ok) => r.on('error', () => ok()).resume());
    expect(r.statusCode).toBe(200);
    await cut;
    expect(await expireOf(short.sid)).toBeLessThan(Date.now());
    expect(on.relay.openCount).toBe(1); // 살아 있는 세션의 것은 그대로다
    expect(logs.join('')).toContain('재판정');
    keep.req.destroy();
  });
});

describe('살핌 (FR-2806)', () => {
  const status = async (port?: number) => (await call('/api/dock/status', { port, headers: { cookie: alice.cookie } })).json() as DockStatus;

  it('닿으면 모듈이 알린 이름, 로그인해야 묻는다. 결과를 잠시 기억한다', async () => {
    expect((await call('/api/dock/status')).status).toBe(401);
    expect(await status()).toEqual({ enabled: true, ok: true, name: '시험 도우미', reason: 'ok' });
    await Promise.all([status(), status(), status()]);
    expect(mod.requests.filter((r) => r.url === '/_dock/health')).toHaveLength(1);
  });

  it('H-12 판이 1이 아니면 `contract`이고 중계도 하지 않는다 — 판 번호를 내보내지 않는다', async () => {
    mod.options.contract = 2;
    expect(await status()).toEqual({ enabled: true, ok: false, name: '설정의 이름', reason: 'contract' });
    expect(err(await call('/dock/', { headers: { cookie: alice.cookie } }))).toEqual([502, 'BAD_UPSTREAM', 'host']);
    expect(mod.relayed()).toEqual([]);
    expect(logs.filter((l) => l.includes('dock.contract_mismatch'))).toHaveLength(1);
  });

  it('닿지 않거나 비밀 글이 다르면 `down`이고 설정의 이름이다 — 로그는 상태가 바뀔 때 한 줄이다', async () => {
    expect((await status()).reason).toBe('ok');
    logs.length = 0;
    mod.options.healthy = false;
    for (let i = 0; i < 3; i++) {
      on.health.forget();
      expect(await status()).toEqual({ enabled: true, ok: false, name: '설정의 이름', reason: 'down' });
    }
    expect(logs.filter((l) => l.includes('dock.upstream_down'))).toHaveLength(1);
    mod.options.healthy = true;
    on.health.forget();
    expect((await status()).ok).toBe(true);
    expect(logs.join('')).toContain('dock.recovered');
  });
});

describe('관리 주소를 부르는 쪽 (`DOCK_UPSTREAM`)', () => {
  it('**모듈이 101로 답하거나 끝내지 않아도 매달리지 않는다** — 살핌은 하나를 나눠 기다려서, 매달리면 도킹 전체가 멈춘다', async () => {
    const { HttpDockUpstream } = await import('./dock.upstream');
    const sockets = new Set<Socket>();
    let reply = '';
    const s = createServer((c) => {
      sockets.add(c);
      c.on('error', () => undefined);
      c.once('data', () => c.write(reply));
    });
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    try {
      const up = new HttpDockUpstream({ WF_DOCK_URL: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, WF_DOCK_SECRET: SECRET });
      up.adminTimeoutMs = 300;
      const ended = (r: string) => {
        reply = r;
        return Promise.race([up.admin('GET', '/health').then(() => '답', () => '던짐'), new Promise((ok) => setTimeout(() => ok('매달림'), 2000))]);
      };
      expect(await ended('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n')).toBe('던짐');
      expect(await ended('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{')).toBe('던짐');
      expect(await ended('HTTP/1.1 100 Continue\r\n\r\n')).toBe('던짐');
    } finally {
      for (const c of sockets) c.destroy();
      s.close();
    }
  });
});

describe('기록 (FR-2808)', () => {
  it('H-16 질문을 넘기면 감사 한 줄 — 누가·언제·바이트 수. 본문·질의·비밀 글이 감사에도 로그에도 없다', async () => {
    const body = JSON.stringify({ text: '비밀스러운질문내용' });
    const r = await call('/dock/api/sessions/t1/prompt?q=hidden-query', { method: 'POST', body, headers: { ...csrf, cookie: alice.cookie, 'content-type': 'application/json' } });
    expect(r.status).toBe(202);
    await call('/dock/api/sessions/t1', { headers: { cookie: alice.cookie } });
    await until(async () => (await asks()).length > 0);
    const rows = await asks();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: ALICE.toLowerCase(), targetType: 'dock.session', targetId: 't1', detail: { bytes: Buffer.byteLength(body), status: 202 }, requestId: r.headers['x-request-id'] });
    expect(rows[0].ip).toBeTruthy();

    // 실패하는 길의 로그까지 — 모두 모아 대조한다
    await call('/dock/redirect?q=hidden-query', { headers: { cookie: alice.cookie } });
    await call('/dock/die?q=hidden-query', { headers: { cookie: alice.cookie } }).catch(() => undefined);
    const text = logs.join('') + JSON.stringify(rows);
    expect(text).toContain('dock.proxy_failed');
    for (const no of ['비밀스러운질문내용', 'hidden-query', SECRET, alice.sid, '홍 길동']) expect(text, no).not.toContain(no);
  });

  it('H-16 닿지 못한 질문도 남고(결과 상태), 주소를 달리 적어도 남는다', async () => {
    mod.options.contract = 1;
    await call('/dock/api/sessions/t1/pr%6fmpt/', { method: 'POST', body: 'x', headers: { ...csrf, cookie: alice.cookie } });
    await until(async () => (await asks()).length === 1);
    expect((await asks())[0]).toMatchObject({ targetId: 't1', detail: { bytes: 1, status: 200 } });
  });

  it('H-16 **모듈이 본문을 다 받기 전에 답해도 보낸 바이트 수를 다 적는다**, 인코딩한 빗금이 든 대화 번호도 남는다', async () => {
    mod.options.earlyAnswer = true;
    const req = request({ host: '127.0.0.1', port: on.port, path: '/dock/api/sessions/a%2Fb/prompt', method: 'POST', agent: false, headers: { ...csrf, cookie: alice.cookie, 'content-length': '10' } });
    const res = new Promise<IncomingMessage>((ok) => req.on('response', ok));
    req.write('hello');
    const r = await res;
    expect(r.statusCode).toBe(202);
    req.end('world');
    for await (const _ of r);
    await until(async () => (await asks()).length > 0);
    const rows = await asks();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetId: 'a%2Fb', detail: { bytes: 10, status: 202 } });
  });

  it('감사 기록이 실패해도 질문은 가고 `dock.audit_failed`가 남는다', async () => {
    vi.spyOn(on.audit, 'record').mockRejectedValue(new Error('기록 실패'));
    expect((await call('/dock/api/sessions/t1/prompt', { method: 'POST', body: '{}', headers: { ...csrf, cookie: alice.cookie } })).status).toBe(202);
    await until(() => logs.some((l) => l.includes('dock.audit_failed')));
  });
});

describe('예전 LLM 질문은 읽기·지우기만 (FR-2809)', () => {
  const api = (path: string, method: string, body?: unknown, port?: number) =>
    call(path, { method, port, headers: { cookie: alice.cookie, [CSRF_HEADER]: '1', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  it('**질문·새 고정·지시문 저장은 409와 까닭**, 읽기·고정 풀기·지우기는 된다', async () => {
    const [c] = await db.insert(llmConversations).values({ userId: ALICE, title: '예전 대화', pinnedAt: new Date() }).returning();
    for (const [p, m, b] of [
      ['/api/llm/ask', 'POST', { providerId: randomUUID(), question: '새 질문' }],
      ['/api/llm/ask', 'POST', { providerId: randomUUID(), conversationId: c.id, question: '이어 묻기' }],
      [`/api/llm/conversations/${c.id}/pin`, 'PUT', undefined],
      ['/api/llm/prompts', 'POST', { name: 'n', content: 'c' }],
      [`/api/llm/prompts/${randomUUID()}`, 'PATCH', { name: 'n' }],
    ] as const) {
      const r = await api(p, m, b);
      expect([r.status, r.json().code], `${m} ${p}`).toEqual([409, 'DOCK_ENABLED']);
      expect(r.json().message).toContain('도우미');
    }
    expect((await api('/api/llm/conversations', 'GET')).json().items).toHaveLength(1);
    expect((await api(`/api/llm/conversations/${c.id}`, 'GET')).json().title).toBe('예전 대화');
    expect((await api(`/api/llm/conversations/${c.id}/pin`, 'DELETE')).status).toBe(200);
    expect((await api('/api/llm/conversations', 'GET')).json().items[0].pinned).toBe(false);
    expect((await api(`/api/llm/conversations/${c.id}`, 'DELETE')).status).toBe(200);
    // LLM 연결 관리는 그대로다 — 막는 것은 도킹이 아니라 권한이다
    expect((await api('/api/llm/admin/providers', 'GET')).status).toBe(403);
    expect((await api('/api/llm/providers', 'GET')).status).toBe(200);
  });

  it('로그인하지 않은 사람에게는 도킹을 말하지 않는다 — 401이 먼저다', async () => {
    expect((await call('/api/llm/ask', { method: 'POST', body: '{}', headers: { [CSRF_HEADER]: '1', 'content-type': 'application/json' } })).status).toBe(401);
  });
});

describe('도킹을 쓰지 않는 설치 (FR-2800)', () => {
  let off: App;
  beforeAll(async () => {
    off = await startApp({});
  }, 60_000);
  afterAll(async () => {
    await off?.app.close();
  });

  it('`/dock/…`은 404 `OFF` — 로그인하지 않아도 같다. 모듈에 아무것도 가지 않는다', async () => {
    for (const headers of [{}, { cookie: alice.cookie }] as Record<string, string>[]) {
      expect(err(await call('/dock/', { port: off.port, headers }))).toEqual([404, 'OFF', 'host']);
      expect(err(await call('/dock/api/sessions/t1/prompt', { port: off.port, method: 'POST', body: '{}', headers }))).toEqual([404, 'OFF', 'host']);
    }
    off.bus.revoke(ALICE.toLowerCase());
    expect((await call('/api/dock/status', { port: off.port, headers: { cookie: alice.cookie } })).json()).toEqual({ enabled: false, ok: false, name: 'AI 도우미', reason: 'down' });
    expect(mod.requests).toEqual([]);
  });

  it('예전 LLM 질문이 그대로 쓰인다 — 지시문 저장과 질문이 도킹에 막히지 않는다', async () => {
    const h = { cookie: alice.cookie, [CSRF_HEADER]: '1', 'content-type': 'application/json' };
    expect((await call('/api/llm/prompts', { port: off.port, method: 'POST', body: JSON.stringify({ name: 'n', content: 'c' }), headers: h })).status).toBe(201);
    // 없는 LLM이라 404 — 가드(409)를 지났다
    expect((await call('/api/llm/ask', { port: off.port, method: 'POST', body: JSON.stringify({ providerId: randomUUID(), question: 'q' }), headers: h })).status).toBe(404);
  });
});
