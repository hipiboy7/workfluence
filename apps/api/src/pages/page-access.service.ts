import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { pageAccess, type PageAccess, type PageRestriction, type PageRestrictionLink, type Principal, type RestrictionSource, type SpaceKind } from '@workfluence/shared';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { pageRestrictions, pages, type PageRow, type SpaceRow } from '../db/schema';
import { SpacesService, type SpaceContext } from '../spaces/spaces.service';
import { notHidden, spaceReadable } from './hidden-pages';
import { lockTree } from './tree-lock';

/** 사슬의 한 칸 — 판정에 드는 것과, 어느 페이지인지 */
export type PageChainLink = PageRestrictionLink & RestrictionSource;

/** `chain`은 자기(`chain[0]`)부터 뿌리까지다. 휴지통의 페이지면 지운 상위도 든다 */
export type PageContext = { page: PageRow; space: SpaceRow; access: PageAccess; chain: PageChainLink[] };

/** 살아 있는 페이지인가 휴지통의 페이지인가 — 되살리기만 `trashed`로 묻는다 */
export type PageState = 'live' | 'trashed';

/** 없는 페이지와 볼 수 없는 페이지가 함께 쓰는 말 (P23 FR-2602) — 갈라 말하면 아는 id가 살아 있는지를 알려 준다 */
const NOT_FOUND: Readonly<Record<PageState, string>> = { live: '페이지를 찾을 수 없다', trashed: '휴지통에서 찾을 수 없다' };

const SPACE_READ_ONLY = '이 스페이스에 쓸 권한이 없다';
/** 공간에는 쓸 수 있는데 이 페이지만 못 고치는 사람에게 — 공간의 말로 답하면 권한을 잃은 줄 안다 (FR-2606) */
export const EDIT_RESTRICTED = '이 페이지는 고칠 사람이 정해져 있다 — 페이지 제한의 목록에 든 사람만 고친다';

/** 쓰지 못하는 까닭 — 댓글은 달 수 있으면(공간에 쓸 수 있으면) 막은 것은 이 페이지의 제한이다 */
export function writeProblem(access: PageAccess): string {
  return access.canComment ? EDIT_RESTRICTED : SPACE_READ_ONLY;
}

/** 물려받는 보기 제한 — 가까운 상위부터 (P23 D.2) */
export function inheritedFrom(chain: readonly PageChainLink[]): RestrictionSource[] {
  return chain.slice(1).flatMap((c) => (c.restriction === 'view' ? [{ id: c.id, title: c.title }] : []));
}

/**
 * **페이지를 다루는 길의 창구 하나** (P23_설계서_Restrict D.1). B등급 — 실제 PostgreSQL로 통합 테스트한다.
 *
 * 페이지 id를 받는 곳은 모두 여기를 지난다 — `SpacesService.context`·`assertWrite`를 페이지의 스페이스로 직접 부르면 페이지의 제한을 보지 않는다.
 * `page-access.spec.ts`가 그런 줄이 남아 있으면 실패한다. 판정은 `shared`의 `pageAccess`가 하고 여기는 데이터를 모은다.
 *
 * `PagesService`와 따로 둔다 — 첨부·댓글·라벨·휴지통이 `PagesService`를 끌어오지 않게.
 */
