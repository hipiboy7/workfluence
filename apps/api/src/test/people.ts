import type { PageRestriction, Role } from '@workfluence/shared';
import { eq } from 'drizzle-orm';
import { toSessionUser, type SessionUser } from '../auth/auth.guard';
import { pages, users } from '../db/schema';
import { writeRestriction } from '../pages/restriction-rows';
import { SpacesService } from '../spaces/spaces.service';
import type { UserLookup } from '../v1/user-ref';
import type { TestDb } from './db';

/** 공개 API가 사람을 아이디·id로 찾는 면 — `UsersService`와 같은 질의 (F-023) */
export const userLookup = (db: TestDb): UserLookup => ({
  findById: (id) => db.query.users.findFirst({ where: eq(users.id, id) }),
  findByUsername: (username) => db.query.users.findFirst({ where: eq(users.username, username) }),
});

/** 유스케이스 시험의 사람 — 실제 사용자 행을 넣고 가드가 만드는 것과 같은 요청의 사용자를 돌려준다 (`toSessionUser`) */
export async function person(db: TestDb, username: string, role: Role = 'member', over: Partial<typeof users.$inferInsert> = {}): Promise<SessionUser> {
  const [u] = await db.insert(users).values({ username, displayName: username, passwordHash: 'x', role, status: 'active', ...over }).returning();
  return toSessionUser(u!);
}

/** 팀 스페이스 하나와 그 안의 페이지 하나 — `me`가 주인이다 */
export async function teamPage(db: TestDb, spaces: { create: SpacesService['create'] }, me: SessionUser, title = 'T'): Promise<{ spaceId: string; pageId: string }> {
  const sp = await spaces.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, me);
  const [p] = await db
    .insert(pages)
    .values({ spaceId: sp.id, parentId: null, title, position: 0, currentVersionNo: 1, searchText: '', createdBy: me.id, updatedBy: me.id })
    .returning();
  return { spaceId: sp.id, pageId: p!.id };
}

/** 페이지 제한을 걸어 둔다 — 판정 없이 행만 쓴다 (P23). `edit`에 든 사람이 고칠 사람, `view`에 든 사람은 보기만 한다 */
export async function restrict(db: TestDb, pageId: string, level: PageRestriction, by: { id: string }, who: { edit?: { id: string }[]; view?: { id: string }[] } = {}): Promise<void> {
  const people = [...(who.edit ?? []).map((u) => ({ userId: u.id, canEdit: true })), ...(who.view ?? []).map((u) => ({ userId: u.id, canEdit: false }))];
  await db.transaction((tx) => writeRestriction(tx, pageId, { level, people }, by.id));
}

/** 페이지 한 줄 — 버전 없이. 트리의 모양만 볼 때 쓴다 */
export async function barePage(db: TestDb, spaceId: string, me: SessionUser, title: string, parentId: string | null = null, over: Partial<typeof pages.$inferInsert> = {}): Promise<string> {
  const [p] = await db
    .insert(pages)
    .values({ spaceId, parentId, title, position: 0, currentVersionNo: 1, searchText: '', createdBy: me.id, updatedBy: me.id, ...over })
    .returning();
  return p!.id;
}
