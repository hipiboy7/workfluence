import { Logger } from '@nestjs/common';
import { sign } from 'cookie-signature';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode, Principal } from '@workfluence/shared';
import { COLLAB_CLOSE_REFUSED, COLLAB_LIMITS, COLLAB_MSG, COLLAB_SCHEMA_PARAM, DOCUMENT_SCHEMA_VERSION, MAX_DOCUMENT_NODES, type CollabStatus } from '@workfluence/shared';
import { createServer } from 'node:http';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { AuditService } from '../../audit/audit.service';
import { isLogLine, type LogLine } from '../../common/log-line';
import { RevocationBus } from '../../common/revocation.bus';
import { loadEnv, type AppEnvToken } from '../../config/config.module';
import { SettingsService } from '../../settings/settings.service';
import { PageAccessService } from '../page-access.service';
import { PageRestrictionService } from '../page-restriction.service';
import { PageRestrictionUseCases } from '../page-restriction.usecases';
import type { SessionUser } from '../../auth/auth.guard';
import { SpacesService } from '../../spaces/spaces.service';
import { SpaceUseCases } from '../../spaces/spaces.usecases';
import { UsersService } from '../../users/users.service';
import { NO_IMAGES } from '../../test/images';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../../test/db';
import { testNotifications } from '../../test/notifications';
import { PagesController } from '../pages.module';
import { PageUseCases } from '../pages.usecases';
import { PagesService } from '../pages.service';
import type { Ledger } from '../domain/makers';
import { MAX_PRESENCE_BINDS, MAX_UNWRITTEN_PRESENCE_BINDS } from '../domain/presence';
import { docFromYDoc, yDocFromDoc } from '../domain/ydoc';
import { CollabGateway, SAVE_FAILED_REASON } from './collab.gateway';
import { SESSION_COOKIE } from './session-auth';

/**
 * B등급 통합 — **실제 PostgreSQL** (3절).
 *
 * **왜 이 파일이 생겼나.** 이 게이트웨이는 저장소에서 상태가 가장 복잡한 368줄인데
 * 단위·통합 테스트가 한 건도 없었다 (P6 코드 리뷰 12). 그 사이에 "창을 닫으면
 * 프로세스가 죽는다", "접속만 해도 작성자가 바뀐다", "방이 고아가 되어 편집이 통째로
 * 사라진다"가 함께 들어와 있었다. 전부 **한 번 돌려 보면 드러나는 것**이다.
 *
 * 소켓은 가짜를 쓴다. 진짜 WebSocket을 띄우면 이 파일이 확인하는 것이 프로토콜이
 * 되는데, 확인하고 싶은 것은 **방의 상태 기계**다.
 */

type FakeSocket = {
  sent: Buffer[];
  closed: { code?: number; reason?: string } | null;
  terminated: boolean;
  pinged: number;
  readyState: number;
  OPEN: number;
  send(d: Buffer): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
  on(event: string, fn: (...a: never[]) => void): void;
  emit(event: string, ...a: unknown[]): void;
};

function fakeSocket(): FakeSocket {
  const handlers = new Map<string, ((...a: never[]) => void)[]>();
  return {
    sent: [],
    closed: null,
    terminated: false,
    pinged: 0,
    readyState: 1,
    OPEN: 1,
    send(d) {
      this.sent.push(d);
    },
    close(code, reason) {
      this.closed = { code, reason };
      this.readyState = 3;
      this.emit('close');
    },
    terminate() {
      this.terminated = true;
      this.readyState = 3;
    },
    ping() {
      this.pinged += 1;
    },
    on(event, fn) {
      handlers.set(event, [...(handlers.get(event) ?? []), fn]);
    },
    emit(event, ...a) {
      for (const fn of handlers.get(event) ?? []) (fn as (...x: unknown[]) => void)(...a);
    },
  };
}

/**
 * 게이트웨이의 안쪽을 직접 부른다.
 *
 * `upgrade()`를 타려면 진짜 `IncomingMessage`와 HTTP 서버가 필요하다. 그 배선은
 * E2E가 이미 브라우저로 확인한다 (`e2e/collab.spec.ts`). 여기서 확인하는 것은
 * **방을 얻고, 붙고, 쓸고, 끊는** 안쪽이다.
 */
type Internals = {
  room(pageId: string, versionNo: number): Promise<{ doc: Y.Doc; lastActor: string | null; members: Set<unknown> }>;
  heartbeat(): void;
  join(pageId: string, room: unknown, socket: unknown, principal: Principal, name: string, sid: string, spaceId: string, ip?: string | null): void;
  sweep(): Promise<void>;
  heartbeat(): void;
  rooms: Map<string, { lastActor: string | null; members: Set<unknown> }>;
};

let db: TestDb;
let gw: CollabGateway;
let inner: Internals;
let bus: RevocationBus;
let env: AppEnvToken;
let userId = '';
let otherId = '';
let spaceId = '';
let pageId = '';
let sid = '';
let mail: { notify: ReturnType<typeof vi.fn> };
let build: () => CollabGateway;

const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA';
const doc = (t: string): DocNode => ({ type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });

async function mkUser(username: string): Promise<string> {
  const r = await db.execute<{ id: string }>(
    sql`INSERT INTO users (username, display_name, role, status, password_hash) VALUES (${username}, ${username}, 'admin', 'active', ${HASH}) RETURNING id`,
  );
  return r.rows[0].id;
}

async function mkSession(uid: string, createdAt = Date.now()): Promise<string> {
  const id = `sid-${uid.slice(0, 8)}-${Math.random().toString(36).slice(2, 8)}`;
  await db.execute(
    sql`INSERT INTO sessions (sid, sess, expire) VALUES (${id}, ${JSON.stringify({ userId: uid, createdAt })}::json, now() + interval '1 hour')`,
  );
  return id;
}

/** 실제로 글자를 바꾸는 Yjs 변경을 만든다 */
function editUpdate(from: Y.Doc, text: string): Buffer {
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(from));
  const frag = client.getXmlFragment('default');
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  frag.insert(frag.length, [p]);
  return Buffer.concat([Buffer.of(0), Buffer.from(Y.encodeStateAsUpdate(client, Y.encodeStateVector(from)))]);
}

beforeAll(async () => {
  ({ db } = await openTestDb());
  env = { ...loadEnv(), WF_COLLAB_IDLE_SAVE_MS: 1, WF_COLLAB_RECHECK_MS: 0, WF_COLLAB_PING_MS: 30_000 };
});
afterAll(closeTestDb);

beforeEach(async () => {
  await resetTables(db);
  userId = await mkUser('collab-a');
  otherId = await mkUser('collab-b');
  sid = await mkSession(userId);

  const spaces = new SpacesService(db);
  const notifications = testNotifications(db);
  const pagesSvc = new PagesService(db, spaces, new PageAccessService(db, spaces), notifications);
  const users = new UsersService(db, new SettingsService(db, env), new RevocationBus());
  bus = new RevocationBus();
  mail = { notify: vi.fn(async () => undefined) };
  // **같은 배선으로 하나 더 만들 수 있게 둔다.** 재기동을 흉내 내려면 메모리를 잃은 두 번째
  // 게이트웨이가 필요하다 (P8 FR-903)
  build = () =>
    new CollabGateway(
      db,
      env,
      new PageAccessService(db, spaces),
      users,
      pagesSvc,
      new AuditService(db),
      mail as unknown as ConstructorParameters<typeof CollabGateway>[6],
      new SettingsService(db, env),
      bus,
    );
  gw = build();
  gw.onModuleInit();
  inner = gw as unknown as Internals;

  const space = await spaces.create({ name: '협업방', kind: 'personal', categoryId: null, description: '' }, { id: userId, role: 'admin' });
  spaceId = space.id;
  // 만들기는 트리 잠금을 쓴다 — 트랜잭션 안에서 부른다 (P14 D.1)
  const page = await db.transaction((tx) => pagesSvc.create({ spaceId, parentId: null, title: '문서', content: doc('처음') }, { id: userId, role: 'admin' }, tx));
  pageId = page.id;
});

/**
 * **다음 파일로 넘어가기 전에 저장을 끝낸다.**
 *
 * 퇴장 저장은 `void ... .catch(...)`라 테스트가 끝나도 진행 중일 수 있다. 그 트랜잭션이
 * 살아 있는 채로 다음 파일의 `resetTables`가 `TRUNCATE`를 걸면 **교착이 난다** —
 * 그 파일은 "앞 테스트의 상태가 샌다"로 깨지고, 원인은 여기에 있다 (T-028과 같은 자리).
 */
afterEach(async () => {
  await gw.onModuleDestroy().catch(() => undefined);
  await new Promise((r) => setTimeout(r, 30));
});

async function currentVersion(): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`SELECT current_version_no AS n FROM pages WHERE id = ${pageId}`);
  return Number(r.rows[0].n);
}

async function attach(uid = userId, session = sid): Promise<{ socket: FakeSocket; room: Awaited<ReturnType<Internals['room']>> }> {
  const page = await db.execute<{ n: number }>(sql`SELECT current_version_no AS n FROM pages WHERE id = ${pageId}`);
  const room = await inner.room(pageId, Number(page.rows[0].n));
  const socket = fakeSocket();
  inner.join(pageId, room, socket, { id: uid, role: 'admin' }, 'tester', session, spaceId);
  return { socket, room };
}


/** 경고 spy가 받은 event 줄 (P11 D.4) — 문장이 아니라 event 코드와 필드로 가린다 */
const eventLines = (spy: { mock: { calls: unknown[][] } }): LogLine[] => spy.mock.calls.map((c) => c[0]).filter(isLogLine);

