import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DOCUMENT_SCHEMA_VERSION, PAGE_RESTRICTION_PEOPLE_MAX, PAGE_TREE_MAX_DEPTH, pageRestrictionDto, type AppEnv, type DocNode } from '@workfluence/shared';
import { asc, eq } from 'drizzle-orm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentsService } from '../attachments/attachments.service';
import { AttachmentUseCases } from '../attachments/attachments.usecases';
import { LocalDiskStorage } from '../attachments/storage/local.storage';
import { PassThroughScanner } from '../attachments/storage/storage.provider';
import { AuditService } from '../audit/audit.service';
import type { SessionUser } from '../auth/auth.guard';
import { CommentsService } from '../comments/comments.service';
import { CommentUseCases } from '../comments/comments.usecases';
import { RevocationBus } from '../common/revocation.bus';
import type { Db } from '../db/db.module';
import { attachments, auditEvents, comments, pageLabels, pageRestrictions, pages, spaceMembers, users } from '../db/schema';
import { LabelsService } from '../labels/labels.service';
import { LabelUseCases } from '../labels/labels.usecases';
import { SettingsService } from '../settings/settings.service';
import { SpacesService } from '../spaces/spaces.service';
import { SpaceUseCases } from '../spaces/spaces.usecases';
import { closeTestDb, openTestDb, resetTables, waitForLockWaiters, type TestDb } from '../test/db';
import { NO_IMAGES } from '../test/images';
import { testNotifications } from '../test/notifications';
import { barePage, person, restrict, teamPage } from '../test/people';
import { EDIT_RESTRICTED, PageAccessService } from './page-access.service';
import { PageRestrictionController } from './page-restriction.controller';
import { PageRestrictionService } from './page-restriction.service';
import { PageRestrictionUseCases } from './page-restriction.usecases';
import { PagesService } from './pages.service';
import { PageUseCases } from './pages.usecases';

/** 페이지 제한 걸기와, 제한이 옮기기·지우기·저장에 미치는 것 (P23_설계서_Restrict D.2 · D.4). B등급 — 실제 PostgreSQL */

let db: TestDb;
let spaces: SpacesService;
let spaceUc: SpaceUseCases;
let access: PageAccessService;
let svc: PageRestrictionService;
let ctrl: PageRestrictionController;
let pagesSvc: PagesService;
let pageUc: PageUseCases;
let storageRoot: string;
let storage: LocalDiskStorage;
let attUc: AttachmentUseCases;
let labelUc: LabelUseCases;
let commentUc: CommentUseCases;
const rechecked = vi.fn();

let owner: SessionUser;
let editor: SessionUser;
let mate: SessionUser;
let viewer: SessionUser;
let outsider: SessionUser;
let admin: SessionUser;
let spaceId: string;
let pageId: string;