@Injectable()
export class PageAccessService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly spaces: SpacesService,
  ) {}

  /** 읽을 수 있는 페이지. **없거나 볼 수 없으면 `null`이다** — 둘을 가리지 않는다. DB 오류는 그대로 던진다 */
  async find(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live'): Promise<PageContext | null> {
    const page = await tx.query.pages.findFirst({
      where: and(eq(pages.id, pageId), state === 'live' ? isNull(pages.deletedAt) : isNotNull(pages.deletedAt)),
    });
    if (!page) return null;
    const ctx = await this.space(page.spaceId, principal, tx);
    if (!ctx) return null;
    const chain = await this.chain(page.id, principal.id, tx);
    const access = pageAccess(principal, { kind: ctx.space.kind as SpaceKind, access: ctx.access }, chain);
    return access.canRead ? { page, space: ctx.space, access, chain } : null;
  }

  /**
   * 읽을 수 없으면 404. `missing`은 **페이지가 아니라 그것에 달린 것을 물었을 때**의 말이다 — 첨부·댓글의 id로 물었는데 "페이지를 찾을 수 없다"로
   * 답하면 그 id가 살아 있다는 뜻이 된다 (FR-2602)
   */
  async context(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live', missing: string = NOT_FOUND[state]): Promise<PageContext> {
    const ctx = await this.find(pageId, principal, tx, state);
    if (!ctx) throw new NotFoundException(missing);
    return ctx;
  }

  /** 본문·제목·자리·지우기·라벨·첨부를 바꾸기 전에 본다. 읽을 수 없으면 404, 읽기만 되면 403 */
  async assertWrite(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live', missing?: string): Promise<PageContext> {
    const ctx = await this.context(pageId, principal, tx, state, missing);
    if (!ctx.access.canWrite) throw new ForbiddenException(writeProblem(ctx.access));
    return ctx;
  }

  /** 댓글을 쓰고 고치고 지우기 전에 본다 — 편집 제한은 댓글을 막지 않는다 (P23 쟁점 5) */
  async assertComment(pageId: string, principal: Principal, tx: Db = this.db, missing?: string): Promise<PageContext> {
    const ctx = await this.context(pageId, principal, tx, 'live', missing);
    if (!ctx.access.canComment) throw new ForbiddenException(SPACE_READ_ONLY);
    return ctx;
  }

  /**
   * **페이지 행을 잠그고 다시 판정한 뒤 쓴다** (P23 D.2) — 페이지에 달린 것(라벨·첨부·댓글)을 바꾸는 길이 쓴다. 제한을 거는 쪽도 이 행을 쓰므로 줄을
   * 선다. 부르는 쪽은 잠그기 전에도 한 번 판정한다 — 권한 없는 사람은 줄에 서지 않는다.
   *
   * - 순서는 트리 → 공간 행 → **페이지 행**이다. 여기서 페이지 행만 잡고, `write`는 트리나 공간 행을 잠그지 않는다 — 물리지 않게
   * - `FOR NO KEY UPDATE`이고 늘 트랜잭션 안이다 — 까닭은 `SpacesService`의 `manageMembers`와 같다
   */
  async locked<T>(pageId: string, tx: Db, judge: (t: Db) => Promise<PageContext>, write: (ctx: PageContext, t: Db) => Promise<T>): Promise<T> {
    return tx.transaction(async (t) => {
      await t.select({ id: pages.id }).from(pages).where(eq(pages.id, pageId)).for('no key update');
      return write(await judge(t), t);
    });
  }

  /** 볼 수 없거나 지운 스페이스의 404를 `null`로 바꾼다 — 스페이스의 말로 답하면 그 페이지가 있다는 뜻이 된다 (보류 34) */
  private async space(spaceId: string, principal: Principal, tx: Db): Promise<SpaceContext | null> {
    try {
      return await this.spaces.context(spaceId, principal, tx);
    } catch (e) {
      if (e instanceof NotFoundException) return null;
      throw e;
    }
  }

  /**
   * 자기부터 뿌리까지의 제한과, 목록마다의 나의 줄. **지운 상위도 따라간다** — 살아 있는 상위만 보면 부모와 함께 지운 페이지가 휴지통에서 드러난다
   * (D.4-2). 살아 있는 페이지의 상위는 늘 살아 있다(지우기가 막는다). 깊이로 자르지 않는다 — 지운 가지는 상위가 옮겨져 트리 한도보다 깊을 수 있고,
   * 잘린 사슬은 위의 제한을 조용히 놓친다. 고리가 있는 데이터는 `CYCLE`이 멈춘다
   */
  private async chain(pageId: string, userId: string | null, tx: Db): Promise<PageChainLink[]> {
    const { rows } = await tx.execute<{ id: string; title: string; restriction: PageRestriction; can_edit: boolean | null }>(sql`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, title, restriction, 0 AS depth FROM pages WHERE id = ${pageId}
        UNION ALL
        SELECT p.id, p.parent_id, p.title, p.restriction, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id
      ) CYCLE id SET looped USING path
      SELECT up.id, up.title, up.restriction, r.can_edit
        FROM up
        LEFT JOIN page_restrictions r ON r.page_id = up.id AND r.user_id = ${userId}
       WHERE NOT up.looped
       ORDER BY up.depth
    `);
    return rows.map((r) => ({ id: r.id, title: r.title, restriction: r.restriction, mine: r.can_edit === null ? null : r.can_edit ? 'edit' : 'view' }));
  }

  /**
   * 제한을 쓰기 전에 잡는 잠금 둘 — **트리 먼저, 공간 행 다음**이다 (D.2). 트리는 옮기기·지우기와, 공간 행은 Crew 변경과 줄을 세운다. Crew 변경은 트리
   * 잠금을 잡지 않아 서로 물리지 않는다. 부른 쪽이 잠근 뒤 다시 판정한다
   */
  async lockForRestriction(spaceId: string, tx: Db): Promise<void> {
    await lockTree(tx, spaceId);
    await this.spaces.lockRow(spaceId, tx);
  }

  /** 자기와 하위 모두의 id — 제한이나 자리가 바뀌면 열린 편집 연결을 다시 볼 페이지들이다. 판정하지 않는다 */
  async withDescendants(pageId: string, tx: Db = this.db): Promise<string[]> {
    const { rows } = await tx.execute<{ id: string }>(sql`
      WITH RECURSIVE down AS (
        SELECT id FROM pages WHERE id = ${pageId}
        UNION
        SELECT p.id FROM pages p JOIN down d ON p.parent_id = d.id
      )
      SELECT id FROM down
    `);
    return rows.map((r) => r.id);
  }

  /**
   * 여럿 가운데 이 페이지를 **읽을 수 있는 사람들의 id** — 멘션 받는 사람 (FR-2604). 사슬은 한 번만 읽고 나의 줄만 사람마다 본다. 없거나 지운
   * 페이지·스페이스면 비어 있다
   */
  async readersAmong(pageId: string, principals: readonly Principal[], tx: Db = this.db): Promise<Set<string>> {
    const page = await tx.query.pages.findFirst({ where: and(eq(pages.id, pageId), isNull(pages.deletedAt)) });
    if (!page || !principals.length) return new Set();
    const space = await this.spaces.accessFor(page.spaceId, principals, tx);
    if (!space) return new Set();
    const chain = await this.chain(pageId, null, tx);
    const ids = principals.map((p) => p.id);
    const lines = await tx
      .select({ pageId: pageRestrictions.pageId, userId: pageRestrictions.userId, canEdit: pageRestrictions.canEdit })
      .from(pageRestrictions)
      .where(and(inArray(pageRestrictions.pageId, chain.map((c) => c.id)), inArray(pageRestrictions.userId, ids)));
    const mine = new Map(lines.map((l) => [`${l.pageId} ${l.userId}`, l.canEdit ? ('edit' as const) : ('view' as const)]));
    return new Set(
      ids.filter((id, i) => {
        const links = chain.map((c) => ({ restriction: c.restriction, mine: mine.get(`${c.id} ${id}`) ?? null }));
        return pageAccess(principals[i], { kind: space.kind, access: space.access.get(id)! }, links).canRead;
      }),
    );
  }

  /** 여러 페이지 가운데 이 사람이 **지금 읽을 수 있는 것의 id** — 알림 제목 (FR-2603). 목록 질의와 같은 조각이라 줄마다 판정하지 않는다 */
  async readableAmong(pageIds: readonly string[], principal: Principal, tx: Db = this.db): Promise<Set<string>> {
    if (!pageIds.length) return new Set();
    const { rows } = await tx.execute<{ id: string }>(sql`
      SELECT p.id
        FROM pages p
       WHERE p.id IN ${[...new Set(pageIds)]}
         AND p.deleted_at IS NULL
         AND ${spaceReadable(principal, sql`p.space_id`)}
         AND ${notHidden(principal, sql`p.id`)}
    `);
    return new Set(rows.map((r) => r.id));
  }
}
