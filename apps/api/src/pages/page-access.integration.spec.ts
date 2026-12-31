import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '../auth/auth.guard';
import { pages, spaces } from '../db/schema';
import { SpacesService } from '../spaces/spaces.service';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';
import { barePage, person, restrict, teamPage } from '../test/people';
import { EDIT_RESTRICTED, PageAccessService } from './page-access.service';

/** 페이지를 다루는 길의 창구 (P23_설계서_Restrict D.1). B등급 — 실제 PostgreSQL */

let db: TestDb;
let spacesSvc: SpacesService;
let svc: PageAccessService;
let owner: SessionUser;
let editor: SessionUser;
let viewer: SessionUser;
let outsider: SessionUser;
let pageId: string;
let spaceId: string;

beforeAll(async () => {
  ({ db } = await openTestDb());
  spacesSvc = new SpacesService(db);
  svc = new PageAccessService(db, spacesSvc);
});
afterAll(closeTestDb);
beforeEach(async () => {
  await resetTables(db);
  owner = await person(db, 'owner');
  editor = await person(db, 'editor');
  viewer = await person(db, 'viewer');
  outsider = await person(db, 'outsider');
  ({ spaceId, pageId } = await teamPage(db, spacesSvc, owner));
  await spacesSvc.addMember(spaceId, { username: 'editor', role: 'editor' }, owner);
  await spacesSvc.addMember(spaceId, { username: 'viewer', role: 'viewer' }, owner);
});

const trash = () => db.update(pages).set({ deletedAt: new Date() }).where(eq(pages.id, pageId));
const messageOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error) => `${e.constructor.name}: ${e.message}`);