const META = { ip: '10.0.0.23' };
const req = META as never;
const doc = (text: string): DocNode => ({ type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const audits = (action: string) => db.select().from(auditEvents).where(eq(auditEvents.action, action)).orderBy(asc(auditEvents.createdAt));
const put = (id: string, body: unknown, me: SessionUser) => ctrl.set(id, pageRestrictionDto.parse(body), me, req);
const lines = async (id = pageId) => Object.fromEntries((await db.select().from(pageRestrictions).where(eq(pageRestrictions.pageId, id))).map((r) => [r.userId, r.canEdit]));
const levelOf = async (id = pageId) => (await db.query.pages.findFirst({ where: eq(pages.id, id) }))!.restriction;
const settle = (p: Promise<unknown>) => p.then(() => 'ok' as const, (e: Error) => e);

/** 트랜잭션을 열어 일을 하고 **커밋하지 않은 채** 붙잡아 둔다 */
async function hold(work: (tx: Db) => Promise<unknown>): Promise<{ release: () => Promise<unknown> }> {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  let started!: () => void;
  const ready = new Promise<void>((r) => (started = r));
  const done = db.transaction(async (tx) => {
    await work(tx);
    started();
    await gate;
  });
  await Promise.race([ready, done]);
  return { release: () => (open(), done) };
}

beforeAll(async () => {
  ({ db } = await openTestDb());
  spaces = new SpacesService(db);
  access = new PageAccessService(db, spaces);
  const audit = new AuditService(db);
  const bus = new RevocationBus();
  bus.onRecheckPages((ids) => rechecked([...ids].sort()));
  spaceUc = new SpaceUseCases(spaces, audit, db, bus);
  svc = new PageRestrictionService(db, access);
  ctrl = new PageRestrictionController(svc, new PageRestrictionUseCases(svc, access, audit, bus, db));
  pagesSvc = new PagesService(db, spaces, access, testNotifications(db));
  pageUc = new PageUseCases(pagesSvc, audit, {} as never, { notify: vi.fn() } as never, access, db, NO_IMAGES, bus);
  storageRoot = await mkdtemp(join(tmpdir(), 'wf-page-restriction-'));
  const env = { WF_STORAGE_PATH: storageRoot, WF_UPLOAD_MAX_MB: 20 } as unknown as AppEnv;
  storage = new LocalDiskStorage(env);
  attUc = new AttachmentUseCases(new AttachmentsService(db, storage, new PassThroughScanner(), env, access, new SettingsService(db, env)), audit, db);
  labelUc = new LabelUseCases(new LabelsService(db, access), audit, db);
  commentUc = new CommentUseCases(new CommentsService(db, access, testNotifications(db)), audit, { notify: async () => undefined } as never, db);
});
afterAll(async () => {
  await closeTestDb();
  await rm(storageRoot, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetTables(db);
  rechecked.mockReset();
  owner = await person(db, 'owner');
  editor = await person(db, 'editor');
  mate = await person(db, 'mate');
  viewer = await person(db, 'viewer');
  outsider = await person(db, 'outsider');
  admin = await person(db, 'admin', 'admin');
  ({ spaceId, pageId } = await teamPage(db, spaces, owner));
  await spaces.addMember(spaceId, { username: 'editor', role: 'editor' }, owner);
  await spaces.addMember(spaceId, { username: 'mate', role: 'editor' }, owner);
  await spaces.addMember(spaceId, { username: 'viewer', role: 'viewer' }, owner);
});

describe('GET·PUT /api/pages/:id/restriction (FR-2600)', () => {
  it('**화면이 본 제한과 다르면 409다** — 옛 화면의 저장이 그 사이 남이 건 보기 제한을 풀지 않는다', async () => {
    const seen = { level: 'none', people: [] };
    await put(pageId, { level: 'view', people: [{ userId: editor.id, canEdit: true }], expected: seen }, mate);
    const late = await settle(put(pageId, { level: 'edit', people: [], expected: seen }, editor));
    expect(late).toBeInstanceOf(ConflictException);
    expect((late as Error).message).toBe('그 사이 이 페이지의 제한이 바뀌었다 — 창을 닫고 다시 연다');
    expect(await levelOf()).toBe('view');
    expect(await lines()).toEqual({ [mate.id]: true, [editor.id]: true });
    expect(await audits('page.restrict')).toHaveLength(1);

    // 사람만 달라져도 막는다. 줄의 순서는 보지 않고, 지금 것을 보고 저장하면 된다
    const one = { level: 'view', people: [{ userId: mate.id, canEdit: true }] };
    expect(await settle(put(pageId, { level: 'none', expected: one }, editor))).toBeInstanceOf(ConflictException);
    const now = { level: 'view', people: [{ userId: editor.id, canEdit: true }, { userId: mate.id, canEdit: true }] };
    await put(pageId, { level: 'none', expected: now }, editor);
    expect(await levelOf()).toBe('none');
  });

  it('**걸고, 바꾸고, 푼다** — 거는 Crew는 서버가 고칠 사람으로 넣는다', async () => {
    const a = await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: false }] }, editor);
    expect(a).toEqual({
      level: 'view',
      inheritedFrom: [],
      canRestrict: true,
      people: [
        { userId: editor.id, username: 'editor', displayName: 'editor', canEdit: true },
        { userId: viewer.id, username: 'viewer', displayName: 'viewer', canEdit: false },
      ],
    });
    expect(await access.find(pageId, mate)).toBeNull();
    // 편집 제한이면 목록은 모두 고칠 사람이다 — 받은 `canEdit`을 보지 않는다
    expect((await put(pageId, { level: 'edit', people: [{ userId: mate.id, canEdit: false }] }, editor)).people?.map((p) => [p.username, p.canEdit])).toEqual([
      ['editor', true],
      ['mate', true],
    ]);
    expect(await put(pageId, { level: 'none', people: [{ userId: mate.id, canEdit: true }] }, editor)).toEqual({ level: 'none', inheritedFrom: [], canRestrict: true, people: [] });
    expect([await levelOf(), await lines()]).toEqual(['none', {}]);
  });

  it('Crew가 아닌 관리자는 목록에 들어가지 않는다 — 목록 없이도 지나간다. 아무도 고르지 않으면 주인과 관리자만 본다', async () => {
    expect((await put(pageId, { level: 'view' }, admin)).people).toEqual([]);
    expect([await access.find(pageId, editor), (await access.find(pageId, owner)) !== null, (await access.find(pageId, admin)) !== null]).toEqual([null, true, true]);
  });

  it('**고칠 수 없는 사람은 403, Crew가 아닌 사람을 넣으면 400, 개인 공간이면 400이다** — 아무것도 쓰지 않는다', async () => {
    await expect(put(pageId, { level: 'view' }, viewer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(put(pageId, { level: 'view' }, outsider)).rejects.toBeInstanceOf(NotFoundException);
    await expect(put(pageId, { level: 'view', people: [{ userId: outsider.id, canEdit: false }] }, owner)).rejects.toMatchObject({ status: 400, message: 'Crew에 없는 사람은 넣을 수 없다' });
    const personal = await spaces.create({ name: '내 글', kind: 'personal', categoryId: null, description: '' }, owner);
    const mine = await barePage(db, personal.id, owner, '메모');
    for (const who of [owner, admin]) await expect(put(mine, { level: 'view' }, who)).rejects.toBeInstanceOf(BadRequestException);
    expect([await levelOf(), await levelOf(mine), await audits('page.restrict')]).toEqual(['none', 'none', []]);
  });

  it('편집 제한의 목록 밖이면 제한도 바꾸지 못한다 — 까닭은 이 페이지의 것이다. 중지된 공간은 관리자도 다시 쓰기부터다', async () => {
    await restrict(db, pageId, 'edit', owner, { edit: [owner] });
    await expect(put(pageId, { level: 'none' }, editor)).rejects.toMatchObject({ status: 403, message: EDIT_RESTRICTED });
    await spaces.changeStatus(spaceId, 'suspended', admin);
    await expect(put(pageId, { level: 'none' }, admin)).rejects.toMatchObject({ status: 403, message: '이 스페이스에 쓸 권한이 없다' });
  });

  it('목록은 거는 사람까지 100명이다', async () => {
    const many = await db.insert(users).values(Array.from({ length: PAGE_RESTRICTION_PEOPLE_MAX }, (_, i) => ({ username: `m${i}`, displayName: `m${i}`, passwordHash: 'x', role: 'member', status: 'active' }))).returning({ id: users.id });
    await db.insert(spaceMembers).values(many.map((m) => ({ spaceId, userId: m.id, role: 'viewer' })));
    const people = many.map((m) => ({ userId: m.id, canEdit: false }));
    await expect(put(pageId, { level: 'view', people }, owner)).rejects.toBeInstanceOf(BadRequestException);
    expect((await put(pageId, { level: 'view', people: people.slice(1) }, owner)).people).toHaveLength(PAGE_RESTRICTION_PEOPLE_MAX);
    // 거는 관리자가 Crew가 아니면 자기 자리가 들지 않는다
    expect((await put(pageId, { level: 'view', people }, admin)).people).toHaveLength(PAGE_RESTRICTION_PEOPLE_MAX);
  });

  it('**사람 목록은 바꿀 수 있는 사람에게만 준다** — 읽는 사람은 단계와 물려받은 상위를 본다', async () => {
    const child = await barePage(db, spaceId, owner, '하위', pageId);
    const leaf = await barePage(db, spaceId, owner, '하위의 하위', child);
    await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: false }, { userId: editor.id, canEdit: false }] }, owner);
    await put(child, { level: 'view', people: [{ userId: viewer.id, canEdit: false }, { userId: editor.id, canEdit: true }] }, owner);
    const from = [{ id: child, title: '하위' }, { id: pageId, title: 'T' }];
    expect(await ctrl.get(leaf, viewer)).toEqual({ level: 'none', inheritedFrom: from, canRestrict: false, people: null });
    expect(await ctrl.get(leaf, editor)).toEqual({ level: 'none', inheritedFrom: from, canRestrict: true, people: [] });
    expect(await ctrl.get(pageId, editor)).toMatchObject({ level: 'view', canRestrict: false, people: null });
    await expect(ctrl.get(leaf, mate)).rejects.toBeInstanceOf(NotFoundException);
    // 페이지 응답도 같은 것을 싣는다 — 화면이 규칙을 다시 만들지 않게. 본문이 있는 페이지로 본다
    const doced = await pageUc.create({ spaceId, parentId: child, title: '글', content: doc('글') }, editor, META);
    expect(doced).toMatchObject({ restriction: 'none', inheritedFrom: from, access: { canRead: true, canWrite: true, canComment: true, canRestrict: true } });
    expect(await pagesSvc.get(doced.id, viewer)).toMatchObject({ inheritedFrom: from, access: { canRead: true, canWrite: false, canComment: false, canRestrict: false } });
  });

  it('**감사에 앞뒤 단계와 사용자 id가 남는다** — 감사 기록 단계와 무관하게. 같은 제한이면 쓰지도 남기지도 않는다 (FR-2608)', async () => {
    await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: false }] }, owner);
    await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: false }, { userId: owner.id, canEdit: false }] }, owner); // 같은 뜻이다
    await put(pageId, { level: 'none' }, owner);
    const rows = await audits('page.restrict');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actorId: owner.id, targetType: 'page', targetId: pageId, ip: META.ip });
    const detail = rows.map((r) => r.detail as Record<'from' | 'to', { level: string; people: { userId: string; canEdit: boolean }[] }>);
    expect(detail[0].from).toEqual({ level: 'none', people: [] });
    expect(detail[0].to.level).toBe('view');
    expect(Object.fromEntries(detail[0].to.people.map((p) => [p.userId, p.canEdit]))).toEqual({ [owner.id]: true, [viewer.id]: false });
    expect(detail[1].from.people).toHaveLength(2);
    expect(detail[1].to).toEqual({ level: 'none', people: [] });
  });

  it('**커밋된 뒤 그 페이지와 하위의 편집 연결을 다시 보게 한다** — 바뀐 것이 없으면 부르지 않는다 (FR-2605)', async () => {
    const child = await barePage(db, spaceId, owner, '하위', pageId);
    const leaf = await barePage(db, spaceId, owner, '하위의 하위', child);
    await barePage(db, spaceId, owner, '남남');
    await put(pageId, { level: 'view' }, owner);
    expect(rechecked.mock.calls).toEqual([[[pageId, child, leaf].sort()]]);
    await put(pageId, { level: 'view' }, owner);
    expect(rechecked).toHaveBeenCalledTimes(1);
  });

  it('고친 때와 고친 사람은 그대로다 — 내용이 바뀐 것이 아니다. 남아 있던 사람의 넣은 사람도 그대로다', async () => {
    const before = (await db.query.pages.findFirst({ where: eq(pages.id, pageId) }))!;
    await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: false }] }, owner);
    await put(pageId, { level: 'view', people: [{ userId: viewer.id, canEdit: true }, { userId: owner.id, canEdit: true }] }, admin);
    const after = (await db.query.pages.findFirst({ where: eq(pages.id, pageId) }))!;
    expect([after.updatedAt, after.updatedBy]).toEqual([before.updatedAt, before.updatedBy]);
    const rows = await db.select().from(pageRestrictions).where(eq(pageRestrictions.pageId, pageId));
    expect(rows.find((r) => r.userId === viewer.id)).toMatchObject({ canEdit: true, addedBy: owner.id });
  });
});

