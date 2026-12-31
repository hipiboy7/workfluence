import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { type LabelView, type Principal, type SearchHit, type V1AuthorFilter } from '@workfluence/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { byName } from '../db/order';
import { labels, pageLabels } from '../db/schema';
import { notHidden, spaceReadable } from '../pages/hidden-pages';
import { PageAccessService } from '../pages/page-access.service';

/**
 * 라벨 (P4_설계서_Admin C절, FR-533~536).
 *
 * Phase 3이 테이블만 만들고 호출부를 두지 않았다 — 보류 10("호출자 없는 코드의 커버리지는
 * 품질 근거가 아니다")의 대상이었다. 여기서 호출부가 붙으면서 그 항목이 닫힌다.
 *
 * 권한은 **그 페이지의 판정**을 따른다 (FR-535, `PageAccessService`). 라벨 자체에는 권한이 없다.
 */
@Injectable()
export class LabelsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: PageAccessService,
  ) {}

  /** 라벨 이름은 유일하다 (FR-425). 같은 이름을 다시 붙이면 **새로 만들지 않고 그것을 쓴다** */
  private async ensure(name: string, tx: Db): Promise<{ id: string; name: string }> {
    const normalized = name.trim().toLowerCase();
    if (!normalized) throw new BadRequestException('라벨 이름이 비어 있다');
    // **upsert로 한 번에 한다.** 찾고-없으면-넣기는 두 사람이 같은 새 라벨을 동시에 붙일 때
    // 한쪽이 unique 위반으로 죽는다 — 흔한 일은 아니지만 이유 없이 실패할 자리다
    const [row] = await tx
      .insert(labels)
      .values({ name: normalized })
      .onConflictDoUpdate({ target: labels.name, set: { name: normalized } })
      .returning();
    return { id: row.id, name: row.name };
  }

  async forPage(pageId: string, principal: Principal, tx: Db = this.db): Promise<LabelView[]> {
    await this.access.context(pageId, principal, tx); // 못 보면 404
    const rows = await tx
      .select({ id: labels.id, name: labels.name })
      .from(pageLabels)
      .innerJoin(labels, eq(labels.id, pageLabels.labelId))
      .where(eq(pageLabels.pageId, pageId))
      .orderBy(byName(labels.name));
    return rows;
  }

  async attach(pageId: string, name: string, principal: Principal, tx: Db = this.db): Promise<LabelView> {
    return this.change(pageId, principal, tx, async (t) => {
      const label = await this.ensure(name, t);
      // 이미 붙어 있으면 조용히 넘어간다 — 두 번 눌렀다고 오류를 보일 일이 아니다
      await t.insert(pageLabels).values({ pageId, labelId: label.id }).onConflictDoNothing();
      return label;
    });
  }

  async detach(pageId: string, labelId: string, principal: Principal, tx: Db = this.db): Promise<void> {
    await this.change(pageId, principal, tx, async (t) => {
      await t.delete(pageLabels).where(and(eq(pageLabels.pageId, pageId), eq(pageLabels.labelId, labelId)));
      // **쓰는 곳이 없어진 라벨은 지운다.** 안 그러면 자동완성 목록이 쓰레기로 찬다
      const [{ n }] = await t
        .select({ n: sql<number>`count(*)::int` })
        .from(pageLabels)
        .where(eq(pageLabels.labelId, labelId));
      if (n === 0) await t.delete(labels).where(eq(labels.id, labelId));
    });
  }

  /** 판정하고, 페이지 행을 잠근 뒤 다시 판정하고 쓴다 (P23 D.2) */
  private async change<T>(pageId: string, principal: Principal, tx: Db, write: (t: Db) => Promise<T>): Promise<T> {
    const judge = (t: Db) => this.access.assertWrite(pageId, principal, t);
    await judge(tx);
    return this.access.locked(pageId, tx, judge, (_, t) => write(t));
  }

  /** 라벨로 페이지 찾기 (FR-534). **권한을 질의에서 건다** — 검색과 같은 판단이다 */
  async findPages(name: string, principal: Principal, limit: number, tx: Db = this.db, by: V1AuthorFilter = {}): Promise<SearchHit[]> {
    const rows = await tx.execute<{ page_id: string; space_id: string; space_name: string; title: string; updated_at: Date }>(sql`
      SELECT p.id AS page_id, s.id AS space_id, s.name AS space_name, p.title, p.updated_at
        FROM page_labels pl
        JOIN labels l ON l.id = pl.label_id AND l.name = ${name.trim().toLowerCase()}
        JOIN pages p ON p.id = pl.page_id AND p.deleted_at IS NULL
        JOIN spaces s ON s.id = p.space_id AND s.deleted_at IS NULL
       WHERE ${spaceReadable(principal, sql`p.space_id`)}
         AND ${notHidden(principal, sql`p.id`)}
         ${by.createdBy ? sql`AND p.created_by = ${by.createdBy}` : sql``}
         ${by.updatedBy ? sql`AND p.updated_by = ${by.updatedBy}` : sql``}
       ORDER BY p.updated_at DESC
       LIMIT ${limit}
    `);
    return rows.rows.map((r) => ({
      pageId: r.page_id,
      spaceId: r.space_id,
      spaceName: r.space_name,
      title: r.title,
      snippet: '',
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  /** 자동완성용 전체 목록. 라벨 이름 자체는 비밀이 아니다 — 어느 페이지에 붙었는지가 비밀이다 */
  async all(limit: number, tx: Db = this.db): Promise<LabelView[]> {
    return tx.select({ id: labels.id, name: labels.name }).from(labels).orderBy(byName(labels.name)).limit(limit);
  }
}
