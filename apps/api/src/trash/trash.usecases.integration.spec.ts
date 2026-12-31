import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../audit/audit.service';
import { auditEvents, pageRestrictions, pages, spaces } from '../db/schema';
import { PageAccessService } from '../pages/page-access.service';
import { SpacesService } from '../spaces/spaces.service';
import { closeTestDb, openTestDb, resetTables, waitForLockWaiters, type TestDb } from '../test/db';
import { barePage, person, restrict } from '../test/people';
import { TrashUseCases } from './trash.usecases';
import { TrashService } from './trash.service';

/** 휴지통 되살리기의 유스케이스 (P4_설계서_Admin C절, FR-514 · docs/spinoff/public-api 계획서 7.1절). B등급 — 실제 PostgreSQL */

let db: TestDb;
let spacesSvc: SpacesService;
let uc: TrashUseCases;
const META = { ip: '10.0.0.9' };
const rows = (action: string) => db.select().from(auditEvents).where(eq(auditEvents.action, action));

beforeAll(async () => {
  ({ db } = await openTestDb());
  spacesSvc = new SpacesService(db);
  uc = new TrashUseCases(new TrashService(db, new PageAccessService(db, spacesSvc)), new AuditService(db), db);
});
afterAll(closeTestDb);
beforeEach(() => resetTables(db));

describe('페이지 되살리기', () => {
  it('되살리고 감사에 제목·뿌리로 옮겼는지·IP를 남긴다', async () => {
    const me = await person(db, 'me');
    const sp = await spacesSvc.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, me);
    const [p] = await db
      .insert(pages)
      .values({ spaceId: sp.id, parentId: null, title: '회의록', position: 0, currentVersionNo: 1, searchText: '', createdBy: me.id, updatedBy: me.id, deletedAt: new Date() })
      .returning();

    expect(await uc.restorePage(p!.id, me, META)).toEqual({ ok: true, movedToRoot: false, restrictionCarried: false });
    expect((await db.query.pages.findFirst({ where: eq(pages.id, p!.id) }))?.deletedAt).toBeNull();
    const [r] = await rows('page.restore.trash');
    expect(r).toMatchObject({ actorId: me.id, targetType: 'page', targetId: p!.id, ip: META.ip, detail: { title: '회의록', movedToRoot: false } });
  });
});

