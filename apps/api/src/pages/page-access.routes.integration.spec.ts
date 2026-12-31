import { HttpException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RevocationBus } from '../common/revocation.bus';
import { DOCUMENT_SCHEMA_VERSION, v1PageQuery, type AppEnv, type DocNode } from '@workfluence/shared';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module';
import { AttachmentsController } from '../attachments/attachments.module';
import { AttachmentsService } from '../attachments/attachments.service';
import { AttachmentUseCases } from '../attachments/attachments.usecases';
import { LocalDiskStorage } from '../attachments/storage/local.storage';
import { PassThroughScanner } from '../attachments/storage/storage.provider';
import { AuditService } from '../audit/audit.service';
import type { SessionUser } from '../auth/auth.guard';
import { CommentsController } from '../comments/comments.module';
import { CommentsService } from '../comments/comments.service';
import { CommentUseCases } from '../comments/comments.usecases';
import { pages } from '../db/schema';
import { LabelsController } from '../labels/labels.module';
import { LabelsService } from '../labels/labels.service';
import { LabelUseCases } from '../labels/labels.usecases';
import { SettingsService } from '../settings/settings.service';
import { SpacesService } from '../spaces/spaces.service';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';
import { testNotifications } from '../test/notifications';
import { NO_IMAGES } from '../test/images';
import { person, restrict, userLookup } from '../test/people';
import { TrashController } from '../trash/trash.module';
import { TrashService } from '../trash/trash.service';
import { TrashUseCases } from '../trash/trash.usecases';
import { V1AttachmentsController, V1CommentsController, V1LabelsController } from '../v1/v1-content.controller';
import { V1TrashController } from '../v1/v1-misc.controller';
import { V1PagesController } from '../v1/v1-pages.controller';
import { EDIT_RESTRICTED, PageAccessService } from './page-access.service';
import { PageRestrictionController } from './page-restriction.controller';
import { PageRestrictionService } from './page-restriction.service';
import { PageRestrictionUseCases } from './page-restriction.usecases';
import { PagesController } from './pages.module';
import { PagesService } from './pages.service';
import { PageUseCases } from './pages.usecases';

/**
 * **볼 수 없는 페이지와 없는 페이지의 응답이 모든 경로에서 같다** (P23_설계서_Restrict FR-2602 · 보류 34). B등급 — 실제 PostgreSQL.
 * ① 실제 컨트롤러의 경로 목록과 아래 표를 견준다 — 페이지 id를 받는 새 경로가 표에 없으면 실패한다.
 * ② 표의 경로마다 **그 경로의 실제 처리기**를 불러 볼 수 없는 페이지·지운 페이지·없던 페이지의 상태와 문구가 같은지 본다 — 첨부·댓글의 id로
 *    부르는 길은 없던 첨부·댓글과 견준다. **같은 Crew인데 보기 제한에 걸린 사람**도 공간 밖의 사람과 같은 답을 받는다.
 * ③ 편집 제한에 걸린 사람은 쓰는 경로마다 403과 까닭을, 읽기와 댓글은 그대로 받는다 (FR-2606).
 *
 * 경로에 드러나지 않고 본문으로 페이지 id를 받는 것(만들기의 부모)은 목록으로 찾지 못한다 — 표에 손으로 적었다. 실시간 편집의 접속은 컨트롤러가
 * 아니라 `collab.gateway.integration.spec.ts`가 본다.
 */

const KINDS: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.PUT]: 'PUT', [RequestMethod.DELETE]: 'DELETE' };
const PAGE = '페이지를 찾을 수 없다';
const PARENT = '부모 페이지를 찾을 수 없다';
const TRASH = '휴지통에서 찾을 수 없다';
const CHILD = { attachment: '첨부를 찾을 수 없다', comment: '댓글을 찾을 수 없다' };

/** `AppModule`은 불러올 때 화면 산출물이 있는지 본다 — 여기서는 경로 목록만 읽는다. import보다 먼저 돈다 */
vi.hoisted(() => {
  process.env.WF_SERVE_WEB = 'false';
});

type Route = { key: string; cls: string; handler: string };
type Ctor = { name: string; prototype: object };