describe('Crew에서 빠지면 제한 목록에서도 빠진다 (A.1-5)', () => {
  it('**그 공간의 것만, 휴지통의 페이지까지** — 다시 들어와도 옛 권한이 살아나지 않는다. 감사에 어느 페이지였는지 남는다', async () => {
    const trashed = await barePage(db, spaceId, owner, '지운 글', null, { deletedAt: new Date() });
    const other = await spaces.create({ name: '다른 팀', kind: 'team', categoryId: null, description: '' }, owner);
    await spaces.addMember(other.id, { username: 'mate', role: 'editor' }, owner);
    const elsewhere = await barePage(db, other.id, owner, '다른 팀의 글');
    for (const id of [pageId, trashed, elsewhere]) await restrict(db, id, 'view', owner, { edit: [owner, mate] });

    await spaceUc.removeMember(spaceId, mate.id, owner, META);
    expect([await lines(pageId), await lines(trashed), await lines(elsewhere)]).toEqual([{ [owner.id]: true }, { [owner.id]: true }, { [owner.id]: true, [mate.id]: true }]);
    const [row] = await audits('space.member.remove');
    expect((row.detail as { restrictedPages: string[] }).restrictedPages.sort()).toEqual([pageId, trashed].sort());

    await spaces.addMember(spaceId, { username: 'mate', role: 'editor' }, owner);
    expect(await access.find(pageId, mate)).toBeNull();
    // 목록에 없던 사람을 빼면 감사는 예전 모양 그대로다
    await spaceUc.removeMember(spaceId, viewer.id, owner, META);
    expect((await audits('space.member.remove'))[1].detail).toEqual({ userId: viewer.id });
  });

  it('**빼기가 커밋되기 전에 온 걸기는 기다렸다가 새 Crew로 본다** — 방금 빠진 사람의 줄이 남지 않는다', { timeout: 30_000 }, async () => {
    const removing = await hold((tx) => spaces.removeMember(spaceId, mate.id, owner, tx));
    const acting = settle(put(pageId, { level: 'view', people: [{ userId: mate.id, canEdit: true }] }, owner));
    await waitForLockWaiters(1);
    await removing.release();
    expect(await acting).toMatchObject({ status: 400 });
    expect(await lines()).toEqual({});
  });

  it('걸기가 먼저면 빼기가 기다렸다가 그 줄을 지운다', { timeout: 30_000 }, async () => {
    const dto = pageRestrictionDto.parse({ level: 'view', people: [{ userId: mate.id, canEdit: true }] });
    const setting = await hold((tx) => svc.set(pageId, dto, owner, tx));
    const removing = settle(db.transaction((tx) => spaces.removeMember(spaceId, mate.id, owner, tx)));
    await waitForLockWaiters(1);
    await setting.release();
    expect(await removing).toBe('ok');
    expect(await lines()).toEqual({ [owner.id]: true });
  });
});

