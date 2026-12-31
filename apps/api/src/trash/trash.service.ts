import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PAGE_POSITION_GAP, PAGE_TREE_MAX_DEPTH, can, carryRestriction, isAdminRole, sameRestriction, type Principal, type TrashPageView, type TrashSpaceView } from '@workfluence/shared';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { pages, spaces, users, type PageRow, type SpaceRow } from '../db/schema';
import { notHidden } from '../pages/hidden-pages';
import { PageAccessService, inheritedFrom } from '../pages/page-access.service';
import { readRestriction, readRestrictionPeople, writeRestriction } from '../pages/restriction-rows';

/**
 * 휴지통 (P4_설계서_Admin C절, FR-510~517).
 *
 * 되살리기 권한은 **그 페이지의 쓰기 권한**을 따른다 (FR-511, `PageAccessService`). 새 판정을 만들지 않는다.
 */
@Injectable()
export class TrashService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: PageAccessService,
  ) {}

  /**
   * 지운 페이지 목록.
   *
   * **권한을 질의에서 건다** — 가져와서 거르면 `limit`이 조용히 빈다 (Phase 3 FR-403과 같은 판단).
   * 지워진 스페이스의 페이지는 넣지 않는다. 그쪽은 스페이스를 먼저 되살려야 한다.
   *
   * 페이지의 제한도 질의에서 건다 (P23 FR-2603) — 이 목록은 **되살릴 수 있는 것**이라 가려진 것뿐 아니라 편집 제한에 걸린 것도 뺀다. 보이는데
   * 누르면 403인 줄을 두지 않는다
   */
  async listPages(principal: Principal, limit: number, tx: Db = this.db): Promise<TrashPageView[]> {
    const isAdmin = can(principal, 'space.manage');
    const rows = await tx.execute<{
      id: string;
      title: string;
      space_id: string;
      space_name: string;
      deleted_at: Date;
      deleted_by_name: string | null;
    }>(sql`
      SELECT p.id, p.title, s.id AS space_id, s.name AS space_name, p.deleted_at,
             u.display_name AS deleted_by_name
        FROM pages p
        JOIN spaces s ON s.id = p.space_id AND s.deleted_at IS NULL
        LEFT JOIN space_members m ON m.space_id = s.id AND m.user_id = ${principal.id}
        LEFT JOIN users u ON u.id = p.updated_by
       WHERE p.deleted_at IS NOT NULL
         AND s.status = 'active'
         AND (${isAdmin}
              OR (s.kind = 'team' AND m.role IN ('owner','editor'))
              -- 팀 스페이스의 생성자는 Crew 행이 없어도 owner로 본다 (spaceAccess가 그렇게
              -- 판정한다). 여기만 빠지면 되살릴 수는 있는데 목록에 안 보인다 (코드 리뷰 13)
              OR (s.kind = 'team' AND s.created_by = ${principal.id})
              OR (s.kind = 'personal' AND s.created_by = ${principal.id}))
         AND ${notHidden(principal, sql`p.id`)}
         AND (${isAdminRole(principal.role)} OR p.restriction = 'none' OR m.role = 'owner' OR s.created_by = ${principal.id}
              OR EXISTS (SELECT 1 FROM page_restrictions r WHERE r.page_id = p.id AND r.user_id = ${principal.id} AND r.can_edit))
       ORDER BY p.deleted_at DESC
       LIMIT ${limit}
    `);
    return rows.rows.map((r) => ({
      id: r.id,
      title: r.title,
      spaceId: r.space_id,
      spaceName: r.space_name,
      deletedAt: new Date(r.deleted_at).toISOString(),
      deletedByName: r.deleted_by_name ?? '(알 수 없음)',
    }));
  }

  /**
   * 페이지 되살리기.
   *
   * **부모가 아직 지워져 있으면 최상위로 올린다** (FR-512). 없는 부모를 가리킨 채로 살리면
   * 트리 어디에도 안 보이는 페이지가 된다 — 되살렸는데 찾을 수 없는 상태가 가장 나쁘다.
   * **제자리가 깊이 한도를 넘게 됐어도 최상위로 올린다** (P14 병합 전 코드 리뷰 7) — 지운 뒤 부모가 더 깊이 옮겨졌을 수 있다(옮기기의 깊이
   * 판정은 지운 자식을 세지 않는다). 지운 페이지 아래에는 살아 있는 페이지가 없으므로(지우기·만들기·옮기기가 막는다) 되살린 페이지 하나만 센다.
   *
   * **맨 위로 올리면 물려받던 보기 제한을 그 페이지에 옮겨 적는다** (P23 D.4-1, FR-2610) — 상위를 떠나면 그 제한이 사라져 공간 모두에게 열린다. 옮겨
   * 적었으면 그 상위들의 id가 `carriedFrom`이다
   */
  async restorePage(id: string, principal: Principal, tx: Db = this.db): Promise<{ page: PageRow; movedToRoot: boolean; carriedFrom: string[] }> {
    // 권한 없는 사람은 줄에 서지 않는다 — 잠그기 전에 한 번, 잠근 뒤 다시 본다. 볼 수 없는 페이지도 "휴지통에서 찾을 수 없다"다 (P23 FR-2602)
    const { page: found } = await this.access.assertWrite(id, principal, tx, 'trashed');
    // 트리를 바꾸는 일은 줄을 선다 (P14 D.1 — `lockTree`). 부모를 보는 사이 누가 그 부모를 지우거나 옮기면 어긋난다. **잠근 뒤 다시 읽는다** —
    // 두 번 누르면 뒤의 것은 앞의 되살리기를 보고 404다(반영분 점검 1). 제한을 옮겨 적을 수 있으므로 Crew 변경과도 줄을 선다 — 방금 빠진 사람의
    // 줄을 되살리지 않게 (P23 D.2)
    await this.access.lockForRestriction(found.spaceId, tx);
    const { page: row, chain } = await this.access.assertWrite(id, principal, tx, 'trashed');

    let movedToRoot = false;
    if (row.parentId) {
      const parent = await tx.query.pages.findFirst({ where: and(eq(pages.id, row.parentId), isNull(pages.deletedAt)) });
      if (!parent || (await this.depthOf(tx, parent.id)) + 1 > PAGE_TREE_MAX_DEPTH) movedToRoot = true;
    }
    // 최상위로 올릴 때는 **자리도 다시 잡는다.** 예전 형제들 사이의 번호를 그대로 들고 오면
    // 최상위의 다른 페이지와 번호가 겹쳐 순서가 뒤죽박죽이 된다 — "찾을 수 있게 한다"는
    // FR-512의 취지에 어긋난다 (코드 리뷰 12)
    let position = row.position;
    if (movedToRoot) {
      const [{ maxPos }] = await tx
        .select({ maxPos: sql<number>`coalesce(max(${pages.position}), ${-PAGE_POSITION_GAP})::int` })
        .from(pages)
        .where(and(eq(pages.spaceId, row.spaceId), isNull(pages.parentId), isNull(pages.deletedAt)));
      // 맨 뒤 + 간격 — 새 페이지와 같다 (P14 D.1)
      position = maxPos + PAGE_POSITION_GAP;
    }
    const inherited = movedToRoot ? inheritedFrom(chain).map((s) => s.id) : [];
    let carriedFrom: string[] = [];
    if (inherited.length) {
      const lists = await readRestrictionPeople(tx, inherited);
      const self = await readRestriction(tx, row);
      const next = carryRestriction(self, inherited.map((p) => lists.get(p)!.map((x) => x.userId)));
      // 자기 제한이 이미 그만큼 좁으면 바뀌는 것이 없다 — 옮겨 적었다고 말하지 않는다
      if (!sameRestriction(self, next)) {
        await writeRestriction(tx, id, next, principal.id);
        carriedFrom = inherited;
      }
    }
    const [next] = await tx
      .update(pages)
      .set({ deletedAt: null, parentId: movedToRoot ? null : row.parentId, position, updatedBy: principal.id, updatedAt: new Date() })
      .where(eq(pages.id, id))
      .returning();
    return { page: next, movedToRoot, carriedFrom };
  }

  /** 그 페이지의 단수 — 맨 위가 1이다. 순환된 데이터가 있어도 한도에서 멈춘다 */
  private async depthOf(tx: Db, id: string): Promise<number> {
    let depth = 0;
    for (let cursor: string | null = id; cursor && depth <= PAGE_TREE_MAX_DEPTH; depth++) {
      const up: { parentId: string | null } | undefined = await tx.query.pages.findFirst({ columns: { parentId: true }, where: eq(pages.id, cursor) });
      cursor = up?.parentId ?? null;
    }
    return depth;
  }

  /** 지운 스페이스는 관리자와 **스페이스 관리 전체**(`space.oversee`)를 받은 사람만 본다 (FR-513 · P15 FR-1630). 안의 페이지는 보이지 않는다 */
  async listSpaces(principal: Principal, limit: number, tx: Db = this.db): Promise<TrashSpaceView[]> {
    if (!can(principal, 'space.oversee')) throw new ForbiddenException('스페이스 휴지통은 관리자와 스페이스 관리 전체를 받은 사람이 본다');
    const rows = await tx
      .select({ id: spaces.id, name: spaces.name, key: spaces.key, deletedAt: spaces.deletedAt, createdByName: users.displayName })
      .from(spaces)
      .leftJoin(users, eq(users.id, spaces.createdBy))
      .where(isNotNull(spaces.deletedAt))
      .orderBy(desc(spaces.deletedAt))
      .limit(limit);
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      deletedAt: r.deletedAt!.toISOString(),
      createdByName: r.createdByName ?? '(알 수 없음)',
    }));
  }

  async restoreSpace(id: string, principal: Principal, tx: Db = this.db): Promise<SpaceRow> {
    if (!can(principal, 'space.oversee')) throw new ForbiddenException('스페이스 되살리기는 관리자와 스페이스 관리 전체를 받은 사람이 한다');
    const row = await tx.query.spaces.findFirst({ where: and(eq(spaces.id, id), isNotNull(spaces.deletedAt)) });
    if (!row) throw new NotFoundException('휴지통에서 찾을 수 없다');
    // **안에 있던 페이지는 함께 다시 보인다.** 스페이스 삭제는 `spaces.deleted_at`만 건드리고
    // 페이지는 그대로 두기 때문이다 — 둘을 구분하는 것이 `pages.deleted_at`이다.
    // 따로 지운 페이지만 페이지 휴지통에 남는다 (코드 리뷰 5: 예전 주석은 정반대였다)
    // 휴지통에 있을 때만 — 두 번 누르면 뒤의 것은 409다(감사 `space.restore`가 두 줄 남지 않는다 — 좁은 재검토 13)
    const [next] = await tx.update(spaces).set({ deletedAt: null }).where(and(eq(spaces.id, id), isNotNull(spaces.deletedAt))).returning();
    if (!next) throw new ConflictException('그 사이 누가 이 스페이스를 되살렸다 — 다시 본다');
    return next;
  }
}