/** 앱이 실제로 받는 경로 — `AppModule`에서 가져오는 모듈을 따라간다 */
function actualRoutes(): Route[] {
  const seen = new Set<unknown>();
  const controllers = new Set<Ctor>();
  const walk = (m: unknown): void => {
    const dynamic = m as { module?: unknown; imports?: unknown[]; controllers?: Ctor[]; forwardRef?: () => unknown };
    if (typeof dynamic?.forwardRef === 'function') return walk(dynamic.forwardRef());
    const cls = dynamic?.module ?? m;
    for (const c of dynamic?.controllers ?? []) controllers.add(c);
    for (const i of dynamic?.imports ?? []) walk(i);
    if (typeof cls !== 'function' || seen.has(cls)) return;
    seen.add(cls);
    for (const c of (Reflect.getMetadata('controllers', cls) as Ctor[] | undefined) ?? []) controllers.add(c);
    for (const i of (Reflect.getMetadata('imports', cls) as unknown[] | undefined) ?? []) walk(i);
  };
  walk(AppModule);
  const out: Route[] = [];
  for (const C of controllers) {
    const base = [Reflect.getMetadata(PATH_METADATA, C) as string | string[]].flat()[0];
    for (const handler of Object.getOwnPropertyNames(C.prototype)) {
      const h = (C.prototype as Record<string, unknown>)[handler];
      const method = typeof h === 'function' ? (Reflect.getMetadata(METHOD_METADATA, h) as number | undefined) : undefined;
      if (method === undefined) continue;
      const sub = [Reflect.getMetadata(PATH_METADATA, h as object) as string | string[]].flat()[0] ?? '/';
      out.push({ key: `${KINDS[method]} /${[base, sub].flatMap((p) => p.split('/')).filter(Boolean).join('/')}`, cls: C.name, handler });
    }
  }
  return out;
}

/** 이름표(`:…`)를 받지만 페이지의 것이 아닌 경로. **여기에도 표에도 없으면 실패한다** — 새 경로를 더한 사람이 어느 쪽인지 정한다 */
const NOT_PAGE = /^\/api(\/v1)?\/(audit|auth|categories|chat|llm|notifications|settings|spaces|templates|tokens|users|trash\/spaces)\/|^\/api(\/v1)?\/labels\/:name\/pages$/;
const takesPage = (path: string): boolean => /\/pages\/:|:pageId/.test(path) || (path.includes('/:') && !NOT_PAGE.test(path));

/** 처리기를 부를 때 쓰는 것 — 페이지는 볼 수 없거나 지웠거나 없는 것이고, `space`·`own`은 부르는 사람의 것이다 */
type Ids = { page: string; attachment: string; comment: string; label: string; space: string; own: string };
type Row = {
  route: string;
  /** 같은 경로에서 페이지 id를 받는 다른 자리 */
  as?: string;
  args: (x: Ids, me: SessionUser, res: unknown) => unknown[];
  message?: string;
  /** 첨부·댓글의 id로 부른다 — 그것이 달린 페이지를 본다. **없는 첨부·댓글과 같은 말이다** — 페이지의 말로 답하면 그 id가 살아 있다는 뜻이 된다 */
  child?: 'attachment' | 'comment';
};

const doc: DocNode = { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '글' }] }] };
const req = { ip: '10.0.0.41' };
const md = v1PageQuery.parse({});
const file = () => ({ originalname: '메모.txt', mimetype: 'text/plain', size: 4, buffer: Buffer.from('memo') });

