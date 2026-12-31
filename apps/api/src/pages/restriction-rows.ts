import type { PageRestriction, RestrictionPerson, RestrictionState } from '@workfluence/shared';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../db/db.module';
import { pageRestrictions, pages, type PageRow } from '../db/schema';

/**
 * 제한의 행을 읽고 쓰는 곳 하나 (P23_설계서_Restrict C.1). **판정하지 않는다** — 걸기(`PageRestrictionService`)와 되살리기(`TrashService`)가 판정하고
 * 잠근 뒤 부른다. 단계(`pages.restriction`)와 사람(`page_restrictions`)이 어긋나지 않게 늘 함께 쓴다
 */

/** 페이지마다의 목록. 없는 페이지는 빈 목록이다 */
export async function readRestrictionPeople(tx: Db, pageIds: readonly string[]): Promise<Map<string, RestrictionPerson[]>> {
  const out = new Map<string, RestrictionPerson[]>(pageIds.map((id) => [id, []]));
  if (!pageIds.length) return out;
  const rows = await tx
    .select({ pageId: pageRestrictions.pageId, userId: pageRestrictions.userId, canEdit: pageRestrictions.canEdit })
    .from(pageRestrictions)
    .where(inArray(pageRestrictions.pageId, [...pageIds]))
    .orderBy(pageRestrictions.userId);
  for (const r of rows) out.get(r.pageId)!.push({ userId: r.userId, canEdit: r.canEdit });
  return out;
}

export async function readRestriction(tx: Db, page: PageRow): Promise<RestrictionState> {
  return { level: page.restriction as PageRestriction, people: (await readRestrictionPeople(tx, [page.id])).get(page.id)! };
}

/**
 * 단계와 목록을 통째로 바꾼다. **단계가 같아도 페이지 행을 쓴다** — 목록만 바뀌어도 저장(페이지 행을 `FOR UPDATE`로 잡고 다시 판정한다)과 줄을 서게.
 * 고친 때와 고친 사람은 그대로 둔다 — 내용이 바뀐 것이 아니다(누가 걸었는지는 감사가 말한다). 남아 있던 사람의 넣은 사람·시각도 그대로다
 */
export async function writeRestriction(tx: Db, pageId: string, next: RestrictionState, actorId: string): Promise<void> {
  await tx.update(pages).set({ restriction: next.level }).where(eq(pages.id, pageId));
  const keep = next.people.map((p) => p.userId);
  await tx.delete(pageRestrictions).where(and(eq(pageRestrictions.pageId, pageId), keep.length ? notInArray(pageRestrictions.userId, keep) : undefined));
  if (!keep.length) return;
  await tx
    .insert(pageRestrictions)
    .values(next.people.map((p) => ({ pageId, userId: p.userId, canEdit: p.canEdit, addedBy: actorId })))
    .onConflictDoUpdate({ target: [pageRestrictions.pageId, pageRestrictions.userId], set: { canEdit: sql`excluded.can_edit` } });
}