describe('저장은 잠근 뒤 다시 판정한다 (D.2)', () => {
  let id: string;
  beforeEach(async () => {
    id = (await pageUc.create({ spaceId, parentId: null, title: '글', content: doc('처음') }, owner, META)).id;
    await pageUc.update(id, { title: '글', content: doc('둘째'), baseVersionNo: 1, editorSchema: DOCUMENT_SCHEMA_VERSION }, owner, META);
  });
  const acts: [string, () => Promise<unknown>][] = [
    ['저장', () => pageUc.update(id, { title: '글', content: doc('셋째'), baseVersionNo: 2, editorSchema: DOCUMENT_SCHEMA_VERSION }, editor, META)],
    ['버전 복원', () => pageUc.restoreVersion(id, 1, editor, META)],
  ];
  for (const [name, act] of acts) {
    it(`**편집 제한이 커밋되기 전에 온 ${name}은 기다렸다가 막힌다**`, { timeout: 30_000 }, async () => {
      const setting = await hold((tx) => svc.set(id, pageRestrictionDto.parse({ level: 'edit' }), owner, tx));
      const acting = settle(act());
      await waitForLockWaiters(1);
      await setting.release();
      expect(await acting).toMatchObject({ status: 403, message: EDIT_RESTRICTED });
      expect((await pagesSvc.get(id, owner)).currentVersionNo).toBe(2);
    });
  }

  it('막히지 않은 저장의 409는 그대로다', async () => {
    await expect(pageUc.update(id, { title: '글', content: doc('셋째'), baseVersionNo: 1, editorSchema: DOCUMENT_SCHEMA_VERSION }, editor, META)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('라벨·첨부·댓글도 페이지 행을 잠근 뒤 다시 판정하고 쓴다 (D.2)', () => {
  const bytes = Buffer.from('%PDF-1.4 내용');
  const pdf = { originalname: 'a.pdf', mimetype: 'application/pdf', size: bytes.length, buffer: bytes };
  let labelId: string;
  let attId: string;
  let commentId: string;
  /** 달린 것 전부 — 막혔으면 앞뒤가 같다 */
  const attached = async () => [await db.select().from(pageLabels), await db.select().from(attachments), await db.select().from(comments)];
  beforeEach(async () => {
    labelId = (await labelUc.attach(pageId, '있던 것', editor, META)).id;
    attId = (await attUc.upload(pageId, pdf, editor, META)).id;
    commentId = (await commentUc.create(pageId, { body: doc('있던 것') }, editor, META)).id;
  });
  const NO_PAGE = '페이지를 찾을 수 없다';
  const NO_ATTACHMENT = '첨부를 찾을 수 없다';
  const NO_COMMENT = '댓글을 찾을 수 없다';
  const acts: [string, 'edit' | 'view', () => Promise<unknown>, { status: number; message: string }][] = [
    ['라벨 붙이기', 'edit', () => labelUc.attach(pageId, '새 것', editor, META), { status: 403, message: EDIT_RESTRICTED }],
    ['라벨 떼기', 'edit', () => labelUc.detach(pageId, labelId, editor, META), { status: 403, message: EDIT_RESTRICTED }],
    ['첨부 올리기', 'edit', () => attUc.upload(pageId, pdf, editor, META), { status: 403, message: EDIT_RESTRICTED }],
    ['첨부 지우기', 'edit', () => attUc.remove(attId, editor, META), { status: 403, message: EDIT_RESTRICTED }],
    ['라벨 붙이기', 'view', () => labelUc.attach(pageId, '새 것', editor, META), { status: 404, message: NO_PAGE }],
    ['첨부 지우기', 'view', () => attUc.remove(attId, editor, META), { status: 404, message: NO_ATTACHMENT }],
    ['댓글 달기', 'view', () => commentUc.create(pageId, { body: doc('새 것') }, editor, META), { status: 404, message: NO_PAGE }],
    ['댓글 고치기', 'view', () => commentUc.update(commentId, { body: doc('고친 것') }, editor, META), { status: 404, message: NO_COMMENT }],
    ['댓글 지우기', 'view', () => commentUc.remove(commentId, editor, META), { status: 404, message: NO_COMMENT }],
  ];
  for (const [name, level, act, refused] of acts) {
    it(`**${level === 'edit' ? '편집' : '보기'} 제한이 커밋되기 전에 온 ${name}은 기다렸다가 막힌다**`, { timeout: 30_000 }, async () => {
      const before = await attached();
      const setting = await hold((tx) => svc.set(pageId, pageRestrictionDto.parse({ level }), owner, tx));
      const acting = settle(act());
      await waitForLockWaiters(1).finally(setting.release);
      expect(await acting).toMatchObject(refused);
      expect(await attached()).toEqual(before);
    });
  }

  it('**막힌 올리기가 같은 내용의 남의 첨부를 깨지 않는다** — 파일은 내용 해시로 한 벌이라 지우지 않는다', { timeout: 30_000 }, async () => {
    const setting = await hold((tx) => svc.set(pageId, pageRestrictionDto.parse({ level: 'edit' }), owner, tx));
    const acting = settle(attUc.upload(pageId, pdf, editor, META));
    await waitForLockWaiters(1).finally(setting.release);
    expect(await acting).toMatchObject({ status: 403 });
    expect((await attUc.download(attId, editor, META)).data).toEqual(bytes);
  });

  it('편집 제한이 걸려도 댓글은 기다렸다가 달린다 (쟁점 5)', { timeout: 30_000 }, async () => {
    const setting = await hold((tx) => svc.set(pageId, pageRestrictionDto.parse({ level: 'edit' }), owner, tx));
    const acting = settle(commentUc.create(pageId, { body: doc('새 것') }, editor, META));
    await waitForLockWaiters(1).finally(setting.release);
    expect(await acting).toBe('ok');
  });

  it('**걸기·옮기기·Crew 변경·저장과 뒤섞여도 서로 물리지 않는다** — 트리 → 공간 행 → 페이지 행의 순서다', { timeout: 60_000 }, async () => {
    const other = await barePage(db, spaceId, owner, '다른 글');
    const failed: unknown[] = [];
    const rounds = async (work: (i: number) => Promise<unknown>) => {
      for (let i = 0; i < 15; i++) {
        const r = await settle(work(i));
        // 판정에 막힌 것(4xx)은 괜찮다 — 교착(40P01)이나 그 밖의 오류가 없어야 한다
        if (r !== 'ok' && !('status' in r)) failed.push(r);
      }
    };
    await Promise.all([
      rounds((i) => put(pageId, { level: i % 2 ? 'edit' : 'none', people: [] }, owner)),
      rounds((i) => pageUc.move(pageId, { parentId: i % 2 ? other : null, position: 0 }, owner, META)),
      rounds((i) => (i % 2 ? spaces.addMember(spaceId, { username: 'mate', role: 'editor' }, owner) : spaceUc.removeMember(spaceId, mate.id, owner, META))),
      rounds((i) => labelUc.attach(i % 2 ? pageId : other, '같은 라벨', editor, META)),
      rounds((i) => commentUc.create(pageId, { body: doc(`@editor ${i}`) }, mate, META)),
      rounds(() => attUc.upload(pageId, pdf, editor, META)),
    ]);
    expect(failed).toEqual([]);
  });
});

describe('옮기기와 지우기', () => {
  it('**물려받는 보기 제한이 바뀌면 감사에 앞뒤가 남고 편집 연결을 다시 본다** — 바뀌지 않으면 둘 다 없다 (FR-2605·2608, D.4-5)', async () => {
    const secret = await barePage(db, spaceId, owner, '인사');
    await restrict(db, secret, 'view', owner, { edit: [owner, editor] });
    const child = await barePage(db, spaceId, owner, '하위', pageId);
    await pageUc.move(pageId, { parentId: secret, position: 0 }, editor, META);
    expect(rechecked.mock.calls).toEqual([[[pageId, child].sort()]]);
    // 하위를 고칠 수 있는 사람은 제한된 상위 밖으로 꺼낼 수 있다 — 막지 않고 남긴다
    await pageUc.move(child, { parentId: null, position: 0 }, editor, META);
    expect(rechecked.mock.calls[1]).toEqual([[child]]);
    await pageUc.move(child, { parentId: null, position: 1 }, editor, META);
    expect(rechecked).toHaveBeenCalledTimes(2);
    expect((await audits('page.move')).map((r) => (r.detail as { inheritedRestrictions?: unknown }).inheritedRestrictions)).toEqual([{ from: [], to: [secret] }, { from: [secret], to: [] }, undefined]);
  });

  it('**자리 번호는 옮기는 사람에게 보이는 형제 가운데 몇 번째다** (D.4-3)', async () => {
    // 순서: T, 가, (가려진) 나, 다
    const ids: Record<string, string> = {};
    for (const [i, t] of ['가', '나', '다'].entries()) ids[t] = await barePage(db, spaceId, owner, t, null, { position: (i + 1) * 1000 });
    await restrict(db, ids['나'], 'view', owner, { edit: [owner] });
    const order = async (who: SessionUser) => (await pagesSvc.tree(spaceId, who)).map((p) => p.title).join(' ');
    expect(await order(editor)).toBe('T 가 다');
    await pageUc.move(pageId, { parentId: null, position: 1 }, editor, META);
    expect([await order(editor), await order(owner)]).toEqual(['가 T 다', '가 T 나 다']);
    await pageUc.move(pageId, { parentId: null, position: 2 }, editor, META);
    expect([await order(editor), await order(owner)]).toEqual(['가 다 T', '가 나 다 T']);
    // 가려진 것이 없는 사람에게는 예전 그대로다. 감사는 실제로 놓인 번호를 적는다
    await pageUc.move(pageId, { parentId: null, position: 2 }, owner, META);
    expect(await order(owner)).toBe('가 나 T 다');
    expect((await audits('page.move')).map((r) => (r.detail as { to: { index: number } }).to.index)).toEqual([1, 3, 2]);
  });

  it('**가려진 하위만 남았으면 지우기가 그 까닭을 말한다** (D.4-4)', async () => {
    const hidden = await barePage(db, spaceId, owner, '비밀', pageId);
    await restrict(db, hidden, 'view', owner, { edit: [owner] });
    await expect(pageUc.remove(pageId, editor, META)).rejects.toMatchObject({ status: 400, message: '볼 수 없는 하위 페이지가 있다 — 공간의 주인에게 묻는다' });
    await expect(pageUc.remove(pageId, owner, META)).rejects.toMatchObject({ message: expect.stringContaining('하위 페이지가 있는 페이지는') });
    await barePage(db, spaceId, owner, '보이는 하위', pageId);
    await expect(pageUc.remove(pageId, editor, META)).rejects.toMatchObject({ message: expect.stringContaining('하위 페이지가 있는 페이지는') });
  });

  it('**가려진 하위 때문에 깊이를 넘으면 옮기기가 그 까닭을 말한다** — 보이는 하위만으로도 넘으면 예전 말 그대로다 (D.4-4)', async () => {
    // 자리: 새 부모까지 MAX-2단 — 옮기는 것과 하위 하나까지는 들어간다
    let parent: string | null = null;
    for (let i = 0; i < PAGE_TREE_MAX_DEPTH - 2; i++) parent = await barePage(db, spaceId, owner, `깊이 ${i + 1}`, parent);
    const child = await barePage(db, spaceId, owner, '보이는 하위', pageId);
    const secret = await barePage(db, spaceId, owner, '비밀', child);
    await restrict(db, secret, 'view', owner, { edit: [owner] });
    const go = (who: SessionUser) => pageUc.move(pageId, { parentId: parent, position: 0 }, who, META);
    const plain = `페이지 트리 깊이는 ${PAGE_TREE_MAX_DEPTH}를 넘을 수 없다`;
    await expect(go(editor)).rejects.toMatchObject({ status: 400, message: `볼 수 없는 하위 페이지 때문에 ${plain} — 공간의 주인에게 묻는다` });
    await expect(go(owner)).rejects.toMatchObject({ status: 400, message: plain });
    await barePage(db, spaceId, owner, '보이는 손자', child);
    await expect(go(editor)).rejects.toMatchObject({ status: 400, message: plain });
  });

  it('편집 제한된 페이지 아래에 새 페이지를 만들 수 있다 — 그 페이지의 본문은 바뀌지 않는다 (A.1-7)', async () => {
    await restrict(db, pageId, 'edit', owner, { edit: [owner] });
    await expect(pageUc.create({ spaceId, parentId: pageId, title: '하위', content: doc('글') }, editor, META)).resolves.toMatchObject({ parentId: pageId, access: { canWrite: true } });
  });
});