const ROWS: Row[] = [
  { route: 'GET /api/pages/:id', args: (x, me) => [x.page, me] },
  { route: 'POST /api/pages', as: '부모', message: PARENT, args: (x, me) => [{ spaceId: x.space, parentId: x.page, title: '새 글', content: doc }, me, req] },
  { route: 'PATCH /api/pages/:id', args: (x, me) => [x.page, { title: '제목', content: doc, baseVersionNo: 1, editorSchema: DOCUMENT_SCHEMA_VERSION }, me, req] },
  { route: 'PATCH /api/pages/:id/move', args: (x, me) => [x.page, { parentId: null, position: 0 }, me, req] },
  { route: 'PATCH /api/pages/:id/move', as: '부모', message: PARENT, args: (x, me) => [x.own, { parentId: x.page, position: 0 }, me, req] },
  { route: 'DELETE /api/pages/:id', args: (x, me) => [x.page, me, req] },
  { route: 'GET /api/pages/:id/versions', args: (x, me) => [x.page, me] },
  { route: 'GET /api/pages/:id/versions/:no', args: (x, me) => [x.page, 1, me] },
  { route: 'POST /api/pages/:id/collab/title', args: (x, me) => [x.page, { title: '제목' }, me] },
  { route: 'POST /api/pages/:id/collab/flush', args: (x, me) => [x.page, {}, me] },
  { route: 'GET /api/pages/:id/versions/:a/diff/:b', args: (x, me) => [x.page, 1, 1, me] },
  { route: 'GET /api/pages/:id/export', args: (x, me, res) => [x.page, undefined, me, req, res] },
  { route: 'POST /api/pages/:id/versions/:no/restore', args: (x, me) => [x.page, 1, me, req] },
  { route: 'GET /api/pages/:id/restriction', args: (x, me) => [x.page, me] },
  { route: 'PUT /api/pages/:id/restriction', args: (x, me) => [x.page, { level: 'edit', people: [] }, me, req] },
  { route: 'GET /api/pages/:pageId/attachments', args: (x, me) => [x.page, me] },
  { route: 'POST /api/pages/:pageId/attachments', args: (x, me) => [x.page, file(), me, req] },
  { route: 'GET /api/attachments/:id', child: 'attachment', args: (x, me, res) => [x.attachment, me, req, res] },
  { route: 'GET /api/attachments/:id/image', child: 'attachment', args: (x, me, res) => [x.attachment, me, res] },
  { route: 'DELETE /api/attachments/:id', child: 'attachment', args: (x, me) => [x.attachment, me, req] },
  { route: 'GET /api/pages/:pageId/comments', args: (x, me) => [x.page, me] },
  { route: 'POST /api/pages/:pageId/comments', args: (x, me) => [x.page, { body: doc, parentId: null }, me, req] },
  { route: 'PATCH /api/comments/:id', child: 'comment', args: (x, me) => [x.comment, { body: doc }, me, req] },
  { route: 'DELETE /api/comments/:id', child: 'comment', args: (x, me) => [x.comment, me, req] },
  { route: 'GET /api/pages/:pageId/labels', args: (x, me) => [x.page, me] },
  { route: 'POST /api/pages/:pageId/labels', args: (x, me) => [x.page, { name: '라벨' }, me, req] },
  { route: 'DELETE /api/pages/:pageId/labels/:labelId', args: (x, me) => [x.page, x.label, me, req] },
  { route: 'POST /api/trash/pages/:id/restore', message: TRASH, args: (x, me) => [x.page, me, req] },

  { route: 'GET /api/v1/pages/:id', args: (x, me) => [x.page, md, me] },
  { route: 'POST /api/v1/pages', as: '부모', message: PARENT, args: (x, me) => [{ space: x.space, parentId: x.page, title: '새 글', doc }, md, me, req] },
  { route: 'PATCH /api/v1/pages/:id', args: (x, me) => [x.page, { title: '제목', baseVersionNo: 1 }, md, me, req] },
  { route: 'PATCH /api/v1/pages/:id/move', args: (x, me) => [x.page, { parentId: null, position: 0 }, me, req] },
  { route: 'PATCH /api/v1/pages/:id/move', as: '부모', message: PARENT, args: (x, me) => [x.own, { parentId: x.page, position: 0 }, me, req] },
  { route: 'DELETE /api/v1/pages/:id', args: (x, me) => [x.page, me, req] },
  { route: 'GET /api/v1/pages/:id/versions', args: (x, me) => [x.page, me] },
  { route: 'GET /api/v1/pages/:id/versions/:no', args: (x, me) => [x.page, 1, md, me] },
  { route: 'POST /api/v1/pages/:id/versions/:no/restore', args: (x, me) => [x.page, 1, md, me, req] },
  { route: 'GET /api/v1/pages/:id/versions/:a/diff/:b', args: (x, me) => [x.page, 1, 1, me] },
  { route: 'GET /api/v1/pages/:id/export', args: (x, me, res) => [x.page, {}, me, req, res] },
  { route: 'GET /api/v1/pages/:pageId/comments', args: (x, me) => [x.page, md, me] },
  { route: 'POST /api/v1/pages/:pageId/comments', args: (x, me) => [x.page, { doc, parentId: null }, md, me, req] },
  { route: 'PATCH /api/v1/comments/:id', child: 'comment', args: (x, me) => [x.comment, { doc }, md, me, req] },
  { route: 'DELETE /api/v1/comments/:id', child: 'comment', args: (x, me) => [x.comment, me, req] },
  { route: 'GET /api/v1/pages/:pageId/labels', args: (x, me) => [x.page, me] },
  { route: 'POST /api/v1/pages/:pageId/labels', args: (x, me) => [x.page, { name: '라벨' }, me, req] },
  { route: 'DELETE /api/v1/pages/:pageId/labels/:ref', args: (x, me) => [x.page, x.label, me, req] },
  { route: 'GET /api/v1/pages/:pageId/attachments', args: (x, me) => [x.page, me] },
  { route: 'POST /api/v1/pages/:pageId/attachments', args: (x, me) => [x.page, file(), undefined, me, req] },
  { route: 'GET /api/v1/attachments/:id', child: 'attachment', args: (x, me, res) => [x.attachment, {}, me, req, res] },
  { route: 'DELETE /api/v1/attachments/:id', child: 'attachment', args: (x, me) => [x.attachment, me, req] },
  { route: 'POST /api/v1/trash/pages/:id/restore', message: TRASH, args: (x, me) => [x.page, me, req] },
];