describe('한 프레임의 상한 (P12 FR-1320, 보류 27)', () => {
  it('**서버가 16MiB를 넘는 프레임을 읽지 않는다** — `ws`의 `maxPayload`로 건다', () => {
    const server = createServer();
    try {
      gw.attach(server);
      expect((gw as unknown as { wss: { options: { maxPayload: number } } }).wss.options.maxPayload).toBe(COLLAB_LIMITS.maxFrameBytes);
    } finally {
      server.close();
    }
  });

  it('넘으면 그 연결을 닫고 warn 한 줄 — 누구의 어느 페이지인지와 상한', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { socket } = await attach();
      socket.emit('error', Object.assign(new RangeError('Max payload size exceeded'), { code: 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' }));
      expect(socket.closed).not.toBeNull();
      const lines = eventLines(warn).filter((l) => l.event === 'collab.frame_too_large');
      expect(lines.map((l) => l.fields)).toEqual([{ pageId, userId, limitBytes: COLLAB_LIMITS.maxFrameBytes }]);
      // 다른 소켓 오류는 닫기만 한다
      const other = await attach();
      other.socket.emit('error', new Error('ECONNRESET'));
      expect(eventLines(warn).filter((l) => l.event === 'collab.frame_too_large')).toHaveLength(1);
      // 감사에도(다른 소켓 오류는 남기지 않는다) 거절로 남는다 — 화면이 "관리자가 감사로그에서 본다"고 말한다
      await gw.onModuleDestroy();
      const rows = await db.execute<{ actor_id: string; detail: { rule: string } }>(sql`SELECT actor_id, detail FROM audit_events WHERE action = 'page.collab.reject'`);
      expect(rows.rows.map((r) => [r.actor_id, r.detail.rule])).toEqual([[userId, 'size']]);
    } finally {
      warn.mockRestore();
    }
  });

  it('이미 끊은 연결의 늦은 오류는 남기지 않는다 — 강제 종료 뒤에 온 것이 그 사람의 거절로 남지 않게 (P12 종료 루틴 자체 점검 6)', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { socket } = await attach();
      bus.revoke(userId);
      socket.emit('error', Object.assign(new RangeError('Max payload size exceeded'), { code: 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' }));
      expect(eventLines(warn).filter((l) => l.event === 'collab.frame_too_large')).toHaveLength(0);
      await gw.onModuleDestroy();
      const rows = await db.execute(sql`SELECT 1 FROM audit_events WHERE action = 'page.collab.reject'`);
      expect(rows.rows).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('마지막 퇴장 저장 (FR-710)', () => {
  it('고친 뒤 마지막 사람이 나가면 버전이 하나 남는다', async () => {
    const before = await currentVersion();
    const { socket, room } = await attach();
    socket.emit('message', editUpdate(room.doc, '새 문단'));
    socket.close();
    await vi.waitFor(async () => expect(await currentVersion()).toBe(before + 1));
  });

  it('**접속만 하고 아무것도 안 고치면 버전이 생기지 않는다** (FR-707)', async () => {
    const before = await currentVersion();
    const { socket, room } = await attach();
    // 화면이 접속 직후 보내는 "내 빈 문서 전체" — 내용은 하나도 안 바뀐다
    socket.emit('message', Buffer.concat([Buffer.of(0), Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()))]));
    expect(room.lastActor).toBeNull();
    socket.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(await currentVersion()).toBe(before);
  });

  it('**접속만으로 작성자가 바뀌지 않는다** (FR-802)', async () => {
    const a = await attach(userId);
    a.socket.emit('message', editUpdate(a.room.doc, 'A가 쓴 글'));
    expect(a.room.lastActor).toBe(userId);

    // B가 들어와 자기 상태를 보낸다. 아무것도 안 고쳤다
    const b = fakeSocket();
    inner.join(pageId, a.room, b, { id: otherId, role: 'admin' }, 'B', await mkSession(otherId), spaceId);
    b.emit('message', Buffer.concat([Buffer.of(0), Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()))]));
    expect(a.room.lastActor).toBe(userId);
  });
});

describe('저장이 실패해도 프로세스가 죽지 않는다 (P6 코드 리뷰 1)', () => {
  it('페이지가 사라진 채로 마지막 사람이 나가도 처리되지 않은 거부가 생기지 않는다', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => void unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { socket, room } = await attach();
      socket.emit('message', editUpdate(room.doc, '쓰는 중'));
      // 다른 사람이 그 사이에 페이지를 휴지통에 넣었다
      await db.execute(sql`UPDATE pages SET deleted_at = now() WHERE id = ${pageId}`);
      socket.close();
      await new Promise((r) => setTimeout(r, 100));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('살아 있는 연결의 권한 (P7 FR-800·805)', () => {
  it('세션이 사라지면 다음 재판정에서 끊는다', async () => {
    const { socket } = await attach();
    await db.execute(sql`DELETE FROM sessions WHERE sid = ${sid}`);
    await inner.sweep();
    expect(socket.closed?.code).toBe(1008);
    expect(socket.closed?.reason).toBe('세션 없음');
  });

  it('계정이 비활성이 되면 끊는다', async () => {
    const { socket } = await attach();
    await db.execute(sql`UPDATE users SET status = 'pending' WHERE id = ${userId}`);
    await inner.sweep();
    expect(socket.closed?.reason).toBe('계정 비활성');
  });

  it('**스페이스에서 쓰기 권한을 잃으면 끊는다** — 스페이스 중지는 버스로 오지 않아 주기 재판정이 본다', async () => {
    const other = await mkSession(otherId);
    const { socket } = await attach(otherId, other);
    // 남의 개인 스페이스다 — 애초에 못 들어오지만, 들어온 뒤 잃는 경우를 만든다
    await db.execute(sql`UPDATE spaces SET status = 'suspended' WHERE id = ${spaceId}`);
    await inner.sweep();
    expect(socket.closed?.reason).toBe('쓰기 권한 없음');
  });

  it('**페이지를 지우면 끊는다** — 재판정이 스페이스가 아니라 페이지를 본다 (P23 D.1)', async () => {
    const { socket } = await attach();
    await db.execute(sql`UPDATE pages SET deleted_at = now() WHERE id = ${pageId}`);
    await inner.sweep();
    expect(socket.closed?.reason).toBe('쓰기 권한 없음');
  });

  it('**DB가 흔들려 판정하지 못하면 끊지 않는다** — 다음 주기에 다시 본다', async () => {
    const { socket } = await attach();
    const pages = (gw as unknown as { db: { query: { pages: { findFirst: (...a: unknown[]) => unknown } } } }).db.query.pages;
    const readFail = vi.spyOn(pages, 'findFirst').mockRejectedValueOnce(new Error('연결이 끊겼다'));
    try {
      await inner.sweep();
      expect(readFail).toHaveBeenCalled();
      expect(socket.closed).toBeNull();
    } finally {
      readFail.mockRestore();
    }
  });

  it('아무 문제가 없으면 끊지 않는다', async () => {
    const { socket } = await attach();
    await inner.sweep();
    expect(socket.closed).toBeNull();
  });

  it('**없는 페이지·지운 페이지·볼 수 없는 페이지의 접속 거절이 같다** (P23 FR-2602)', async () => {
    const handleUpgrade = vi.fn();
    const inside = gw as unknown as { wss: unknown; upgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> };
    inside.wss = { handleUpgrade, close: () => undefined };
    const outsider = (await db.execute<{ id: string }>(sql`INSERT INTO users (username, display_name, role, status, password_hash) VALUES ('collab-x', 'collab-x', 'member', 'active', ${HASH}) RETURNING id`)).rows[0].id;
    /** 그 사람의 세션으로 그 페이지에 붙어 보고, 소켓에 쓰인 것을 돌려준다 */
    const connect = async (id: string, as: string): Promise<string> => {
      const written: string[] = [];
      const cookie = `${SESSION_COOKIE}=${encodeURIComponent(`s:${sign(as, env.WF_SESSION_SECRET)}`)}`;
      await inside.upgrade(
        { url: `/api/ws/pages/${id}?${COLLAB_SCHEMA_PARAM}=${DOCUMENT_SCHEMA_VERSION}`, headers: { host: 'wiki.example.internal', origin: 'https://wiki.example.internal', cookie }, socket: {} },
        { on: () => undefined, once: () => undefined, write: (t: string) => written.push(t), destroy: () => written.push('닫음') },
        Buffer.alloc(0),
      );
      return written.join('');
    };
    const theirs = await mkSession(outsider);
    const missing = await connect(randomUUID(), sid);
    expect(missing).toContain('401');
    expect(await connect(pageId, theirs)).toBe(missing);
    // 시험이 다른 까닭(쿠키·주소)으로 거절된 것이 아니다 — 주인은 붙는다
    expect(await connect(pageId, sid)).toBe('');
    expect(handleUpgrade).toHaveBeenCalledTimes(1);
    await db.execute(sql`UPDATE pages SET deleted_at = now() WHERE id = ${pageId}`);
    expect(await connect(pageId, sid)).toBe(missing);
  });

  it('**세션 파기는 즉시 전달된다** — 주기를 기다리지 않는다 (FR-805)', async () => {
    const { socket } = await attach();
    bus.revoke(userId);
    expect(socket.closed?.code).toBe(1008);
  });

  it('남의 세션 파기에는 끊기지 않는다', async () => {
    const { socket } = await attach();
    bus.revoke(otherId);
    expect(socket.closed).toBeNull();
  });
});

describe('페이지의 제한이 바뀌면 그 자리에서 다시 본다 (P23 D.4-6, FR-2605)', () => {
  const usual = { recheck: 0 };
  let ownerId = '';
  let mateId = '';
  let teamPageId = '';
  const settled = () => (gw as unknown as { drain(): Promise<void> }).drain();
  const member = async (username: string) =>
    (await db.execute<{ id: string }>(sql`INSERT INTO users (username, display_name, role, status, password_hash) VALUES (${username}, ${username}, 'member', 'active', ${HASH}) RETURNING id`)).rows[0].id;
  const join = async (uid: string, id = teamPageId) => {
    const room = await inner.room(id, 1);
    const socket = fakeSocket();
    inner.join(id, room, socket, { id: uid, role: 'member' }, 'tester', await mkSession(uid), spaceId);
    return socket;
  };
  /** 화면이 부르는 길 그대로 건다 — 커밋 뒤에 버스를 울린다 */
  const restriction = (id: string, level: 'none' | 'edit' | 'view') => {
    const access = new PageAccessService(db, new SpacesService(db));
    const uc = new PageRestrictionUseCases(new PageRestrictionService(db, access), access, new AuditService(db), bus, db);
    return uc.set(id, { level, people: [] }, { id: ownerId, role: 'member' } as SessionUser, { ip: null });
  };

  beforeEach(async () => {
    // **주기는 5분으로 둔다** — 곧바로 끊기는 것이 주기 덕이 아님을 본다
    await gw.onModuleDestroy();
    usual.recheck = env.WF_COLLAB_RECHECK_MS;
    env = { ...env, WF_COLLAB_RECHECK_MS: 300_000 };
    gw = build();
    gw.onModuleInit();
    inner = gw as unknown as Internals;
    ownerId = await member('team-owner');
    mateId = await member('team-mate');
    const spaces = new SpacesService(db);
    const owner = { id: ownerId, role: 'member' as const };
    const sp = await spaces.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, owner);
    spaceId = sp.id;
    await spaces.addMember(sp.id, { username: 'team-mate', role: 'editor' }, owner);
    const pagesSvc = new PagesService(db, spaces, new PageAccessService(db, spaces), testNotifications(db));
    const mk = (title: string, parentId: string | null) => db.transaction((tx) => pagesSvc.create({ spaceId, parentId, title, content: doc('처음') }, owner, tx));
    parentPageId = (await mk('상위', null)).id;
    teamPageId = (await mk('하위', parentPageId)).id;
  });
  let parentPageId = '';
  afterEach(() => {
    env = { ...env, WF_COLLAB_RECHECK_MS: usual.recheck };
  });

  it('**보기 제한을 걸면 하위를 편집하던 사람까지 끊긴다** — 고칠 수 있는 사람의 연결은 그대로다. 남긴 글은 방이 저장한다 (D.4-7)', async () => {
    const mate = await join(mateId);
    const mine = await join(ownerId);
    const parent = await join(mateId, parentPageId);
    const room = await inner.room(teamPageId, 1);
    mate.emit('message', editUpdate(room.doc, '끊기기 전에 쓴 글'));
    await restriction(parentPageId, 'view');
    await settled();
    expect([mate.closed?.code, parent.closed?.code, mine.closed]).toEqual([1008, 1008, null]);
    mate.emit('message', editUpdate(room.doc, '끊긴 뒤'));
    await gw.flush(teamPageId);
    const saved = await db.execute<{ t: string; by: string }>(sql`SELECT search_text AS t, updated_by AS by FROM pages WHERE id = ${teamPageId}`);
    expect(saved.rows[0].t).toContain('끊기기 전에 쓴 글');
    expect(saved.rows[0].t).not.toContain('끊긴 뒤');
    expect(saved.rows[0].by).toBe(mateId);
  });

  it('**편집 제한은 그 페이지의 연결만 끊는다** — 하위는 물려받지 않는다. 같은 제한을 다시 걸면 아무 일도 없다', async () => {
    const parent = await join(mateId, parentPageId);
    const child = await join(mateId);
    await restriction(parentPageId, 'edit');
    await settled();
    expect([parent.closed?.code, child.closed]).toEqual([1008, null]);
  });

  it('**곧바로 본 판정이 DB 오류로 실패하면 끊지 않고 다음 쓸기가 다시 본다** — 주기까지 미루지 않는다', async () => {
    const mate = await join(mateId);
    const access = (gw as unknown as { access: PageAccessService }).access;
    const find = vi.spyOn(access, 'find').mockRejectedValueOnce(new Error('연결이 끊겼다'));
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await restriction(parentPageId, 'view');
      await settled();
      expect(mate.closed).toBeNull();
      expect(eventLines(warn).map((l) => l.event)).toContain('collab.recheck_failed');
      await inner.sweep();
      expect(mate.closed?.code).toBe(1008);
    } finally {
      find.mockRestore();
      warn.mockRestore();
    }
  });

  it('**붙는 중에 제한이 걸리면 붙자마자 다시 본다** — 그 알림은 아직 없던 연결을 보지 못했다', async () => {
    const socket = fakeSocket();
    let connected!: (ws: unknown) => void;
    const inside = gw as unknown as { wss: unknown; upgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> };
    inside.wss = { handleUpgrade: (_q: unknown, _s: unknown, _h: unknown, cb: (ws: unknown) => void) => (connected = cb), close: () => undefined };
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(`s:${sign(await mkSession(mateId), env.WF_SESSION_SECRET)}`)}`;
    await inside.upgrade(
      { url: `/api/ws/pages/${teamPageId}?${COLLAB_SCHEMA_PARAM}=${DOCUMENT_SCHEMA_VERSION}`, headers: { host: 'wiki.example.internal', origin: 'https://wiki.example.internal', cookie }, socket: {} },
      { on: () => undefined, once: () => undefined, write: () => undefined, destroy: () => undefined },
      Buffer.alloc(0),
    );
    await restriction(teamPageId, 'view');
    connected(socket);
    await settled();
    expect(socket.closed?.code).toBe(1008);
  });

  /** Crew를 바꾸는 길 그대로 — 화면용 API와 공개 API가 이 유스케이스를 함께 부른다 (D.4-11) */
  const crew = () => new SpaceUseCases(new SpacesService(db), new AuditService(db), db, bus);
  const asOwner = () => ({ id: ownerId, role: 'member' }) as SessionUser;

  it('**Crew에서 빼면 그 공간의 열린 연결이 모두 그 자리에서 끊긴다** — 남은 사람과 다른 공간의 연결은 그대로다 (D.4-11)', async () => {
    const open = [await join(mateId), await join(mateId, parentPageId)];
    const mine = await join(ownerId);
    const elsewhere = await attach();
    await crew().removeMember(spaceId, mateId, asOwner(), { ip: null });
    await settled();
    expect(open.map((s) => s.closed)).toEqual([
      { code: 1008, reason: '쓰기 권한 없음' },
      { code: 1008, reason: '쓰기 권한 없음' },
    ]);
    expect([mine.closed, elsewhere.socket.closed]).toEqual([null, null]);
  });

  it('**읽기만 하는 자리로 내리면 끊기고, 고칠 수 있는 채로면 그대로다** (D.4-11)', async () => {
    const mate = await join(mateId);
    await crew().changeMemberRole(spaceId, mateId, 'editor', asOwner(), { ip: null });
    await settled();
    expect(mate.closed).toBeNull();
    await crew().changeMemberRole(spaceId, mateId, 'viewer', asOwner(), { ip: null });
    await settled();
    expect(mate.closed?.code).toBe(1008);
  });

  it('**빼기가 거절되면 끊지 않는다** — 커밋된 뒤에만 부른다', async () => {
    const mine = await join(ownerId);
    const recheck = vi.spyOn(bus, 'recheckSpace');
    await expect(crew().removeMember(spaceId, ownerId, asOwner(), { ip: null })).rejects.toThrow();
    await settled();
    expect(recheck).not.toHaveBeenCalled();
    expect(mine.closed).toBeNull();
  });

  it('**붙는 중에 Crew에서 빠지면 붙자마자 끊긴다** — 열린 방이 없어도 알림이 닿는다 (D.4-11)', async () => {
    const socket = fakeSocket();
    let connected!: (ws: unknown) => void;
    const inside = gw as unknown as { wss: unknown; upgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> };
    inside.wss = { handleUpgrade: (_q: unknown, _s: unknown, _h: unknown, cb: (ws: unknown) => void) => (connected = cb), close: () => undefined };
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(`s:${sign(await mkSession(mateId), env.WF_SESSION_SECRET)}`)}`;
    await inside.upgrade(
      { url: `/api/ws/pages/${teamPageId}?${COLLAB_SCHEMA_PARAM}=${DOCUMENT_SCHEMA_VERSION}`, headers: { host: 'wiki.example.internal', origin: 'https://wiki.example.internal', cookie }, socket: {} },
      { on: () => undefined, once: () => undefined, write: () => undefined, destroy: () => undefined },
      Buffer.alloc(0),
    );
    await crew().removeMember(spaceId, mateId, asOwner(), { ip: null });
    connected(socket);
    await settled();
    expect(socket.closed?.code).toBe(1008);
  });

  it('**보기 제한에 걸린 사람은 붙지 못한다** — 없는 페이지와 같은 거절이다 (FR-2602)', async () => {
    await restriction(parentPageId, 'view');
    const handleUpgrade = vi.fn();
    const inside = gw as unknown as { wss: unknown; upgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> };
    inside.wss = { handleUpgrade, close: () => undefined };
    const connect = async (id: string, uid: string): Promise<string> => {
      const written: string[] = [];
      const cookie = `${SESSION_COOKIE}=${encodeURIComponent(`s:${sign(await mkSession(uid), env.WF_SESSION_SECRET)}`)}`;
      await inside.upgrade(
        { url: `/api/ws/pages/${id}?${COLLAB_SCHEMA_PARAM}=${DOCUMENT_SCHEMA_VERSION}`, headers: { host: 'wiki.example.internal', origin: 'https://wiki.example.internal', cookie }, socket: {} },
        { on: () => undefined, once: () => undefined, write: (t: string) => written.push(t), destroy: () => written.push('닫음') },
        Buffer.alloc(0),
      );
      return written.join('');
    };
    expect(await connect(teamPageId, mateId)).toBe(await connect(randomUUID(), mateId));
    expect(handleUpgrade).not.toHaveBeenCalled();
    expect(await connect(teamPageId, ownerId)).toBe('');
  });
});

describe('하트비트 (P7 FR-801)', () => {
  it('첫 주기에는 ping만 보낸다', async () => {
    // **`await`를 빠뜨리면 이 테스트는 아무것도 확인하지 않는다.** `attach`가 DB에서
    // 양보하는 사이 `heartbeat()`가 빈 방을 돌아 단언이 한 번도 실행되지 않는다 (P7 자체 점검 4)
    const { socket } = await attach();
    inner.heartbeat();
    expect(socket.pinged).toBe(1);
    expect(socket.terminated).toBe(false);
  });

  it('pong이 없으면 다음 주기에 끊는다', async () => {
    const { socket } = await attach();
    inner.heartbeat(); // ping, alive=false
    inner.heartbeat(); // 답이 없었다 → terminate
    expect(socket.terminated).toBe(true);
  });

  it('pong이 오면 끊지 않는다', async () => {
    const { socket } = await attach();
    inner.heartbeat();
    socket.emit('pong');
    inner.heartbeat();
    expect(socket.terminated).toBe(false);
  });
});

describe('flush — 화면의 저장 버튼 (P6 코드 리뷰 11)', () => {
  it('**저장이 끝난 뒤에 돌아온다** — 호출부가 읽는 버전이 실제와 맞아야 한다', async () => {
    const before = await currentVersion();
    const { room } = await attach();
    const sock = [...room.members][0] as { socket: FakeSocket };
    sock.socket.emit('message', editUpdate(room.doc, '저장할 글'));
    const ok = await gw.flush(pageId, '새 제목');
    expect(ok.saved).toBe(true);
    expect(await currentVersion()).toBe(before + 1);
  });

  it('방이 없으면 `false`다 — 화면은 이 값을 보고 이동을 멈춘다', async () => {
    expect((await gw.flush(pageId)).saved).toBe(false);
  });

  it('**본문이 그대로여도 제목이 바뀌면 남는다** (P6 코드 리뷰 5b)', async () => {
    const before = await currentVersion();
    await attach();
    expect((await gw.flush(pageId, '제목만 고침')).saved).toBe(true);
    expect(await currentVersion()).toBe(before + 1);
    const r = await db.execute<{ title: string }>(sql`SELECT title FROM pages WHERE id = ${pageId}`);
    expect(r.rows[0].title).toBe('제목만 고침');
  });
});

describe('hasLiveEditors — 공개 API가 편집 중인 페이지를 알아본다 (docs/spinoff/public-api FR-2216)', () => {
  it('방이 없으면 false, 사람이 붙어 있으면 true, 모두 나가면 다시 false', async () => {
    expect(gw.hasLiveEditors(pageId)).toBe(false);
    const { room } = await attach();
    expect(gw.hasLiveEditors(pageId)).toBe(true);
    const sock = [...room.members][0] as { socket: FakeSocket };
    sock.socket.emit('close');
    await vi.waitFor(() => expect(gw.hasLiveEditors(pageId)).toBe(false));
  });

  it('**접속자가 없어도 저장 전 편집이 남은 방은 편집 중이다** — 공개 API가 정본을 바꾸면 그 입력이 사라진다', async () => {
    const { room, socket } = await attach();
    const sock = [...room.members][0] as { socket: FakeSocket };
    sock.socket.emit('message', editUpdate(room.doc, '저장 전 글'));
    room.members.clear();
    expect((room as unknown as { lastChangeAt: number }).lastChangeAt).not.toBe(0);
    expect(gw.hasLiveEditors(pageId)).toBe(true);
    void socket;
  });

  it('다른 페이지는 영향이 없다', async () => {
    await attach();
    expect(gw.hasLiveEditors('00000000-0000-4000-8000-000000000000')).toBe(false);
  });
});

describe('실시간 편집의 결함 셋 (P13 C.7, FR-1460~1462)', () => {
  const titleNow = async () => (await db.execute<{ title: string }>(sql`SELECT title FROM pages WHERE id = ${pageId}`)).rows[0].title;
  const idle = () => new Promise((r) => setTimeout(r, 5));

  it('**자동 저장이 먼저 남겼으면 "저장하고 보기로"는 저장된 것으로 답한다** — "남길 것이 없다"로 멈추지 않는다 (FR-1462)', async () => {
    const { room } = await attach();
    const sock = [...room.members][0] as { socket: FakeSocket };
    sock.socket.emit('message', editUpdate(room.doc, '자동 저장될 글'));
    const before = await currentVersion();
    await idle();
    await inner.sweep();
    await vi.waitFor(async () => expect(await currentVersion()).toBe(before + 1));
    expect(await gw.flush(pageId)).toEqual({ saved: true, reason: '', unchanged: true });
    expect(await currentVersion()).toBe(before + 1);
  });

  it('**제목만 바꿔도 유휴 저장이 싣는다** — 창을 닫아도 남고, 바꾼 사람이 작성자다 (FR-1460)', async () => {
    await attach();
    const before = await currentVersion();
    expect(await gw.setTitle(pageId, '방에 알린 제목', otherId)).toBe(true);
    await idle();
    await inner.sweep();
    await vi.waitFor(async () => expect(await titleNow()).toBe('방에 알린 제목'));
    expect(await currentVersion()).toBe(before + 1);
    const v = await db.execute<{ by: string }>(sql`SELECT created_by AS by FROM page_versions WHERE page_id = ${pageId} ORDER BY version_no DESC LIMIT 1`);
    expect(v.rows[0].by).toBe(otherId);
  });

  const lastAuthor = async () =>
    (await db.execute<{ by: string }>(sql`SELECT created_by AS by FROM page_versions WHERE page_id = ${pageId} ORDER BY version_no DESC LIMIT 1`)).rows[0].by;

  it('**방이 없으면 열어서 곧바로 남기고 닫는다** — 혼자 편집하다 떠나면 연결 닫기가 제목보다 먼저 닿는다 (좁은 자체 점검 1)', async () => {
    const before = await currentVersion();
    expect(await gw.setTitle(pageId, '떠나며 보낸 제목', otherId)).toBe(true);
    await vi.waitFor(async () => expect(await titleNow()).toBe('떠나며 보낸 제목'));
    expect(await currentVersion()).toBe(before + 1);
    expect(await lastAuthor()).toBe(otherId);
    await vi.waitFor(() => expect(inner.rooms.has(pageId)).toBe(false));
  });

  it('**퇴장 저장이 도는 사이 닿은 제목도 남는다** — 방을 닫지 않고 한 번 더 남긴다. 본문을 고쳐 저장하는 동안에도, 바뀐 것 없이 닫는 동안에도', async () => {
    const pagesSvc = (gw as unknown as { pagesSvc: PagesService }).pagesSvc;
    const original = pagesSvc.saveCollabVersion.bind(pagesSvc);
    // ① 본문을 고치고 떠난다 — 퇴장 저장의 트랜잭션이 도는 사이 제목이 닿는다
    {
      const { socket, room } = await attach();
      socket.emit('message', editUpdate(room.doc, '떠나기 전의 글'));
      const before = await currentVersion();
      const spy = vi.spyOn(pagesSvc, 'saveCollabVersion').mockImplementationOnce(async (...args) => {
        expect(await gw.setTitle(pageId, '저장 도중에 닿은 제목', userId)).toBe(true);
        return original(...args);
      });
      try {
        socket.close();
        await vi.waitFor(async () => expect(await titleNow()).toBe('저장 도중에 닿은 제목'));
        expect(await currentVersion()).toBe(before + 2);
        await vi.waitFor(() => expect(inner.rooms.has(pageId)).toBe(false));
      } finally {
        spy.mockRestore();
      }
    }
    // ② 바뀐 것 없이 떠난다 — 닫기 전 상태를 남기는 사이 제목이 닿는다
    {
      const { socket } = await attach();
      const before = await currentVersion();
      const internals = gw as unknown as { rememberState: (...a: unknown[]) => Promise<void> };
      const remember = internals.rememberState.bind(gw);
      const spy = vi.spyOn(internals, 'rememberState').mockImplementationOnce(async (...args: unknown[]) => {
        expect(await gw.setTitle(pageId, '닫는 도중에 닿은 제목', userId)).toBe(true);
        return remember(...args);
      });
      try {
        socket.close();
        await vi.waitFor(async () => expect(await titleNow()).toBe('닫는 도중에 닿은 제목'));
        expect(await currentVersion()).toBe(before + 1);
        await vi.waitFor(() => expect(inner.rooms.has(pageId)).toBe(false));
      } finally {
        spy.mockRestore();
      }
    }
  });

  it('실시간 편집이 꺼져 있으면 제목을 받지 않는다 — 방을 만들지 않는다', async () => {
    const saved = env;
    env = { ...env, WF_COLLAB_ENABLED: false };
    const off = build();
    env = saved;
    const before = await currentVersion();
    expect(await off.setTitle(pageId, '받을 곳 없음', userId)).toBe(false);
    expect((off as unknown as Internals).rooms.size).toBe(0);
    expect(await currentVersion()).toBe(before);
  });

  it('**저장하는 동안 들어온 제목을 지우지 않는다** — 다음 저장이 싣는다 (병합 전 검토 — 코드 리뷰 1·자체 점검 1)', async () => {
    await attach();
    const pagesSvc = (gw as unknown as { pagesSvc: PagesService }).pagesSvc;
    const original = pagesSvc.saveCollabVersion.bind(pagesSvc);
    // 저장 트랜잭션이 도는 사이 다른 사람이 제목을 바꾼다 — 예전에는 저장이 끝나며 그 제목을 지웠다
    const spy = vi.spyOn(pagesSvc, 'saveCollabVersion').mockImplementationOnce(async (...args) => {
      expect(await gw.setTitle(pageId, '저장 도중에 온 제목', otherId)).toBe(true);
      return original(...args);
    });
    try {
      expect((await gw.flush(pageId, '먼저 보낸 제목')).saved).toBe(true);
      expect(await titleNow()).toBe('먼저 보낸 제목');
      await idle();
      await inner.sweep();
      await vi.waitFor(async () => expect(await titleNow()).toBe('저장 도중에 온 제목'));
    } finally {
      spy.mockRestore();
    }
  });

  /** 화면이 부르는 두 문(제목·저장하고 보기로)을 **컨트롤러로** 본다 — 답의 모양과 감사는 컨트롤러가 만든다 (병합 전 검토) */
  describe('컨트롤러의 답과 감사', () => {
    const ctrl = () =>
      (() => {
        const pagesSvc = new PagesService(db, new SpacesService(db), new PageAccessService(db, new SpacesService(db)), testNotifications(db));
        return new PagesController(pagesSvc, new PageUseCases(pagesSvc, new AuditService(db), gw, {} as never, new PageAccessService(db, new SpacesService(db)), db, NO_IMAGES, bus));
      })();
    const me = () => ({ id: otherId, role: 'admin' }) as never;
    const audits = async (action: string) =>
      (await db.execute<{ actor: string; detail: Record<string, unknown> }>(sql`SELECT actor_id AS actor, detail FROM audit_events WHERE action = ${action} ORDER BY created_at`)).rows;
    /** 방의 문서를 받은 화면이 고친다 — 서버에 보내기 전의 스냅숏과 보낼 변경 */
    const screenEdit = (room: { doc: Y.Doc }, edit: (screen: Y.Doc) => void) => {
      const screen = new Y.Doc();
      Y.applyUpdate(screen, Y.encodeStateAsUpdate(room.doc));
      const before = Y.encodeStateVector(screen);
      edit(screen);
      return { snapshot: Buffer.from(Y.encodeSnapshot(Y.snapshot(screen))).toString('base64'), update: Y.encodeStateAsUpdate(screen, before) };
    };
    const screenOf = (room: { doc: Y.Doc }, text: string) =>
      screenEdit(room, (screen) => {
        const p = new Y.XmlElement('paragraph');
        p.insert(0, [new Y.XmlText(text)]);
        screen.getXmlFragment('default').insert(0, [p]);
      });
    /** 첫 문단의 첫 글자를 지우기만 한다 — 상태 벡터는 그대로다 */
    const screenDeleting = (room: { doc: Y.Doc }) =>
      screenEdit(room, (screen) => ((screen.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText).delete(0, 1));

    it('**제목을 바꾼 사람을 감사에 남긴다** — 저장의 작성자는 마지막으로 친 사람이라 흐려진다 (보안 검토 L2)', async () => {
      await attach();
      await expect(ctrl().collabTitle(pageId, { title: '감사에 남을 제목' }, me())).resolves.toEqual({ applied: true });
      expect(await audits('page.collab.title')).toEqual([{ actor: otherId, detail: { title: '감사에 남을 제목' } }]);
    });

    it('**방이 없어도 받고 감사에 남긴다** — 곧바로 버전이 된다 (좁은 자체 점검 1)', async () => {
      await expect(ctrl().collabTitle(pageId, { title: '떠나며 보낸 제목' }, me())).resolves.toEqual({ applied: true });
      expect(await audits('page.collab.title')).toEqual([{ actor: otherId, detail: { title: '떠나며 보낸 제목' } }]);
      await vi.waitFor(async () => expect(await titleNow()).toBe('떠나며 보낸 제목'));
    });

    it('**이미 남아 있으면 답과 감사가 그것을 말한다** — `unchanged` (코드 리뷰 7)', async () => {
      const { room } = await attach();
      const sock = [...room.members][0] as { socket: FakeSocket };
      sock.socket.emit('message', editUpdate(room.doc, '자동 저장될 글'));
      const before = await currentVersion();
      await idle();
      await inner.sweep();
      await vi.waitFor(async () => expect(await currentVersion()).toBe(before + 1));
      await expect(ctrl().flush(pageId, {}, me())).resolves.toMatchObject({ saved: true, unchanged: true, currentVersionNo: before + 1 });
      expect((await audits('page.collab.flush'))[0].detail).toMatchObject({ saved: true, unchanged: true });
    });

    it('**화면이 친 것을 서버가 받지 못했으면 저장했다고 답하지 않는다** — 끊긴 줄 모르는 연결에서 누른 것이다 (자체 점검 8)', { timeout: 20_000 }, async () => {
      const { room } = await attach();
      const { snapshot } = screenOf(room, '보내지 못한 글');
      const before = await currentVersion();
      await expect(ctrl().flush(pageId, { snapshot }, me())).resolves.toMatchObject({ saved: false, reason: expect.stringMatching(/닿지 않았다/) });
      expect(await currentVersion()).toBe(before);
    });

    it('**지우기만 한 것이 닿지 않았어도 저장했다고 답하지 않는다** — 상태 벡터로는 가릴 수 없었다 (좁은 자체 점검 2)', { timeout: 20_000 }, async () => {
      const { room } = await attach();
      const { snapshot } = screenDeleting(room);
      const before = await currentVersion();
      await expect(ctrl().flush(pageId, { snapshot }, me())).resolves.toMatchObject({ saved: false, reason: expect.stringMatching(/닿지 않았다/) });
      expect(await currentVersion()).toBe(before);
    });

    it('지운 것이 오는 중이면 기다렸다가 남긴다', { timeout: 20_000 }, async () => {
      const { room } = await attach();
      const sock = [...room.members][0] as { socket: FakeSocket };
      const { snapshot, update } = screenDeleting(room);
      const before = await currentVersion();
      const flushing = ctrl().flush(pageId, { snapshot }, me());
      setTimeout(() => sock.socket.emit('message', Buffer.concat([Buffer.of(0), Buffer.from(update)])), 200);
      await expect(flushing).resolves.toMatchObject({ saved: true, unchanged: false, currentVersionNo: before + 1 });
      const v = await db.execute<{ c: DocNode }>(sql`SELECT content_json AS c FROM page_versions WHERE page_id = ${pageId} ORDER BY version_no DESC LIMIT 1`);
      expect(JSON.stringify(v.rows[0].c)).toContain('"음"');
    });

    it('**막 친 글자가 오는 중이면 기다렸다가 남긴다** — 누르기 직전의 입력은 WebSocket으로 오는 중일 수 있다', { timeout: 20_000 }, async () => {
      const { room } = await attach();
      const sock = [...room.members][0] as { socket: FakeSocket };
      const { snapshot, update } = screenOf(room, '오는 중인 글');
      const before = await currentVersion();
      const flushing = ctrl().flush(pageId, { snapshot }, me());
      setTimeout(() => sock.socket.emit('message', Buffer.concat([Buffer.of(0), Buffer.from(update)])), 200);
      await expect(flushing).resolves.toMatchObject({ saved: true, unchanged: false, currentVersionNo: before + 1 });
    });
  });

  /**
   * **편집 중 세션 연장** (FR-1461). 연장은 "직전 주기 안에 실제로 문서를 바꿨는가"로 판정하는데, 예전에는 그 시각을 방에 두어 자동 저장이
   * 0으로 지웠다 — 띄엄띄엄 쓰는 사람은 거의 연장을 받지 못해 30분 유휴에 걸려 끊겼다. 사람마다 둔다
   */
  describe('편집 중 세션 연장 (FR-1461)', () => {
    async function withRecheckGateway() {
      const saved = env;
      env = { ...env, WF_COLLAB_RECHECK_MS: 60_000 };
      const g = build();
      env = saved;
      g.onModuleInit();
      const gi = g as unknown as Internals;
      const r = await gi.room(pageId, await currentVersion());
      const socket = fakeSocket();
      gi.join(pageId, r, socket, { id: userId, role: 'admin' }, 'tester', sid, spaceId);
      return { g, gi, r, socket };
    }
    const secondsLeft = async () =>
      Number((await db.execute<{ s: number }>(sql`SELECT extract(epoch FROM expire - now())::int AS s FROM sessions WHERE sid = ${sid}`)).rows[0].s);
    const dueNow = (r: { members: Set<unknown> }) => {
      for (const m of r.members) (m as { lastCheckedAt: number }).lastCheckedAt = 0;
    };

    it('**자동 저장이 지난 뒤의 재판정에서도 연장된다**', async () => {
      const { g, gi, r, socket } = await withRecheckGateway();
      try {
        socket.emit('message', editUpdate(r.doc, '조금 쓴다'));
        const before = await currentVersion();
        await idle();
        await gi.sweep();
        await vi.waitFor(async () => expect(await currentVersion()).toBe(before + 1));
        await db.execute(sql`UPDATE sessions SET expire = now() + interval '1 minute' WHERE sid = ${sid}`);
        dueNow(r);
        await gi.sweep();
        expect(await secondsLeft()).toBeGreaterThan(20 * 60);
        expect(socket.closed).toBeNull();
      } finally {
        await g.onModuleDestroy();
      }
    });

    it('열어만 둔 탭은 연장하지 않는다 — 유휴 타임아웃이 뜻을 잃지 않게', async () => {
      const { g, gi, r } = await withRecheckGateway();
      try {
        await db.execute(sql`UPDATE sessions SET expire = now() + interval '1 minute' WHERE sid = ${sid}`);
        dueNow(r);
        await gi.sweep();
        expect(await secondsLeft()).toBeLessThanOrEqual(60);
      } finally {
        await g.onModuleDestroy();
      }
    });
  });
});

describe('정본이 앞선 방 (자체 점검 7)', () => {
  it('그 사이 REST로 저장됐으면 협업 상태를 버리고 연결을 끊는다', async () => {
    const { socket, room } = await attach();
    socket.emit('message', editUpdate(room.doc, '협업으로 쓴 글'));
    // 다른 경로가 먼저 저장했다
    await db.execute(sql`UPDATE pages SET current_version_no = current_version_no + 1 WHERE id = ${pageId}`);
    await gw.flush(pageId);
    expect(socket.closed).not.toBeNull();
    expect(inner.rooms.has(pageId)).toBe(false);
  });
});

describe('빈 문서 보호가 퇴장 경로를 막는다 (P6 코드 리뷰 8)', () => {
  it('내용을 전부 지운 채 마지막 사람이 나가도 빈 버전이 덮이지 않는다', async () => {
    const before = await currentVersion();
    const { socket, room } = await attach();
    // 방의 문서를 통째로 비운다 (어긋난 동기화·클라이언트 버그가 만드는 상태)
    const empty = yDocFromDoc({ type: 'doc', content: [] });
    room.doc.transact(() => {
      const frag = room.doc.getXmlFragment('default');
      frag.delete(0, frag.length);
    }, { principal: { id: userId } });
    void empty;
    socket.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(await currentVersion()).toBe(before);
  });
});

describe('끊기로 한 연결 (P7 보안 검토 F1·F2)', () => {
  it('**끊은 뒤에 온 변경은 적용하지 않는다** — `close()`는 30초 동안 메시지를 더 올린다', async () => {
    const { socket, room } = await attach();
    bus.revoke(userId);
    expect(socket.closed?.code).toBe(1008);
    // 답하지 않는 클라이언트가 계속 보내는 상황
    socket.emit('message', editUpdate(room.doc, '끊긴 뒤에 쓴 글'));
    expect(room.lastActor).toBeNull();
    expect(room.members.size).toBe(0);
  });

  it('로그아웃은 **그 세션의 연결만** 끊는다 — 다른 기기 편집을 끊을 이유가 없다', async () => {
    const a = await attach(userId, sid);
    const otherSid = await mkSession(userId);
    const b = fakeSocket();
    inner.join(pageId, a.room, b, { id: userId, role: 'admin' }, '다른 기기', otherSid, spaceId);

    bus.revoke(userId, sid);
    expect(a.socket.closed?.code).toBe(1008);
    expect(b.closed).toBeNull();
  });

  it('비밀번호 변경·강제 종료는 `sid` 없이 불러 **전부** 끊는다', async () => {
    const a = await attach(userId, sid);
    const b = fakeSocket();
    inner.join(pageId, a.room, b, { id: userId, role: 'admin' }, '다른 기기', await mkSession(userId), spaceId);

    bus.revoke(userId);
    expect(a.socket.closed?.code).toBe(1008);
    expect(b.closed?.code).toBe(1008);
  });
});

describe('저장할 수 없는 문서 (P7 자체 점검 3)', () => {
  it('**검증에 실패하면 `flush`가 `saved: false`와 이유를 돌려준다**', async () => {
    const { room } = await attach();
    // 허용 목록 밖 노드를 방의 문서에 직접 넣는다 (깨진 클라이언트가 보내는 상황)
    room.doc.transact(() => {
      const frag = room.doc.getXmlFragment('default');
      frag.insert(frag.length, [new Y.XmlElement('script')]);
    }, { principal: { id: userId } });

    const r = await gw.flush(pageId);
    expect(r.saved).toBe(false);
    expect(r.reason).toContain('문서 검증 실패');
  });

  it('**사람이 남아 있으면 방을 지우지 않는다** — 지우면 그 뒤 편집이 아무데도 안 간다', async () => {
    const { room } = await attach();
    room.doc.transact(() => {
      const frag = room.doc.getXmlFragment('default');
      frag.insert(frag.length, [new Y.XmlElement('script')]);
    }, { principal: { id: userId } });

    await gw.flush(pageId);
    expect(inner.rooms.get(pageId)).toBe(room);
    expect(room.members.size).toBe(1);
  });
});

describe('바뀌지 않은 문서로 다시 판정하지 않는다 (P8 다섯 번째 검토 4)', () => {
  /** 유휴 기준(이 시험에서는 1ms)을 넘긴다 */
  const idle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

  it('**썼다 지워 정본과 같아지면 유휴 판정은 한 번이다** — 전에는 다음 변경이 올 때까지 매초 질의 둘과 상태 쓰기를 되풀이했다', async () => {
    const before = await currentVersion();
    const { socket, room } = await attach();
    const client = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(room.doc));
    const send = (fn: (f: Y.XmlFragment) => void): void => {
      const sv = Y.encodeStateVector(client);
      client.transact(() => fn(client.getXmlFragment('default')));
      socket.emit('message', Buffer.concat([Buffer.of(0), Buffer.from(Y.encodeStateAsUpdate(client, sv))]));
    };
    const para = (f: Y.XmlFragment, text: string): void => {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(text)]);
      f.insert(f.length, [p]);
    };
    send((f) => para(f, '잠깐'));
    send((f) => f.delete(f.length - 1, 1));

    const remember = vi.spyOn(gw as unknown as { rememberState: (...a: unknown[]) => Promise<void> }, 'rememberState');
    try {
      for (let i = 0; i < 3; i++) {
        await idle();
        await inner.sweep();
      }
      expect(remember).toHaveBeenCalledTimes(1);
    } finally {
      remember.mockRestore();
    }
    expect(await currentVersion()).toBe(before);

    // 다음 변경은 다시 판정되어 저장된다
    send((f) => para(f, '진짜 글'));
    await idle();
    await inner.sweep();
    expect(await currentVersion()).toBe(before + 1);
  });

  it('**검증에 실패한 문서도 다음 변경까지 다시 판정하지 않는다** — 경고가 매초 쌓이지 않고, 상태와 방은 남는다 (FR-708)', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    try {
      const { room } = await attach();
      room.doc.transact(() => {
        const frag = room.doc.getXmlFragment('default');
        frag.insert(frag.length, [new Y.XmlElement('script')]);
      }, { principal: { id: userId } });
      for (let i = 0; i < 3; i++) {
        await idle();
        await inner.sweep();
      }
      expect(eventLines(warn).filter((l) => l.event === 'collab.save_invalid')).toHaveLength(1);
      expect(inner.rooms.get(pageId)).toBe(room);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('자동 저장이 멈추면 화면에 알린다 (P9 FR-1011)', () => {
  const idle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
  /** 서버가 보낸 저장 상태 알림(`COLLAB_MSG.status`)을 받은 차례대로 */
  const statuses = (s: FakeSocket): CollabStatus[] =>
    s.sent.filter((f) => f[0] === COLLAB_MSG.status).map((f) => JSON.parse(f.subarray(1).toString('utf8')) as CollabStatus);
  /** 저장이 던졌을 때의 까닭 (세 번째 코드 리뷰 3) */
  const SAVE_FAILED = SAVE_FAILED_REASON;
  /** 관문 앞에서 막히지 않는 **저장할 수 없는 상태** — P9 전에 남은 실시간 상태가 그렇다. 여기서는 방의 문서에 직접 넣는다 */
  const breakDoc = (d: Y.Doc): void =>
    d.transact(() => {
      const f = d.getXmlFragment('default');
      f.insert(f.length, [new Y.XmlElement('script')]);
    }, { principal: { id: userId } });

  it('**검증에 실패하면 방의 모두에게 까닭을 알리고, 뒤에 들어온 사람에게도 알린다. 고쳐서 저장되면 풀렸다고 알린다**', async () => {
    const a = await attach();
    const b = await attach(otherId, await mkSession(otherId));
    expect(statuses(a.socket)).toEqual([]); // 평소에는 아무것도 보내지 않는다
    breakDoc(a.room.doc);
    await idle();
    await inner.sweep();
    const blocked = statuses(a.socket);
    expect(blocked).toEqual([{ saveBlocked: expect.stringContaining("허용되지 않는 노드 'script'") }]);
    expect(statuses(b.socket)).toEqual(blocked);

    // 새로 들어온 사람은 전체 상태 **다음에** 같은 알림을 받는다
    const c = await attach();
    expect(c.socket.sent.map((f) => f[0])).toEqual([COLLAB_MSG.update, COLLAB_MSG.status]);
    expect(statuses(c.socket)).toEqual(blocked);

    // 같은 까닭이면 다시 알리지 않는다 — 다음 변경이 와서 다시 판정해도
    a.room.doc.transact(() => {
      const f = a.room.doc.getXmlFragment('default');
      f.insert(f.length, [new Y.XmlElement('paragraph')]);
    }, { principal: { id: userId } });
    await idle();
    await inner.sweep();
    expect(statuses(a.socket)).toHaveLength(1);

    // 고친다 — 저장되고, 풀렸다고 알린다
    const before = await currentVersion();
    a.room.doc.transact(() => {
      const f = a.room.doc.getXmlFragment('default');
      f.delete(f.toArray().findIndex((n) => n instanceof Y.XmlElement && n.nodeName === 'script'), 1);
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText('고쳤다')]);
      f.insert(f.length, [p]);
    }, { principal: { id: userId } });
    await idle();
    await inner.sweep();
    expect(await currentVersion()).toBe(before + 1);
    for (const s of [a.socket, b.socket, c.socket]) expect(statuses(s).at(-1)).toEqual({ saveBlocked: null });
  });

  it('**방을 열 때 이미 저장할 수 없는 상태면 들어오는 사람이 곧바로 안다** — 재기동 뒤·모두 나간 뒤 남은 실시간 상태 (두 번째 코드 리뷰 4·자체 점검 1)', async () => {
    const legacy = new Y.Doc();
    const aligned = (text: string): Y.XmlElement => {
      const p = new Y.XmlElement('paragraph');
      p.setAttribute('textAlign', 'center' as never);
      p.insert(0, [new Y.XmlText(text)]);
      return p;
    };
    legacy.getXmlFragment('default').insert(0, [aligned('옛 가운데 정렬'), aligned('하나 더')]);
    await db.execute(
      sql`INSERT INTO page_realtime (page_id, state, version_no, authors) VALUES (${pageId}, ${Buffer.from(Y.encodeStateAsUpdate(legacy))}, ${await currentVersion()}, '{}'::jsonb)`,
    );
    const a = await attach();
    expect(a.socket.sent.map((f) => f[0])).toEqual([COLLAB_MSG.update, COLLAB_MSG.status]);
    // 까닭은 검증의 첫 문장과 나머지 건수다 — 값은 없다
    expect(statuses(a.socket)).toEqual([{ saveBlocked: "doc.content[0](paragraph): 허용되지 않는 속성 'textAlign' 외 1건" }]);
    // 정본에서 만든 방은 알리지 않는다
    await gw.onModuleDestroy();
    await db.execute(sql`DELETE FROM page_realtime WHERE page_id = ${pageId}`);
    gw = build();
    inner = gw as unknown as Internals;
    const b = await attach();
    expect(b.socket.sent.map((f) => f[0])).toEqual([COLLAB_MSG.update]);
  });

  it('**저장이 실패하면 풀렸다고 알리지 않는다** — 검증을 지나도 버전이 남은 뒤에 푼다 (두 번째 코드 리뷰 5·자체 점검 3)', async () => {
    const a = await attach();
    breakDoc(a.room.doc);
    await idle();
    await inner.sweep();
    expect(statuses(a.socket)).toHaveLength(1);
    const pagesSvc = (gw as unknown as { pagesSvc: PagesService }).pagesSvc;
    const fail = vi.spyOn(pagesSvc, 'saveCollabVersion').mockRejectedValueOnce(new Error('DB가 잠깐 흔들렸다'));
    try {
      // 고치면서 글도 더한다 — 정본과 같아지면 저장할 것이 없어 곧바로 풀린다(그것은 맞다)
      a.room.doc.transact(() => {
        const f = a.room.doc.getXmlFragment('default');
        f.delete(f.toArray().findIndex((n) => n instanceof Y.XmlElement && n.nodeName === 'script'), 1);
        const p = new Y.XmlElement('paragraph');
        p.insert(0, [new Y.XmlText('고친 글')]);
        f.insert(f.length, [p]);
      }, { principal: { id: userId } });
      await idle();
      await inner.sweep();
      expect(fail).toHaveBeenCalledTimes(1);
      // 여전히 "멈췄다" — 버전이 남지 않았다. 까닭은 저장 실패로 바뀐다 (세 번째 코드 리뷰 3)
      expect(statuses(a.socket).map((x) => x.saveBlocked)).toEqual([expect.stringContaining("'script'"), SAVE_FAILED]);
      // 다음 판정에서 저장되면 그때 푼다
      a.room.doc.transact(() => a.room.doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]), { principal: { id: userId } });
      await idle();
      await inner.sweep();
      expect(statuses(a.socket).at(-1)).toEqual({ saveBlocked: null });
    } finally {
      fail.mockRestore();
    }
  });

  it('**저장이 던지면 방의 모두에게 알린다** — 전에는 아무 알림이 없어 화면은 저장되는 줄 알았다. 다음 저장이 되면 푼다 (세 번째 코드 리뷰 3)', async () => {
    const a = await attach();
    const b = await attach(otherId, await mkSession(otherId));
    const pagesSvc = (gw as unknown as { pagesSvc: PagesService }).pagesSvc;
    const fail = vi.spyOn(pagesSvc, 'saveCollabVersion').mockRejectedValueOnce(new Error('DB가 잠깐 흔들렸다'));
    const para = (text: string): Y.XmlElement => {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(text)]);
      return p;
    };
    try {
      a.room.doc.transact(() => a.room.doc.getXmlFragment('default').insert(0, [para('저장될 글')]), { principal: { id: userId } });
      await idle();
      await inner.sweep();
      expect(fail).toHaveBeenCalledTimes(1);
      for (const s of [a.socket, b.socket]) expect(statuses(s)).toEqual([{ saveBlocked: SAVE_FAILED }]);
      a.room.doc.transact(() => a.room.doc.getXmlFragment('default').insert(0, [para('하나 더')]), { principal: { id: userId } });
      await idle();
      await inner.sweep();
      for (const s of [a.socket, b.socket]) expect(statuses(s).at(-1)).toEqual({ saveBlocked: null });
      // **정본 읽기가 던져도** 알린다 — DB가 흔들리면 트랜잭션보다 먼저 여기서 던진다 (세 번째 자체 점검 1)
      const pages = (gw as unknown as { db: { query: { pages: { findFirst: (...a: unknown[]) => unknown } } } }).db.query.pages;
      // 첫 번째는 권한 재판정의 페이지 읽기(P23 D.1 — 끊지 않고 넘어간다), 두 번째가 저장의 정본 읽기다
      const readFail = vi.spyOn(pages, 'findFirst').mockRejectedValueOnce(new Error('연결이 끊겼다')).mockRejectedValueOnce(new Error('연결이 끊겼다'));
      try {
        a.room.doc.transact(() => a.room.doc.getXmlFragment('default').insert(0, [para('셋째 글')]), { principal: { id: userId } });
        await idle();
        await inner.sweep();
        expect(readFail).toHaveBeenCalled();
        for (const s of [a.socket, b.socket]) expect(statuses(s).at(-1)).toEqual({ saveBlocked: SAVE_FAILED });
      } finally {
        readFail.mockRestore();
      }
    } finally {
      fail.mockRestore();
    }
  });

  it('**화면이 보낸 상태 알림은 버린다** — 서버만 보내는 종류다. 퍼뜨리지도 끊지도 않는다', async () => {
    const a = await attach();
    const b = await attach(otherId, await mkSession(otherId));
    const before = b.socket.sent.length;
    a.socket.emit('message', Buffer.concat([Buffer.of(COLLAB_MSG.status), Buffer.from(JSON.stringify({ saveBlocked: '가짜' }))]));
    expect(b.socket.sent.length).toBe(before);
    expect(a.socket.closed).toBeNull();
  });
});

