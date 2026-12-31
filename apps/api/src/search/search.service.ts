import { Inject, Injectable } from '@nestjs/common';
import { type Principal, type SearchHit, type V1AuthorFilter } from '@workfluence/shared';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { containsPattern } from '../common/like';
import { notHidden, spaceReadable } from '../pages/hidden-pages';

/**
 * 검색 경계 (CLAUDE.md 2절 DIP — **교체 가능 4축의 하나**).
 *
 * 지금 구현은 PostgreSQL 하나뿐이지만, 상위(컨트롤러)는 이 토큰에만 의존한다.
 * pg_bigm이나 외부 검색엔진으로 갈아 끼울 때 호출부를 고치지 않기 위해서다.
 */
export const SEARCH = Symbol('SEARCH');

export interface SearchProvider {
  search(principal: Principal, q: string, limit: number, spaceId?: string, by?: V1AuthorFilter): Promise<SearchHit[]>;
}

/**
 * PostgreSQL 구현 (P3_설계서_Content 2절, FR-400~409).
 *
 * **권한을 질의에서 건다** (FR-403) — 스페이스도, 페이지의 보기 제한(`notHidden`, P23 D.3)도. 가져와서 거르면 `limit`이 조용히 빈다 — Phase 2의 스페이스
 * 목록이 그 실수를 했다(자체 점검 #4-b). 볼 수 없는 것은 **애초에 세어지지도 않아야 한다.**
 *
 * 돌려줄 줄을 **먼저 고르고** 스페이스 이름과 발췌를 붙인다 — 발췌는 본문을 다시 훑어, 찾은 줄마다 만들면 버릴 것에 시간을 쓴다.
 */
@Injectable()
export class SearchService implements SearchProvider {
  constructor(@Inject(DB) private readonly db: Db) {}

  async search(principal: Principal, q: string, limit: number, spaceId?: string, by: V1AuthorFilter = {}): Promise<SearchHit[]> {
    // `%`와 `_`를 풀어 둔다 — 그대로 두면 `q=%` 한 글자가 **볼 수 있는 전부**를 돌려준다 (P3 자체 점검 #12, `containsPattern`)
    const like = containsPattern(q);

    const rows = await this.db.execute<{
      page_id: string;
      space_id: string;
      space_name: string;
      title: string;
      snippet: string;
      updated_at: Date;
    }>(sql`
      SELECT p.id AS page_id,
             s.id AS space_id,
             s.name AS space_name,
             p.title,
             -- 찾은 자리 앞뒤를 잘라 보여 준다. 없으면 앞부분
             CASE WHEN position(lower(${q}) in lower(p.search_text)) > 0
                  THEN substring(p.search_text
                                 from greatest(position(lower(${q}) in lower(p.search_text)) - 30, 1)
                                 for 120)
                  ELSE substring(p.search_text from 1 for 120) END AS snippet,
             p.updated_at
        FROM (
          SELECT p.id, p.space_id, p.title, p.search_text, p.updated_at
            FROM pages p
           WHERE p.deleted_at IS NULL
             AND ${spaceReadable(principal, sql`p.space_id`)}
             AND ${notHidden(principal, sql`p.id`, spaceId)}
             ${spaceId ? sql`AND p.space_id = ${spaceId}` : sql``}
             ${by.createdBy ? sql`AND p.created_by = ${by.createdBy}` : sql``}
             ${by.updatedBy ? sql`AND p.updated_by = ${by.updatedBy}` : sql``}
             AND (p.title ILIKE ${like} OR p.search_text ILIKE ${like})
           ORDER BY p.updated_at DESC
           LIMIT ${limit}
        ) p
        JOIN spaces s ON s.id = p.space_id
       ORDER BY p.updated_at DESC
    `);

    return rows.rows.map((r) => ({
      pageId: r.page_id,
      spaceId: r.space_id,
      spaceName: r.space_name,
      title: r.title,
      snippet: r.snippet ?? '',
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }
}