const routes = actualRoutes();

describe('경로 표 ↔ 실제 컨트롤러', () => {
  const listed = new Set(ROWS.map((r) => r.route));

  it('**페이지 id를 받는 경로가 모두 표에 있다**', () => {
    expect(routes.length).toBeGreaterThan(100); // 모듈을 따라가지 못해 빈 목록으로 통과하지 않게
    expect(routes.filter((r) => takesPage(r.key.split(' ')[1]) && !listed.has(r.key)).map((r) => r.key)).toEqual([]);
  });

  it('표의 경로가 모두 실제로 있다', () => {
    const real = new Set(routes.map((r) => r.key));
    expect([...listed].filter((k) => !real.has(k))).toEqual([]);
  });
});

let db: TestDb;
let storageRoot: string;
let spaces: SpacesService;
let pagesSvc: PagesService;
let attSvc: AttachmentsService;
let commentsSvc: CommentsService;
let labelsSvc: LabelsService;
let instances: Record<string, object>;

beforeAll(async () => {
  ({ db } = await openTestDb());
  storageRoot = await mkdtemp(join(tmpdir(), 'wf-page-routes-'));
  const env = { WF_STORAGE_PATH: storageRoot, WF_UPLOAD_MAX_MB: 20 } as unknown as AppEnv;
  const audit = new AuditService(db);
  spaces = new SpacesService(db);
  const access = new PageAccessService(db, spaces);
  const notif = testNotifications(db);
  const mail = { notify: async () => undefined } as never;
  const collab = { setTitle: async () => true, flush: async () => ({ saved: false, reason: '방이 없다' }) } as never;
  pagesSvc = new PagesService(db, spaces, access, notif);
  attSvc = new AttachmentsService(db, new LocalDiskStorage(env), new PassThroughScanner(), env, access, new SettingsService(db, env));
  commentsSvc = new CommentsService(db, access, notif);
  labelsSvc = new LabelsService(db, access);
  const trashSvc = new TrashService(db, access);
  const bus = new RevocationBus();
  const uc = new PageUseCases(pagesSvc, audit, collab, mail, access, db, NO_IMAGES, bus);
  const restrictionSvc = new PageRestrictionService(db, access);
  const commentUc = new CommentUseCases(commentsSvc, audit, mail, db);
  const labelUc = new LabelUseCases(labelsSvc, audit, db);
  const attUc = new AttachmentUseCases(attSvc, audit, db);
  const trashUc = new TrashUseCases(trashSvc, audit, db);
  const users = userLookup(db);
  instances = Object.fromEntries(
    [
      new PagesController(pagesSvc, uc),
      new PageRestrictionController(restrictionSvc, new PageRestrictionUseCases(restrictionSvc, access, audit, bus, db)),
      new AttachmentsController(attSvc, attUc),
      new CommentsController(commentsSvc, commentUc),
      new LabelsController(labelsSvc, labelUc),
      new TrashController(trashSvc, trashUc),
      new V1PagesController(pagesSvc, uc, spaces, access, { hasLiveEditors: () => false }, users),
      new V1CommentsController(commentsSvc, commentUc, users),
      new V1LabelsController(labelsSvc, labelUc, pagesSvc, users),
      new V1AttachmentsController(attSvc, attUc),
      new V1TrashController(trashSvc, trashUc),
    ].map((c) => [c.constructor.name, c]),
  );
});
afterAll(async () => {
  await closeTestDb();
  await rm(storageRoot, { recursive: true, force: true });
});

/** 받는 쪽 — 받은 것은 버린다 */
function fakeRes(): PassThrough {
  const res = Object.assign(new PassThrough(), { setHeader: () => res, status: () => res, send: () => res }) as PassThrough;
  return res.resume();
}

/** 부른 결과 — 거절이면 상태와 응답 본문 */
async function call(row: Row, x: Ids, me: SessionUser): Promise<'ok' | { status: number; body: unknown }> {
  const r = routes.find((k) => k.key === row.route)!;
  try {
    await (instances[r.cls] as Record<string, (...a: unknown[]) => unknown>)[r.handler](...row.args(x, me, fakeRes()));
    return 'ok';
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() };
    throw e;
  }
}

