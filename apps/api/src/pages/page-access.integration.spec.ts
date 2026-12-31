import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '../auth/auth.guard';
import { pages, spaces } from '../db/schema';
import { SpacesService } from '../spaces/spaces.service';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';
import { person, teamPage } from '../test/people';
import { PageAccessService } from './page-access.service';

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