describe('PageAccessService', () => {
  it('제한이 없으면 스페이스의 판정 그대로다 — 페이지와 스페이스를 함께 준다', async () => {
    const got = await svc.context(pageId, editor);
    expect(got).toMatchObject({ page: { id: pageId }, space: { id: spaceId }, access: { canRead: true, canWrite: true, canComment: true, canRestrict: true } });
    expect((await svc.context(pageId, viewer)).access).toEqual({ canRead: true, canWrite: false, canComment: false, canRestrict: false });
  });

  it('**볼 수 없는 페이지·없는 페이지·지운 페이지·지운 스페이스의 페이지가 같은 말로 404다** (FR-2602, 보류 34)', async () => {
    const missing = await messageOf(svc.context(randomUUID(), outsider));
    expect(missing).toBe('NotFoundException: 페이지를 찾을 수 없다');
    // 하나씩 부른다 — 함께 시작하고 차례로 기다리면 뒤의 거절이 처리되지 않은 채 남는다
    for (const ask of ['context', 'assertWrite', 'assertComment'] as const) expect(await messageOf(svc[ask](pageId, outsider))).toBe(missing);
    expect(await svc.find(pageId, outsider)).toBeNull();

    await db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, spaceId));
    expect(await messageOf(svc.context(pageId, owner))).toBe(missing);
    await db.update(spaces).set({ deletedAt: null }).where(eq(spaces.id, spaceId));
    await trash();
    expect(await messageOf(svc.context(pageId, owner))).toBe(missing);
  });

  it('읽기만 되면 고치기와 댓글이 403이다', async () => {
    await expect(svc.assertWrite(pageId, viewer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertComment(pageId, viewer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertWrite(pageId, editor)).resolves.toMatchObject({ page: { id: pageId } });
    await expect(svc.assertComment(pageId, editor)).resolves.toMatchObject({ page: { id: pageId } });
  });

  it('휴지통의 페이지는 `trashed`로만 닿는다 — 없는 것과 볼 수 없는 것이 여기서도 같다', async () => {
    const missing = await messageOf(svc.assertWrite(randomUUID(), owner, db, 'trashed'));
    expect(missing).toBe('NotFoundException: 휴지통에서 찾을 수 없다');
    // 살아 있는 페이지는 휴지통에 없다
    expect(await messageOf(svc.assertWrite(pageId, owner, db, 'trashed'))).toBe(missing);
    await trash();
    await expect(svc.assertWrite(pageId, editor, db, 'trashed')).resolves.toMatchObject({ page: { id: pageId } });
    expect(await messageOf(svc.assertWrite(pageId, outsider, db, 'trashed'))).toBe(missing);
    await expect(svc.assertWrite(pageId, viewer, db, 'trashed')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('**DB 오류를 없는 페이지로 바꾸지 않는다**', async () => {
    const broken = new PageAccessService(db, { context: () => Promise.reject(new Error('연결이 끊겼다')) } as unknown as SpacesService);
    await expect(broken.find(pageId, owner)).rejects.toThrow('연결이 끊겼다');
    await expect(broken.find(pageId, owner)).rejects.not.toBeInstanceOf(NotFoundException);
  });
});

describe('제한의 사슬 (P23 C.2 · D.1)', () => {
  let admin: SessionUser;
  let child: string;
  let grandchild: string;
  beforeEach(async () => {
    admin = await person(db, 'admin', 'admin');
    child = await barePage(db, spaceId, owner, '하위', pageId);
    grandchild = await barePage(db, spaceId, owner, '하위의 하위', child);
  });
  const reads = async (id: string, who: SessionUser) => (await svc.find(id, who)) !== null;

  it('**보기 제한은 하위 모두에 먹고, 하위가 따로 걸면 둘 다 통과한 사람만 본다** — 주인과 관리자는 지나간다 (FR-2601)', async () => {
    const mate = await person(db, 'mate');
    await spacesSvc.addMember(spaceId, { username: 'mate', role: 'editor' }, owner);
    await restrict(db, pageId, 'view', owner, { edit: [editor], view: [mate] });
    for (const id of [pageId, child, grandchild]) {
      expect([await reads(id, editor), await reads(id, mate), await reads(id, viewer), await reads(id, owner), await reads(id, admin)]).toEqual([true, true, false, true, true]);
    }
    // 하위는 상위의 "보기만"을 물려받지 않는다 — 편집은 그 페이지의 것이다
    expect((await svc.context(child, mate)).access.canWrite).toBe(true);
    await restrict(db, child, 'view', owner, { edit: [mate] });
    expect([await reads(grandchild, editor), await reads(grandchild, mate), await reads(pageId, editor)]).toEqual([false, true, true]);
    // 상위의 목록에 없으면 하위의 목록에 있어도 못 본다
    await restrict(db, child, 'view', owner, { edit: [viewer] });
    expect(await reads(child, viewer)).toBe(false);
  });

  it('사슬은 자기부터 뿌리까지이고 나의 줄을 싣는다', async () => {
    await restrict(db, pageId, 'view', owner, { view: [editor] });
    await restrict(db, child, 'edit', owner, { edit: [editor] });
    expect((await svc.context(grandchild, editor)).chain).toEqual([
      { id: grandchild, title: '하위의 하위', restriction: 'none', mine: null },
      { id: child, title: '하위', restriction: 'edit', mine: 'edit' },
      { id: pageId, title: 'T', restriction: 'view', mine: 'view' },
    ]);
  });

  it('**편집 제한된 페이지는 목록 밖의 사람이 까닭을 듣는다** — 읽기와 댓글은 되고 하위는 그대로다 (FR-2606)', async () => {
    await restrict(db, pageId, 'edit', owner, { edit: [owner] });
    expect(await messageOf(svc.assertWrite(pageId, editor))).toBe(`ForbiddenException: ${EDIT_RESTRICTED}`);
    await expect(svc.assertComment(pageId, editor)).resolves.toMatchObject({ page: { id: pageId } });
    await expect(svc.assertWrite(child, editor)).resolves.toMatchObject({ page: { id: child } });
    // 공간에 쓸 수 없는 사람에게는 공간의 말이다 — 제한을 풀어도 고치지 못한다
    expect(await messageOf(svc.assertWrite(pageId, viewer))).toBe('ForbiddenException: 이 스페이스에 쓸 권한이 없다');
  });

  it('**휴지통의 판정은 지운 상위까지 따라간다** — 부모와 함께 지운 하위가 드러나지 않는다 (D.4-2)', async () => {
    await restrict(db, pageId, 'view', owner, { edit: [owner] });
    await db.update(pages).set({ deletedAt: new Date() });
    expect(await svc.find(grandchild, editor, db, 'trashed')).toBeNull();
    expect(await svc.find(grandchild, owner, db, 'trashed')).not.toBeNull();
  });

  it('트리의 깊이 한도보다 깊은 사슬도 끝까지 본다 — 지운 가지는 상위가 옮겨져 한도보다 깊을 수 있다. 고리가 있어도 멈춘다', async () => {
    let id = grandchild;
    for (let i = 0; i < 25; i++) id = await barePage(db, spaceId, owner, `깊은 ${i}`, id);
    await restrict(db, pageId, 'view', owner, { edit: [owner] });
    expect(await reads(id, editor)).toBe(false);
    await db.update(pages).set({ parentId: grandchild }).where(eq(pages.id, pageId));
    expect(await reads(grandchild, editor)).toBe(false);
    expect((await svc.context(grandchild, owner)).chain).toHaveLength(3);
  });

  it('여럿을 한 번에 물어도 하나씩 물은 것과 같다 — 멘션 받는 사람과 알림 제목', async () => {
    const everyone = [owner, editor, viewer, outsider, admin];
    await restrict(db, child, 'view', owner, { view: [viewer] });
    const one = async (id: string) => {
      const out: string[] = [];
      for (const u of everyone) if (await reads(id, u)) out.push(u.username);
      return out;
    };
    for (const id of [pageId, child, grandchild]) {
      const among = await svc.readersAmong(id, everyone);
      expect(everyone.filter((u) => among.has(u.id)).map((u) => u.username)).toEqual(await one(id));
    }
    expect(await one(grandchild)).toEqual(['owner', 'viewer', 'admin']);
    for (const u of everyone) {
      const ids = await svc.readableAmong([pageId, child, grandchild, pageId], u);
      expect([...ids].sort()).toEqual((await Promise.all([pageId, child, grandchild].map(async (id) => ((await reads(id, u)) ? id : null)))).filter((x) => x !== null).sort());
    }
    // 물을 것이 없거나 페이지가 없으면 비어 있다
    expect((await svc.readableAmong([], owner)).size).toBe(0);
    expect((await svc.readersAmong(randomUUID(), everyone)).size).toBe(0);
    expect((await svc.readersAmong(pageId, [])).size).toBe(0);
    await db.update(spaces).set({ deletedAt: new Date() });
    expect((await svc.readersAmong(pageId, everyone)).size).toBe(0);
    expect((await svc.readableAmong([pageId], owner)).size).toBe(0);
  });
});