/**
 * 멘션을 **만든** 사람 — 그 멘션의 글자를 전부 자기 연결로 들여오고 그 멘션을 생기게 한 사람 (P8_설계서_Mention C.2절, 보류 21).
 *
 * **실제 게이트웨이를 탄다.** 규칙을 옮겨 적은 도우미로 시험하면 규칙이 바뀔 때 시험이 따라오지 않는다
 * (P8 두 번째 검토 8). 사람마다 **화면처럼** 문서 하나를 두고, 방에서 받은 것은 되돌려 보내지 않으며,
 * 자기 트랜잭션 하나씩만 보낸다 (화면의 `collabLink.ts`와 같다).
 */
describe('멘션을 만든 사람 (P8 FR-900~908)', () => {
  const MSG = (u: Uint8Array): Buffer => Buffer.concat([Buffer.of(0), Buffer.from(u)]);
  type RoomLike = Awaited<ReturnType<Internals['room']>>;
  type Peer = { doc: Y.Doc; socket: FakeSocket; uid: string };
  const frag = (d: Y.Doc): Y.XmlFragment => d.getXmlFragment('default');
  const textAt = (f: Y.XmlFragment, i: number): Y.XmlText => (f.get(i) as Y.XmlElement).get(0) as Y.XmlText;
  const newPara = (f: Y.XmlFragment, text: string, kind = 'paragraph'): void => {
    const p = new Y.XmlElement(kind);
    if (kind === 'heading') p.setAttribute('level', 2 as never);
    p.insert(0, [new Y.XmlText(text)]);
    f.insert(f.length, [p]);
  };

  let carolId = '';
  let room: RoomLike;
  beforeEach(async () => {
    carolId = await mkUser('collab-c');
    room = await inner.room(pageId, await currentVersion());
  });

  /** 들어온다. 화면은 접속 직후 **자기 문서 전체**를 보낸다 — 거기에는 남이 쓴 조각이 다 들어 있다 */
  async function enter(uid: string, into: RoomLike = room, g: Internals = inner, ip: string | null = null): Promise<Peer> {
    const socket = fakeSocket();
    g.join(pageId, into, socket, { id: uid, role: 'admin' }, uid, await mkSession(uid), spaceId, ip);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(into.doc), 'remote');
    socket.emit('message', MSG(Y.encodeStateAsUpdate(doc)));
    return { doc, socket, uid };
  }
  /**
   * 방에서 받은 것을 반영하고, **자기 트랜잭션 하나**를 보낸다.
   *
   * 보내는 것은 **그 로컬 트랜잭션의 `update` 이벤트**다 — 화면(`collabLink.ts`의 `onDocUpdate`)과 같다.
   * `encodeStateAsUpdate(doc, sv)`로 보내면 문서에 보류돼 있던 **남의 조각까지** 실려 화면과 다른 것을 시험하게 된다.
   */
  function act(p: Peer, fn: (f: Y.XmlFragment) => void, into: RoomLike = room): void {
    Y.applyUpdate(p.doc, Y.encodeStateAsUpdate(into.doc), 'remote');
    let local: Uint8Array | null = null;
    const onUpdate = (u: Uint8Array, origin: unknown): void => {
      if (origin !== 'remote') local = u;
    };
    p.doc.on('update', onUpdate);
    p.doc.transact(() => fn(frag(p.doc)));
    p.doc.off('update', onUpdate);
    if (local) p.socket.emit('message', MSG(local));
  }
  /** 한 글자씩 친다 — 치는 동안 `@coll`·`@colla`… 같은 중간 이름이 생겼다 사라진다 */
  function typeAt(p: Peer, which: (f: Y.XmlFragment) => Y.XmlText, at: number, s: string): void {
    [...s].forEach((c, i) => act(p, (f) => which(f).insert(at + i, c)));
  }
  const last = (f: Y.XmlFragment): Y.XmlText => textAt(f, f.length - 1);

  async function mentionRows(uid: string): Promise<{ actor_id: string | null }[]> {
    const r = await db.execute<{ actor_id: string | null }>(sql`SELECT actor_id FROM notifications WHERE user_id = ${uid}`);
    return r.rows;
  }
  async function saveAndCarol(): Promise<{ actor_id: string | null }[]> {
    expect((await gw.flush(pageId)).saved).toBe(true);
    return mentionRows(carolId);
  }
  const AWARE = (u: Uint8Array): Buffer => Buffer.concat([Buffer.of(1), Buffer.from(u)]);
  /** 클라이언트 ID의 주인 (P9 D.4) */
  const ownerOf = (client: number): string | undefined => (room as unknown as { ledger: Ledger }).ledger.owners.get(client);
  /** 관문이 남긴 감사로그 (P9 D.6) */
  async function rejections(): Promise<{ actor_id: string; target_id: string; rule: string; reason: string; ip: string | null }[]> {
    const r = await db.execute<{ actor_id: string; target_id: string; rule: string; reason: string; ip: string | null }>(
      sql`SELECT actor_id, target_id, detail->>'rule' AS rule, detail->>'reason' AS reason, ip FROM audit_events WHERE action = 'page.collab.reject' ORDER BY created_at`,
    );
    return r.rows;
  }

  it('**인수 기준 — A가 `@B`를 치고 B가 마지막으로 고쳐도 "A 님이 불렀다"다**', async () => {
    await db.execute(sql`UPDATE users SET email = 'b@example.internal' WHERE id = ${otherId}`);
    const a = await enter(userId);
    act(a, (f) => newPara(f, ''));
    typeAt(a, last, 0, '@collab-b 확인 부탁');
    const b = await enter(otherId);
    act(b, (f) => newPara(f, 'B가 고친 문단'));
    expect(room.lastActor).toBe(otherId);

    expect((await gw.flush(pageId)).saved).toBe(true);
    expect(await mentionRows(otherId)).toEqual([{ actor_id: userId }]);
    // 메일에도 A의 이름이 간다 (FR-905). 기본 이름은 여전히 넘기지 않는다
    await vi.waitFor(() => expect(mail.notify).toHaveBeenCalled());
    const [outcome, fallbackName, , auditActor] = mail.notify.mock.calls[0] as [{ recipients: { calledBy: string | null }[] }, string | null, string, string | undefined];
    expect(fallbackName).toBeNull();
    expect(outcome.recipients).toEqual([expect.objectContaining({ calledBy: 'collab-a' })]);
    // 메일 감사의 "누가"도 A다 — 마지막으로 키를 누른 B가 아니다 (P8 코드 리뷰 3)
    expect(auditActor).toBe(userId);
  });

  describe('정상 — 부른 사람의 이름으로 나간다', () => {
    it('남의 글 뒤에 이어 부른다', async () => {
      const x = await enter(otherId);
      const u = await enter(userId);
      act(x, (f) => newPara(f, '참석: '));
      typeAt(u, last, 4, '@collab-c');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('자기 오타를 지우고 이어 친다 (`@collab-cc` → 지움 → ` 확인`)', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, ''));
      typeAt(u, last, 0, '@collab-cc');
      act(u, (f) => last(f).delete(9, 1));
      typeAt(u, last, 9, ' 확인');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('**정본 글자를 지우고 그 자리에 부른다** — 모든 페이지는 정본에서 시작한다 (P8 두 번째 검토 4)', async () => {
      const u = await enter(userId);
      act(u, (f) => textAt(f, 0).delete(0, 2)); // "처음"을 지운다
      typeAt(u, (f) => textAt(f, 0), 0, '@collab-c');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('**남이 서식을 걸었다가 풀어도** 그대로다 (P8 두 번째 검토 6)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, 'hi @collab-c 확인'));
      act(x, (f) => last(f).format(3, 9, { bold: {} }));
      act(x, (f) => last(f).format(3, 9, { bold: null }));
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('남이 바로 뒤에 조사를 붙인다 (`@collab-c 확인` → `@collab-c님 확인`)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-c 확인'));
      act(x, (f) => last(f).insert(9, '님'));
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('자기 문단을 자기가 제목으로 바꾼다 — 편집기는 글자를 새로 만든다', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, '@collab-c 확인'));
      act(u, (f) => {
        f.delete(f.length - 1, 1);
        newPara(f, '@collab-c 확인', 'heading');
      });
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });
  });

  describe('남이 손대 멘션이 생겼다 — **누구의 이름으로도 나가지 않는다** (P8 코드 리뷰 1 · 보안 검토 1 · 세 번째 코드 리뷰 2)', () => {
    it('남이 글자를 지워 새 이름을 만들면 모름 (`@collab-cx` → `@collab-c`) — 글자는 U가, 변경은 X가 했다', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-cx 확인'));
      act(x, (f) => last(f).delete(9, 1));
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('남이 앞글자를 지워 멘션으로 만들어도 마찬가지다 (`x@collab-c` → `@collab-c`)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, 'hi x@collab-c'));
      act(x, (f) => last(f).delete(3, 1));
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('남이 경계에 공백을 끼워도 (`x@collab-c` → `x @collab-c`)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, 'x@collab-c'));
      act(x, (f) => last(f).insert(1, ' '));
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('남이 이름을 갈라도 (`@collab-clee` → `@collab-c lee`)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-clee'));
      act(x, (f) => last(f).insert(9, ' '));
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('**남의 글을 내 입력이 멘션으로 완성해도 모름** — X가 U의 커서 뒤에 `hello@collab-c`, U가 공백 하나 (세 번째 코드 리뷰 2)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '메모: '));
      act(x, (f) => last(f).insert(4, 'hello@collab-c'));
      act(u, (f) => last(f).insert(9, ' ')); // `hello @collab-c`
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('**남의 멘션을 잘라 붙이면 모름** — 두 변경에 걸쳐도 (세 번째 코드 리뷰 1)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-c 확인'));
      act(x, (f) => f.delete(f.length - 1, 1)); // 잘라내기
      act(x, (f) => newPara(f, '@collab-c 확인')); // 붙여 넣기 — 글자는 X가 새로 들여왔다
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('**잘라낸 뒤 저장이 끼고 그 뒤에 붙여 넣어도 모름** — 저장된 버전에 그 이름이 없다', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-c 확인'));
      act(x, (f) => f.delete(f.length - 1, 1)); // 잘라내기
      act(u, (f) => newPara(f, '다른 글')); // 그 사이 다른 편집이 있어
      expect((await gw.flush(pageId)).saved).toBe(true); // 생각하는 사이 저장이 끼었다
      act(x, (f) => newPara(f, '@collab-c 확인')); // 붙여 넣기
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('둘이 나눠 쳤으면 모름 (A가 `@collab-`, B가 `c`)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-'));
      act(x, (f) => last(f).insert(8, 'c'));
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });

    it('**남의 문단을 제목으로 바꾸면 모름** — 옮긴 사람이 부른 것이 아니고, 원래 사람 이름을 옮겨 붙이지도 않는다 (P8 두 번째 검토 5)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(u, (f) => newPara(f, '@collab-c 확인'));
      act(x, (f) => {
        f.delete(f.length - 1, 1);
        newPara(f, '@collab-c 확인', 'heading');
      });
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });
  });

  describe('조작한 클라이언트 — 관문이 받지 않는다 (P9 FR-1000~1006, 보류 22·23·24)', () => {
    const refusedCode = (p: Peer): number | undefined => p.socket.closed?.code;

    it('**남의 클라이언트 ID로 쓰면 받지 않고 끊는다** — 문서도 동료도 그대로, 감사로그에 누가·어느 규칙 (주인 규칙)', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, '안녕'));
      const x = await enter(otherId, room, inner, '10.0.0.8');
      const forged = new Y.Doc();
      Y.applyUpdate(forged, Y.encodeStateAsUpdate(u.doc));
      forged.clientID = u.doc.clientID;
      const sv = Y.encodeStateVector(forged);
      newPara(frag(forged), '@collab-c 이것 좀');
      const before = u.socket.sent.length;
      x.socket.emit('message', MSG(Y.encodeStateAsUpdate(forged, sv)));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      expect(u.socket.sent.length).toBe(before); // 퍼뜨리지 않았다
      expect(JSON.stringify(docFromYDoc(room.doc))).not.toContain('@collab-c');
      expect(await saveAndCarol()).toEqual([]);
      await vi.waitFor(async () =>
        expect(await rejections()).toEqual([{ actor_id: otherId, target_id: pageId, rule: 'owner', reason: '남의 클라이언트 ID로 쓴 조각', ip: '10.0.0.8' }]),
      );
    });

    it('**관문의 복제본이 서버 문서를 따라간다** — 받은 변경 뒤에는 같고, 받지 않으면 버리고, 다시 만든 것으로 다음 거절도 맞다 (P12 종료 루틴 자체 점검 1)', async () => {
      const scratch = (): Y.Doc | null => (room as unknown as { scratch: Y.Doc | null }).scratch;
      // 상태 벡터는 삭제를 보지 않는다 — 삭제 집합과 정본까지 (P12 종료 루틴 자체 점검 둘째 5)
      const same = (a: Y.Doc, b: Y.Doc): void => {
        expect(Buffer.from(Y.encodeStateVector(a)).toString('hex')).toBe(Buffer.from(Y.encodeStateVector(b)).toString('hex'));
        expect(Y.equalDeleteSets(Y.createDeleteSetFromStructStore(a.store), Y.createDeleteSetFromStructStore(b.store))).toBe(true);
        expect(docFromYDoc(a)).toEqual(docFromYDoc(b));
      };
      const el = (name: string, ...c: (Y.XmlElement | Y.XmlText)[]): Y.XmlElement => {
        const e = new Y.XmlElement(name);
        e.insert(0, c);
        return e;
      };
      // 목록은 끝에서 둘째다 — 뒤에 목록 밖 문단을 하나 더한다
      const listAt = (f: Y.XmlFragment): Y.XmlElement => f.get(f.length - 2) as Y.XmlElement;
      const u = await enter(userId);
      act(u, (f) => f.insert(f.length, [el('bulletList', el('listItem', el('paragraph', new Y.XmlText('U의 항목'))))]));
      expect(refusedCode(u)).toBeUndefined();
      expect(scratch()).not.toBeNull();
      act(u, (f) => newPara(f, '목록 밖 글')); // 흉내 없이 받은 변경도 복제본이 따라 받는다
      same(scratch()!, room.doc);
      // 흉내 전에 거절된 것(구조 — 편집기가 만들지 않는 타입)은 복제본을 버리지 않는다 — 버리면 남의 다음 목록 변경이 다시 만든다 (자체 점검 둘째 3)
      const kept = scratch();
      const z = await enter(otherId);
      act(z, (f) => f.insert(f.length, [new Y.XmlHook('hook') as never]));
      expect(refusedCode(z)).toBe(COLLAB_CLOSE_REFUSED);
      expect(scratch()).toBe(kept);

      const x = await enter(otherId);
      act(x, (f) => (listAt(f).get(0) as Y.XmlElement).insert(0, [el('blockquote', el('paragraph', new Y.XmlText('조작')))]));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      expect(scratch()).toBeNull();

      act(u, (f) => listAt(f).insert(1, [el('listItem', el('paragraph', new Y.XmlText('둘째 항목')), el('bulletList', el('listItem', el('paragraph', new Y.XmlText('중첩')))))]));
      expect(refusedCode(u)).toBeUndefined();
      same(scratch()!, room.doc);
      act(u, (f) => listAt(f).delete(0, 1)); // 지우기만 하는 목록 변경 — 복제본도 지운다
      same(scratch()!, room.doc);
      const y = await enter(otherId);
      act(y, (f) => (listAt(f).get(0) as Y.XmlElement).delete(0, 1)); // 첫 문단만 — 중첩 목록이 첫 자식이 된다
      expect(refusedCode(y)).toBe(COLLAB_CLOSE_REFUSED);
      expect(JSON.stringify(docFromYDoc(room.doc))).toContain('둘째 항목');
    });

    it('**주인 없는 클라이언트를 이어 쓴 사람이 그 주인이 된다** — 정본에서 만든 서버 클라이언트처럼. 다음 사람은 받지 않는다 (D.4)', async () => {
      const x = await enter(otherId);
      const u = await enter(userId);
      const serverClient = room.doc.clientID; // 정본에서 방을 만든 문서의 클라이언트 — 아무도 알리지 않았다
      const continueAs = (text: string): Buffer => {
        const forged = new Y.Doc();
        Y.applyUpdate(forged, Y.encodeStateAsUpdate(room.doc));
        forged.clientID = serverClient;
        const sv = Y.encodeStateVector(forged);
        newPara(frag(forged), text);
        return MSG(Y.encodeStateAsUpdate(forged, sv));
      };
      x.socket.emit('message', continueAs('X가 이어 씀'));
      expect(refusedCode(x)).toBeUndefined();
      expect(ownerOf(serverClient)).toBe(otherId);
      u.socket.emit('message', continueAs('U도 이어 씀'));
      expect(refusedCode(u)).toBe(COLLAB_CLOSE_REFUSED);
      const text = JSON.stringify(docFromYDoc(room.doc));
      expect(text).toContain('X가 이어 씀');
      expect(text).not.toContain('U도 이어 씀');
    });

    it('**끊은 뒤에 온 말은 듣지 않는다** — 답하지 않는 클라이언트가 닫기 핸드셰이크 동안 계속 쓰지 못한다 (P7 F2와 같은 자리)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(x, (f) => f.insert(f.length, [new Y.XmlHook('hook') as never]));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      const before = u.socket.sent.length;
      act(x, (f) => newPara(f, '끊긴 뒤의 글'));
      expect(u.socket.sent.length).toBe(before);
      expect(JSON.stringify(docFromYDoc(room.doc))).not.toContain('끊긴 뒤의 글');
    });

    it('**커서 정보로 알려진 ID를 먼저 차지하려 해도 받지 않는다** — 알리는 순간 주인이 정해지고, 주인의 입력은 그대로 닿는다 (P8 다섯 번째 검토 1, 보류 24)', async () => {
      const daveId = await mkUser('collab-d');
      const x = await enter(otherId);
      const u = await enter(userId);
      // 화면은 열자마자 커서 정보(awareness)로 **자기 클라이언트 ID**를 알린다(`collabLink.ts`) — 커서를 보이려면 알려야 한다
      const told = new Awareness(u.doc);
      const heard = new Awareness(new Y.Doc());
      try {
        told.setLocalStateField('user', { name: 'U' });
        u.socket.emit('message', AWARE(encodeAwarenessUpdate(told, [u.doc.clientID])));
        for (const f of x.socket.sent) if (f[0] === 1) applyAwarenessUpdate(heard, new Uint8Array(f.subarray(1)), 'remote');
        const stolen = u.doc.clientID;
        expect([...heard.getStates().keys()]).toContain(stolen);
        // 그러나 **알리는 순간 U에게 묶였다** — 그 알림이 X에게 가기 전이다
        expect(ownerOf(stolen)).toBe(userId);

        const forged = new Y.Doc();
        Y.applyUpdate(forged, Y.encodeStateAsUpdate(room.doc));
        forged.clientID = stolen;
        const sv = Y.encodeStateVector(forged);
        newPara(frag(forged), '@collab-c 확인');
        x.socket.emit('message', MSG(Y.encodeStateAsUpdate(forged, sv)));
        expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);

        // U는 자기 ID 그대로 쓴다 — 전에는 앞 글자가 서버에서 버려졌다
        act(u, (f) => newPara(f, ''));
        expect(u.doc.clientID).toBe(stolen);
        typeAt(u, last, 0, '@collab-d 확인');
        expect(JSON.stringify(docFromYDoc(room.doc))).toContain('@collab-d 확인');
        expect((await gw.flush(pageId)).saved).toBe(true);
        expect(await mentionRows(carolId)).toEqual([]);
        expect(await mentionRows(daveId)).toEqual([{ actor_id: userId }]);
      } finally {
        told.destroy();
        heard.destroy();
      }
    });

    it('**알리기 전에 남이 먼저 쓴 ID로는 주인도 쓰지 못한다 — 대신 조용히 버려지지 않고 끊겨 드러난다** (D.4)', async () => {
      // 화면은 열자마자 ID를 알리므로 실제 화면에서는 생기지 않는 순서다. 생기면 입력이 조용히 사라지는 대신(Phase 8까지) 끊긴다
      const x = await enter(otherId);
      const u = await enter(userId);
      const stolen = u.doc.clientID;
      const forged = new Y.Doc();
      Y.applyUpdate(forged, Y.encodeStateAsUpdate(room.doc));
      forged.clientID = stolen;
      const sv = Y.encodeStateVector(forged);
      newPara(frag(forged), 'X');
      x.socket.emit('message', MSG(Y.encodeStateAsUpdate(forged, sv)));
      expect(ownerOf(stolen)).toBe(otherId); // X가 새 클라이언트를 만든 것과 서버는 가릴 수 없다

      let local: Uint8Array | null = null;
      const onUpdate = (up: Uint8Array, origin: unknown): void => {
        if (origin !== 'remote') local = up;
      };
      u.doc.on('update', onUpdate);
      u.doc.transact(() => newPara(frag(u.doc), 'U가 먼저 쳐 둔 글'));
      u.doc.off('update', onUpdate);
      if (local) u.socket.emit('message', MSG(local));
      expect(refusedCode(u)).toBe(COLLAB_CLOSE_REFUSED);
      expect(JSON.stringify(docFromYDoc(room.doc))).not.toContain('먼저 쳐 둔 글');
    });

    it('**보류될 위조 조각은 받지 않는다** — 앞선 시계를 숨겨 보내면 끊고, 주인의 입력은 묻어 들어오는 것 없이 그대로 닿는다 (완결 규칙, P8 자체 점검 1)', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      try {
        const u = await enter(userId);
        const sendOwn = (fn: (f: Y.XmlFragment) => void): void => {
          const sv = Y.encodeStateVector(u.doc);
          u.doc.transact(() => fn(frag(u.doc)));
          u.socket.emit('message', MSG(Y.encodeStateAsUpdate(u.doc, sv)));
        };
        act(u, (f) => newPara(f, '안녕'));

        const x = await enter(otherId);
        const forged = new Y.Doc();
        Y.applyUpdate(forged, Y.encodeStateAsUpdate(u.doc));
        forged.clientID = u.doc.clientID;
        last(frag(forged)).insert(2, 'xxxxx');
        const hidden = Y.encodeStateVector(forged);
        last(frag(forged)).insert(7, ' @collab-c 확인');
        x.socket.emit('message', MSG(Y.encodeStateAsUpdate(forged, hidden)));
        expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);

        sendOwn((f) => last(f).insert(2, '하세요요요'));
        const text = JSON.stringify(docFromYDoc(room.doc));
        expect(text).toContain('안녕하세요요요');
        expect(text).not.toContain('@collab-c');
        expect(await saveAndCarol()).toEqual([]);
        // 관문을 지난 변경은 늘 믿을 수 있다 — Phase 8의 경고가 나오지 않는다 (D.8)
        expect(eventLines(warn).map((l) => l.event)).not.toContain('collab.makers_unsure');
        expect(eventLines(warn).filter((l) => l.event === 'collab.gate_refused').map((l) => l.fields.rule)).toContain('complete');
      } finally {
        warn.mockRestore();
      }
    });

    it('**아직 없는 글자를 지우는 삭제는 받지 않는다** — 주인이 칠 글자를 미리 지워 두는 길 (완결 규칙, P8 두 번째 검토 1)', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, ''));
      const rehearsal = new Y.Doc();
      Y.applyUpdate(rehearsal, Y.encodeStateAsUpdate(u.doc));
      rehearsal.clientID = u.doc.clientID;
      last(frag(rehearsal)).insert(0, '@collab-cx 확인');
      let deletion: Uint8Array | null = null;
      rehearsal.on('update', (upd: Uint8Array) => (deletion = upd));
      last(frag(rehearsal)).delete(9, 1);
      expect(Y.parseUpdateMeta(deletion!).from.size).toBe(0);

      const x = await enter(otherId);
      x.socket.emit('message', MSG(deletion!));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      const own = Y.encodeStateVector(u.doc);
      u.doc.transact(() => last(frag(u.doc)).insert(0, '@collab-cx 확인'));
      u.socket.emit('message', MSG(Y.encodeStateAsUpdate(u.doc, own)));
      expect(JSON.stringify(docFromYDoc(room.doc))).toContain('@collab-cx 확인');
      expect(await saveAndCarol()).toEqual([]);
    });

    it('**읽을 수 없는 변경과 사람 표시도 받지 않는다** — 정상 화면은 그런 것을 보내지 않는다', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      x.socket.emit('message', Buffer.from([0, 0xff, 0xff, 0xff]));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      const y2 = await enter(otherId);
      y2.socket.emit('message', Buffer.from([1, 1, 5, 1, 1, 0x7b]));
      expect(refusedCode(y2)).toBe(COLLAB_CLOSE_REFUSED);
      expect(refusedCode(u)).toBeUndefined();
      await vi.waitFor(async () => expect((await rejections()).map((r) => r.rule).sort()).toEqual(['presence', 'structure']));
    });

    it('**사람 표시에서 남의 몫은 퍼뜨리지 않고, 이름은 서버가 정한다** — 남의 커서·이름을 꾸미지 못한다 (D.5, FR-1004)', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      const watcher = await enter(otherId);
      const mine = new Awareness(u.doc);
      // X가 U의 클라이언트 ID로 꾸민 사람 표시 — Awareness는 만들 때의 문서 ID를 쓴다
      const fakeDoc = new Y.Doc();
      fakeDoc.clientID = u.doc.clientID;
      const fake = new Awareness(fakeDoc);
      const seen = new Awareness(new Y.Doc());
      try {
        // U가 자기 몫을 알리면서 이름을 '관리자'라고 적는다 — 서버는 U의 표시 이름으로 바꿔 퍼뜨린다
        mine.setLocalStateField('user', { name: '관리자', color: '#b8433a' });
        u.socket.emit('message', AWARE(encodeAwarenessUpdate(mine, [u.doc.clientID])));
        // X가 U의 몫을 꾸며 보낸다(같은 클라이언트 ID) — 퍼뜨리지 않는다
        fake.setLocalStateField('user', { name: '가짜 U' });
        const sentBefore = watcher.socket.sent.length;
        x.socket.emit('message', AWARE(encodeAwarenessUpdate(fake, [u.doc.clientID])));
        expect(watcher.socket.sent.length).toBe(sentBefore);
        for (const f of watcher.socket.sent) if (f[0] === 1) applyAwarenessUpdate(seen, new Uint8Array(f.subarray(1)), 'remote');
        expect(seen.getStates().get(u.doc.clientID)).toEqual({ user: { name: userId, color: '#b8433a' } });
        expect(refusedCode(x)).toBeUndefined(); // 메아리일 수 있어 끊지는 않는다
      } finally {
        mine.destroy();
        fake.destroy();
        seen.destroy();
      }
    });

    it('**사람 표시로만 묶은 ID는 나가도 풀지 않는다** — 풀면 퇴장을 본 남이 그 ID를 알려 주인이 되고, 같은 Y.Doc으로 다시 붙은 원래 사람이 끊겼다 (세 번째 코드 리뷰 2·자체 점검 1)', async () => {
      const announce = (p: Peer, clientID: number): void => {
        const d = new Y.Doc();
        d.clientID = clientID;
        const a = new Awareness(d);
        try {
          a.setLocalStateField('user', { name: 'x' });
          p.socket.emit('message', AWARE(encodeAwarenessUpdate(a, [clientID])));
        } finally {
          a.destroy();
        }
      };
      // V가 알리기만 하고 나간다 — 여전히 V의 것이다
      const v = await enter(otherId);
      announce(v, 91001);
      v.socket.close();
      expect(ownerOf(91001)).toBe(otherId);
      // 퇴장을 본 X가 그 ID를 알린다 — 묶지도 퍼뜨리지도 않는다
      const watcher = await enter(carolId);
      const x = await enter(userId);
      const sentBefore = watcher.socket.sent.length;
      announce(x, 91001);
      expect(ownerOf(91001)).toBe(otherId);
      expect(watcher.socket.sent.length).toBe(sentBefore);
      // V가 같은 Y.Doc으로 다시 붙어 쓴다 — 받는다. 기록에 V가 조작자로 남지 않는다
      const again = await enter(otherId);
      again.doc.clientID = 91001;
      act(again, (f) => newPara(f, '다시 붙어 쓴 글'));
      expect(refusedCode(again)).toBeUndefined();
      expect(JSON.stringify(docFromYDoc(room.doc))).toContain('다시 붙어 쓴 글');
      expect(await rejections()).toEqual([]);
    });

    it('**사람 표시로만 묶고 쓰지 않은 ID는 사람마다 방에 몇 개까지다** — 붙었다 끊기를 되풀이해 주인 표를 불리지 못한다. 넘친 ID는 첫 편집에서 묶인다 (세 번째 코드 리뷰 2)', async () => {
      const ids: number[] = [];
      for (let i = 0; i < MAX_UNWRITTEN_PRESENCE_BINDS + 2; i++) {
        const p = await enter(otherId);
        const a = new Awareness(p.doc);
        try {
          a.setLocalStateField('user', { name: 'x' });
          p.socket.emit('message', AWARE(encodeAwarenessUpdate(a, [p.doc.clientID])));
        } finally {
          a.destroy();
        }
        ids.push(p.doc.clientID);
        if (i < MAX_UNWRITTEN_PRESENCE_BINDS + 1) p.socket.close();
        else {
          // 넘친 연결 — 알림으로는 묶이지 않았다. 쓰면 관문이 묶는다
          expect(ownerOf(p.doc.clientID)).toBeUndefined();
          act(p, (f) => newPara(f, '넘친 연결의 글'));
          expect(refusedCode(p)).toBeUndefined();
        }
      }
      expect(ids.map((c) => ownerOf(c) === otherId)).toEqual(ids.map((_, i) => i < MAX_UNWRITTEN_PRESENCE_BINDS || i === MAX_UNWRITTEN_PRESENCE_BINDS + 1));
    });

    it('**붙어 되풀이된 덩어리는 받지 않는다** — 게이트웨이가 받은 바이트를 관문에 넘긴다. 받았다면 뒤 덩어리가 서버에 보류됐다 (P9 보안 검토 2)', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, '안녕'));
      const x = await enter(otherId);
      /** X의 화면에서 한 번 친 것 — 보내지 않고 모은다 */
      const piece = (fn: (f: Y.XmlFragment) => void): Uint8Array => {
        Y.applyUpdate(x.doc, Y.encodeStateAsUpdate(room.doc), 'remote');
        let local: Uint8Array | null = null;
        const onUpdate = (upd: Uint8Array, origin: unknown): void => {
          if (origin !== 'remote') local = upd;
        };
        x.doc.on('update', onUpdate);
        x.doc.transact(() => fn(frag(x.doc)));
        x.doc.off('update', onUpdate);
        return local!;
      };
      const u1 = piece((f) => last(f).insert(0, '가'));
      const u2 = piece((f) => last(f).insert(1, '나'));
      // 1판 인코딩 [덩어리 수, 덩어리…, 삭제 집합] — 둘 다 덩어리 하나에 빈 삭제 집합이다. 같은 클라이언트의 덩어리 둘로 이어 붙인다
      for (const one of [u1, u2]) expect([one[0], one[one.length - 1]]).toEqual([1, 0]);
      x.socket.emit('message', MSG(Uint8Array.from([2, ...u1.slice(1, -1), ...u2.slice(1, -1), 0])));
      expect(refusedCode(x)).toBe(COLLAB_CLOSE_REFUSED);
      expect(room.doc.store.pendingStructs).toBeNull();
      expect(JSON.stringify(docFromYDoc(room.doc))).not.toContain('나');
      await vi.waitFor(async () => expect((await rejections()).map((r) => r.reason)).toEqual(['같은 클라이언트가 두 번 나온 변경']));
    });

    it('**한 연결이 사람 표시로 묶는 ID는 몇 개까지다** — 주인 없는 ID를 잔뜩 알려 표를 불리지 못한다. 넘친 것은 퍼뜨리지도 않는다 (P9 코드 리뷰 5·자체 점검 3)', async () => {
      const x = await enter(otherId);
      const watcher = await enter(userId);
      const ids: number[] = [];
      for (let i = 0; i < MAX_PRESENCE_BINDS + 2; i++) {
        const a = new Awareness(new Y.Doc());
        try {
          a.setLocalStateField('user', { name: 'x' });
          x.socket.emit('message', AWARE(encodeAwarenessUpdate(a, [a.clientID])));
          ids.push(a.clientID);
        } finally {
          a.destroy();
        }
      }
      expect(ids.map((c) => ownerOf(c) === otherId)).toEqual(ids.map((_, i) => i < MAX_PRESENCE_BINDS));
      const seen = new Awareness(new Y.Doc());
      try {
        for (const f of watcher.socket.sent) if (f[0] === 1) applyAwarenessUpdate(seen, new Uint8Array(f.subarray(1)), 'remote');
        expect(ids.filter((c) => seen.getStates().has(c))).toEqual(ids.slice(0, MAX_PRESENCE_BINDS));
      } finally {
        seen.destroy();
      }
      expect(refusedCode(x)).toBeUndefined(); // 넘친 알림은 버릴 뿐 끊지 않는다 — 정상 화면은 여기에 닿지 않는다
    });

    it('**옛 문서를 통째로 다시 보내면 모름** — 남의 글자를 보낸 사람 것으로 치지 않는다 (P8 자체 점검 2 · 세 번째 코드 리뷰 3)', async () => {
      const old = new Y.Doc();
      Y.applyUpdate(old, Y.encodeStateAsUpdate(yDocFromDoc(doc('처음'))));
      const aOld = new Y.Doc();
      Y.applyUpdate(aOld, Y.encodeStateAsUpdate(old));
      newPara(frag(aOld), '@collab-c 확인');
      const bOld = new Y.Doc();
      Y.applyUpdate(bOld, Y.encodeStateAsUpdate(aOld));
      newPara(frag(bOld), 'B의 문단');

      const x = await enter(otherId);
      x.socket.emit('message', MSG(Y.encodeStateAsUpdate(bOld)));
      expect(JSON.stringify(docFromYDoc(room.doc))).toContain('@collab-c');
      expect(await saveAndCarol()).toEqual([{ actor_id: null }]);
    });
  });

  it('**적용한 뒤 다른 관찰자가 던져도 퍼뜨린다** — 받은 쪽은 적용됐는지를 예외로 판단하지 않는다 (네 번째 코드 리뷰 5)', async () => {
    const u = await enter(userId);
    const x = await enter(otherId);
    let once = true;
    room.doc.on('afterTransaction', () => {
      if (!once) return;
      once = false;
      throw new Error('다른 관찰자의 실수');
    });
    const before = x.socket.sent.length;
    act(u, (f) => newPara(f, '안녕'));
    expect(x.socket.sent.length).toBeGreaterThan(before);
  });

  it('**편집기가 만들지 않는 노드는 받지 않는다** — 보낸 연결만 끊기고 방은 그대로 흐른다: 중계도 저장도 (P9 D.2, 보류 23 · P8 세 번째 검토 2)', async () => {
    const u = await enter(userId);
    const x = await enter(otherId);
    const peer = await enter(otherId);
    // X가 조작한 클라이언트로 문서에 `Y.XmlHook` 하나를 넣으려 한다 — 전에는 동료의 편집기가 그리다 던졌다
    const before = peer.socket.sent.length;
    act(x, (f) => f.insert(f.length, [new Y.XmlHook('hook') as never]));
    expect(x.socket.closed?.code).toBe(COLLAB_CLOSE_REFUSED);
    expect(peer.socket.sent.length).toBe(before);
    expect(room.doc.getXmlFragment('default').toArray().some((n) => n instanceof Y.XmlHook)).toBe(false);
    // U가 평범하게 친다 — 동료에게 전달되고 저장된다
    act(u, (f) => newPara(f, '@collab-c 확인'));
    expect(peer.socket.sent.length).toBeGreaterThan(before);
    expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
  });

  describe('**정상 사용에서 이름이 비지 않는다** (네 번째 검토 1·2·5·6)', () => {
    it('**남이 지운 이름을 내가 한 글자씩 쳐서 부르면 나다** — 옮김은 통째로 생길 때만이다', async () => {
      const x = await enter(otherId);
      const u = await enter(userId);
      act(x, (f) => newPara(f, '@collab-c 완료'));
      act(x, (f) => f.delete(f.length - 1, 1)); // X가 지웠다 — collab-c를 기억한다
      act(u, (f) => newPara(f, '다른 글'));
      expect((await gw.flush(pageId)).saved).toBe(true); // collab-c 없이 저장됐다
      act(u, (f) => newPara(f, ''));
      typeAt(u, last, 0, '@collab-c 다시 확인');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('**같은 Y.Doc으로 다시 붙은 뒤에 친 멘션도 그 사람이다** — 같은 사람이 만든 클라이언트를 이어받는다', async () => {
      const u = await enter(userId);
      act(u, (f) => newPara(f, '처음 친 글'));
      // 화면이 연결만 다시 연다 (표시 이름이 바뀌면 그렇다) — 문서는 그대로다
      const again = fakeSocket();
      inner.join(pageId, room, again, { id: userId, role: 'admin' }, userId, await mkSession(userId), spaceId);
      again.emit('message', MSG(Y.encodeStateAsUpdate(u.doc)));
      u.socket = again;
      act(u, (f) => newPara(f, ''));
      typeAt(u, last, 0, '@collab-c 확인');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('**첫 변경에 남의 보류 조각이 묻어도** 그 뒤 내 멘션은 나다 — 자기 클라이언트는 믿을 수 없는 변경에서도 알아본다', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      // X가 U의 첫 문단 모양을 흉내 내고(같은 ID가 된다) 그 안에 **제 글자만** 보내 둔다 → 부모가 없어 보류된다
      const mimic = new Y.Doc();
      Y.applyUpdate(mimic, Y.encodeStateAsUpdate(room.doc));
      mimic.clientID = u.doc.clientID;
      newPara(frag(mimic), '');
      const z = new Y.Doc();
      Y.applyUpdate(z, Y.encodeStateAsUpdate(mimic));
      const svZ = Y.encodeStateVector(z);
      last(frag(z)).insert(0, 'X의 글');
      x.socket.emit('message', MSG(Y.encodeStateAsUpdate(z, svZ)));
      // U의 첫 변경이 그 부모를 만든다 — 보류분이 함께 들어와 믿을 수 없는 변경이 된다
      act(u, (f) => newPara(f, ''));
      typeAt(u, last, 0, '@collab-c 확인');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });

    it('**첫 조각이 이미 지워진 문단으로 들어가도** 그 뒤 내 멘션은 나다', async () => {
      const u = await enter(userId);
      const x = await enter(otherId);
      act(x, (f) => f.delete(0, 1)); // X가 "처음" 문단을 지웠다
      // U는 그것을 받기 전에 그 문단에 한 글자를 쳤다 — 서버에서는 지워진 채로 들어온다
      const sv = Y.encodeStateVector(u.doc);
      u.doc.transact(() => textAt(frag(u.doc), 0).insert(0, '가'));
      u.socket.emit('message', MSG(Y.encodeStateAsUpdate(u.doc, sv)));
      act(u, (f) => newPara(f, ''));
      typeAt(u, last, 0, '@collab-c 확인');
      expect(await saveAndCarol()).toEqual([{ actor_id: userId }]);
    });
  });

  describe('**동시 편집은 위조가 아니다** — Yjs가 스스로 지우는 것 (세 번째 코드 리뷰 4)', () => {
    const forgeryWarnings = (spy: { mock: { calls: unknown[][] } }): string[] =>
      eventLines(spy)
        .filter((l) => l.event === 'collab.makers_unsure')
        .map((l) => l.msg);

    it('X가 치는 동안 U가 그 문단을 지운다 — X의 새 글자가 딸려 지워진다', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      try {
        const u = await enter(userId);
        const x = await enter(otherId);
        act(u, (f) => newPara(f, '가나'));
        act(x, (f) => last(f).insert(2, ' @collab-c'));
        // U는 X의 글자를 받기 전에 문단을 지웠다
        const sv = Y.encodeStateVector(u.doc);
        u.doc.transact(() => frag(u.doc).delete(frag(u.doc).length - 1, 1));
        u.socket.emit('message', MSG(Y.encodeStateAsUpdate(u.doc, sv)));
        expect(JSON.stringify(docFromYDoc(room.doc))).not.toContain('가나');
        expect(forgeryWarnings(warn)).toEqual([]);
      } finally {
        warn.mockRestore();
      }
    });

    it('둘이 같은 속성을 동시에 바꾼다 — 진 쪽 값이 들어오자마자 지워진다', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      try {
        const u = await enter(userId);
        const x = await enter(otherId);
        act(u, (f) => newPara(f, '제목', 'heading'));
        Y.applyUpdate(x.doc, Y.encodeStateAsUpdate(room.doc), 'remote');
        const svU = Y.encodeStateVector(u.doc);
        const svX = Y.encodeStateVector(x.doc);
        (frag(u.doc).get(frag(u.doc).length - 1) as Y.XmlElement).setAttribute('level', 3 as never);
        (frag(x.doc).get(frag(x.doc).length - 1) as Y.XmlElement).setAttribute('level', 1 as never);
        x.socket.emit('message', MSG(Y.encodeStateAsUpdate(x.doc, svX)));
        u.socket.emit('message', MSG(Y.encodeStateAsUpdate(u.doc, svU)));
        expect(forgeryWarnings(warn)).toEqual([]);
      } finally {
        warn.mockRestore();
      }
    });
  });

  // 문단 5만 개를 만들고 지운다 — 커버리지를 켜면 혼자 돌아도 3.6초(2코어)라 기본 5초에 붙어, 공유 서버의 부하가 겹치면 넘었다
  it('**만든 사람 표는 실시간 상태와 함께 남고, 재기동한 게이트웨이가 잇는다** (FR-903)', { timeout: 20_000 }, async () => {
    const u = await enter(userId);
    // 멘션과 함께 **저장할 수 없는 문서**를 만든다 — 버전은 안 생기고 상태만 남는 경로다. 관문이 받는 모양이어야 해서
    // (P9부터 편집기가 만들지 않는 요소와 깊이 한도를 넘는 중첩은 문 앞에서 끊긴다) 관문이 세지 않는 **노드 수 한도**를
    // 넘긴다 — 빈 문단을 한도만큼 더한다 (P9 D.8)
    act(u, (f) => {
      newPara(f, '@collab-c 확인');
      f.insert(f.length, Array.from({ length: MAX_DOCUMENT_NODES }, () => new Y.XmlElement('paragraph')));
    });
    expect((await gw.flush(pageId)).saved).toBe(false);
    const saved = await db.execute<{ authors: { makers: [number, number, string, string | null][] } }>(
      sql`SELECT authors FROM page_realtime WHERE page_id = ${pageId}`,
    );
    expect(saved.rows[0].authors.makers).toContainEqual([u.doc.clientID, expect.any(Number), 'collab-c', userId]);

    // 서버가 다시 떴다 — 메모리의 방은 없다
    const gw2 = build();
    try {
      const inner2 = gw2 as unknown as Internals;
      const room2 = await inner2.room(pageId, await currentVersion());
      expect(room2).not.toBe(room);
      const x = await enter(otherId, room2, inner2);
      // X가 더한 문단을 지운다. **지우기만 했다** — 새 멘션은 없다
      act(x, (f) => f.delete(f.length - MAX_DOCUMENT_NODES, MAX_DOCUMENT_NODES), room2);

      expect((await gw2.flush(pageId)).saved).toBe(true);
      // 표가 없었으면 방을 다시 만들 때 그 자리는 "모름"이 됐다
      expect(await mentionRows(carolId)).toEqual([{ actor_id: userId }]);
    } finally {
      await gw2.onModuleDestroy().catch(() => undefined);
    }
  });
});