describe('볼 수 없는 페이지 = 없는 페이지 (FR-2602)', () => {
  let owner: SessionUser;
  let outsider: SessionUser;
  let mate: SessionUser;
  let theirs: Ids;
  let mine: Pick<Ids, 'space' | 'own'>;

  const team = async (me: SessionUser, name: string) => (await spaces.create({ name, kind: 'team', categoryId: null, description: '' }, me)).id;
  const mk = (spaceId: string, title: string, me: SessionUser) => db.transaction(async (tx) => (await pagesSvc.create({ spaceId, parentId: null, title, content: doc }, me, tx)).id);
  const trash = (id: string, on = true) => db.update(pages).set({ deletedAt: on ? new Date() : null }).where(eq(pages.id, id));

  beforeEach(async () => {
    await resetTables(db);
    owner = await person(db, 'owner');
    outsider = await person(db, 'outsider');
    mate = await person(db, 'mate');
    const space = await team(owner, '남의 팀');
    await spaces.addMember(space, { username: 'mate', role: 'editor' }, owner);
    const page = await mk(space, '볼 수 없는 글', owner);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    theirs = {
      page,
      space,
      own: await mk(space, '옮길 글', owner),
      attachment: (await attSvc.upload(page, { originalname: 'a.png', mimetype: 'image/png', size: png.length, buffer: png }, owner)).id,
      comment: (await commentsSvc.create(page, { body: doc, parentId: null }, owner)).id,
      label: (await labelsSvc.attach(page, '장애', owner)).id,
    };
    const own = await team(outsider, '내 팀');
    mine = { space: own, own: await mk(own, '내 글', outsider) };
  });

  it.each(ROWS.map((r) => [r.as ? `${r.route} (${r.as})` : r.route, r] as const))('%s', async (_name, row) => {
    const message = row.message ?? (row.child ? CHILD[row.child] : PAGE);
    const inTrash = message === TRASH;
    // 되살리기는 휴지통에 **있는** 페이지를, 나머지는 살아 있는 페이지를 받는다
    if (inTrash) await trash(theirs.page);
    const hidden = await call(row, { ...theirs, ...mine }, outsider);
    expect(hidden).toEqual({ status: 404, body: { statusCode: 404, error: 'Not Found', message } });

    // 같은 Crew여도 보기 제한에 걸리면 같은 답이다 — 공간을 읽는다고 "있다"는 것을 알려 주지 않는다
    await restrict(db, theirs.page, 'view', owner, { edit: [owner] });
    expect(await call(row, theirs, mate)).toEqual(hidden);
    await restrict(db, theirs.page, 'none', owner);

    // 지운 것(되살리기면 지우지 않은 것) — 볼 수 있던 주인에게도 같은 말이다
    await trash(theirs.page, !inTrash);
    expect(await call(row, theirs, owner)).toEqual(hidden);
    // 없던 것 — 첨부·댓글의 id로 부르는 길이면 없던 첨부·댓글이다
    expect(await call(row, { ...theirs, ...mine, [row.child ?? 'page']: randomUUID() }, outsider)).toEqual(hidden);

    // 표가 다른 까닭으로 404를 받은 것이 아니다 — 볼 수 있는 사람에게는 된다
    await trash(theirs.page, inTrash);
    expect(await call(row, theirs, owner)).toBe('ok');
  });

  /** 편집 제한이 막지 않는 쓰기 — 댓글(쟁점 5)과, 그 페이지 **아래에** 두는 것(A.1-7) */
  const passesEdit = (r: Row): boolean => r.route.startsWith('GET') || r.route.includes('comments') || r.as === '부모';

  it.each(ROWS.map((r) => [`${r.as ? `${r.route} (${r.as})` : r.route} — ${passesEdit(r) ? '된다' : '403과 까닭'}`, r] as const))('**편집 제한에 걸린 사람** (FR-2606) %s', async (_name, row) => {
    const mine = { ...theirs, comment: (await commentsSvc.create(theirs.page, { body: doc, parentId: null }, mate)).id };
    await restrict(db, theirs.page, 'edit', owner, { edit: [owner] });
    if (row.message === TRASH) await trash(theirs.page);
    expect(await call(row, mine, mate)).toEqual(passesEdit(row) ? 'ok' : { status: 403, body: { statusCode: 403, error: 'Forbidden', message: EDIT_RESTRICTED } });
  });
});