describe('되살리기가 제한을 벗기지 않는다 (P23 D.4-1, FR-2610)', () => {
  const setup = async () => {
    const owner = await person(db, 'owner');
    const a = await person(db, 'a');
    const b = await person(db, 'b');
    const c = await person(db, 'c');
    const sp = await spacesSvc.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, owner);
    for (const username of ['a', 'b', 'c']) await spacesSvc.addMember(sp.id, { username, role: 'editor' }, owner);
    const top = await barePage(db, sp.id, owner, '인사');
    const mid = await barePage(db, sp.id, owner, '평가', top);
    const leaf = await barePage(db, sp.id, owner, '초안', mid);
    return { owner, a, b, c, spaceId: sp.id, top, mid, leaf };
  };
  const drop = (...ids: string[]) => Promise.all(ids.map((id) => db.update(pages).set({ deletedAt: new Date() }).where(eq(pages.id, id))));
  const state = async (id: string) => ({
    level: (await db.query.pages.findFirst({ where: eq(pages.id, id) }))!.restriction,
    people: Object.fromEntries((await db.select().from(pageRestrictions).where(eq(pageRestrictions.pageId, id))).map((r) => [r.userId, r.canEdit])),
  });

  it('**맨 위로 올라가면 물려받던 제한을 옮겨 적는다** — 볼 수 없던 사람은 여전히 못 보고, 고치던 사람은 고친다. 감사에 어느 상위의 것인지 남는다', async () => {
    const { owner, a, b, c, top, mid, leaf } = await setup();
    await restrict(db, top, 'view', owner, { edit: [owner, a], view: [b] });
    await restrict(db, mid, 'view', owner, { edit: [owner, a, c] });
    await drop(leaf, mid);
    // 볼 수 없는 사람은 되살리지도 못한다
    await expect(uc.restorePage(leaf, b, META)).rejects.toBeInstanceOf(NotFoundException);
    expect(await uc.restorePage(leaf, a, META)).toEqual({ ok: true, movedToRoot: true, restrictionCarried: true });
    // 두 목록에 모두 든 사람 — 자기 제한이 없었으므로 모두 고칠 사람이다(a는 상위의 어느 줄이든 이 페이지를 고치고 있었다)
    expect(await state(leaf)).toEqual({ level: 'view', people: { [owner.id]: true, [a.id]: true } });
    const access = new PageAccessService(db, spacesSvc);
    expect((await access.context(leaf, a)).access).toMatchObject({ canRead: true, canWrite: true });
    expect([await access.find(leaf, b), await access.find(leaf, c)]).toEqual([null, null]);
    expect((await rows('page.restore.trash'))[0].detail).toEqual({ title: '초안', movedToRoot: true, restrictionCarriedFrom: [mid, top] });
  });

  it('자기 제한이 있었으면 고칠 사람은 그것을 따른다', async () => {
    const { owner, a, b, c, top, mid, leaf } = await setup();
    await restrict(db, top, 'view', owner, { view: [owner, a, b] });
    await restrict(db, leaf, 'edit', owner, { edit: [owner, a, c] });
    await drop(leaf, mid);
    expect(await uc.restorePage(leaf, owner, META)).toMatchObject({ restrictionCarried: true });
    // c는 상위의 볼 사람이 아니었다 — 편집 목록에 있어도 넣지 않는다
    expect(await state(leaf)).toEqual({ level: 'view', people: { [owner.id]: true, [a.id]: true, [b.id]: false } });
  });

  it('**자기 제한이 이미 그만큼 좁으면 옮겨 적었다고 말하지 않는다** — 응답도 감사도', async () => {
    const { owner, a, top, mid, leaf } = await setup();
    await restrict(db, top, 'view', owner, { edit: [owner, a] });
    await restrict(db, leaf, 'view', owner, { edit: [owner] });
    await drop(leaf, mid);
    expect(await uc.restorePage(leaf, owner, META)).toEqual({ ok: true, movedToRoot: true, restrictionCarried: false });
    expect(await state(leaf)).toEqual({ level: 'view', people: { [owner.id]: true } });
    expect((await rows('page.restore.trash'))[0].detail).toEqual({ title: '초안', movedToRoot: true });
  });

  it('제자리로 돌아가거나 물려받던 것이 없으면 적지 않는다', async () => {
    const { owner, a, top, mid, leaf } = await setup();
    await restrict(db, top, 'view', owner, { edit: [owner, a] });
    await drop(leaf);
    expect(await uc.restorePage(leaf, a, META)).toEqual({ ok: true, movedToRoot: false, restrictionCarried: false });
    expect(await state(leaf)).toEqual({ level: 'none', people: {} });
    // 상위의 **편집** 제한은 물려받지 않는다
    await restrict(db, top, 'none', owner);
    await restrict(db, mid, 'edit', owner, { edit: [owner] });
    await drop(leaf, mid);
    expect(await uc.restorePage(leaf, a, META)).toEqual({ ok: true, movedToRoot: true, restrictionCarried: false });
    expect(await state(leaf)).toEqual({ level: 'none', people: {} });
  });

  it('**Crew 빼기와 엇갈려도 방금 빠진 사람을 옮겨 적지 않는다**', { timeout: 30_000 }, async () => {
    const { owner, a, b, spaceId, top, mid, leaf } = await setup();
    await restrict(db, top, 'view', owner, { edit: [owner, a, b] });
    await drop(leaf, mid);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let removed!: () => void;
    const ready = new Promise<void>((r) => (removed = r));
    const removing = db.transaction(async (tx) => {
      await spacesSvc.removeMember(spaceId, b.id, owner, tx);
      removed();
      await gate;
    });
    await ready;
    const restoring = uc.restorePage(leaf, a, META);
    await waitForLockWaiters(1);
    release();
    await removing;
    expect(await restoring).toMatchObject({ restrictionCarried: true });
    expect((await state(leaf)).people).toEqual({ [owner.id]: true, [a.id]: true });
  });
});

describe('스페이스 되살리기', () => {
  it('관리자가 되살리면 감사에 이름을 남긴다', async () => {
    const owner = await person(db, 'owner');
    const admin = await person(db, 'adm', 'admin');
    const sp = await spacesSvc.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, owner);
    await db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, sp.id));

    await uc.restoreSpace(sp.id, admin, META);
    const [r] = await rows('space.restore');
    expect(r).toMatchObject({ actorId: admin.id, targetType: 'space', targetId: sp.id, ip: META.ip, detail: { name: '팀' } });
  });

  it('주인은 못 하고 감사가 남지 않는다', async () => {
    const owner = await person(db, 'owner');
    const sp = await spacesSvc.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, owner);
    await db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, sp.id));
    await expect(uc.restoreSpace(sp.id, owner, META)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await rows('space.restore')).toHaveLength(0);
  });
});
