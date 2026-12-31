import { isAdminRole, type Principal } from '@workfluence/shared';
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * **가려진 페이지를 질의에서 뺀다** (P23_설계서_Restrict D.3) — 트리·검색·라벨 찾기·휴지통·알림 제목·옮기기의 형제가 이 조각 하나를 쓴다. 받은 뒤에
 * 거르면 `limit`보다 적게 온다(FR-2603).
 *
 * 내가 목록에 없는 보기 제한에서 하위로 내려간다 — `pageAccess`가 사슬을 올라가며 보는 것과 같은 답이어야 하고, 무작위 트리로 둘을 견주는
 * `hidden-pages.integration.spec.ts`가 그것을 본다. **스페이스를 읽을 수 있는가는 보지 않는다** — 부르는 질의가 따로 건다.
 *
 * - 관리자는 빈 조각(`true`)이다. 스페이스의 주인(만든 사람·Crew의 owner)은 그 공간의 것을 빼지 않는다
 * - **지운 페이지를 거르지 않는다** — 부모와 함께 지운 페이지가 휴지통에서 드러나지 않게 지운 상위도 따라간다(D.4-2)
 * - `NOT EXISTS`로 바꾸지 않는다 — 제한이 50건일 때 검색이 두 배 걸렸다(D.3의 실측). `hidden.id`는 NULL이 될 수 없어 `NOT IN`의 함정은 없다
 * - `UNION`이라 고리가 있는 데이터에서도 끝난다
 *
 * `spaceId`를 주면 그 공간의 제한만 본다 — 한 공간의 것을 묻는 질의(트리·형제)가 쓴다
 */
export function notHidden(principal: Principal, pageId: SQLWrapper, spaceId?: string): SQL {
  if (isAdminRole(principal.role)) return sql`true`;
  return sql`${pageId} NOT IN (
    WITH RECURSIVE hidden AS (
      SELECT hp.id, hp.space_id
        FROM pages hp
        JOIN spaces hs ON hs.id = hp.space_id
       WHERE hp.restriction = 'view'
         ${spaceId ? sql`AND hp.space_id = ${spaceId}` : sql``}
         AND hs.created_by <> ${principal.id}
         AND NOT EXISTS (SELECT 1 FROM space_members hm WHERE hm.space_id = hp.space_id AND hm.user_id = ${principal.id} AND hm.role = 'owner')
         AND NOT EXISTS (SELECT 1 FROM page_restrictions hr WHERE hr.page_id = hp.id AND hr.user_id = ${principal.id})
      UNION
      SELECT hk.id, hk.space_id FROM pages hk JOIN hidden h ON hk.space_id = h.space_id AND hk.parent_id = h.id
    )
    SELECT id FROM hidden
  )`;
}

/**
 * 그 사람이 읽을 수 있고 지우지 않은 스페이스인가 — `spaceAccess.canRead`와 같은 조건이다. `spaceId`는 페이지의 `space_id` 칸이다.
 *
 * **조인하지 않고 칸 하나로 묻는다** — `notHidden`이 더해지면 계획기가 찾을 줄 수를 더 적게 어림해, 페이지마다 스페이스 전부를 견주는 조인을
 * 고른다(5만 쪽 검색이 1.2~1.3배 — NFR-260, D.3의 실측). `IS TRUE`는 계획기가 `IN`을 다시 조인으로 풀지 못하게 한다 — 빼지 않는다
 */
export function spaceReadable(principal: Principal, spaceId: SQLWrapper): SQL {
  const mine = isAdminRole(principal.role)
    ? sql``
    : sql`AND (rs.id IN (SELECT rm.space_id FROM space_members rm WHERE rm.user_id = ${principal.id}) OR (rs.kind = 'personal' AND rs.created_by = ${principal.id}))`;
  return sql`(${spaceId} IN (SELECT rs.id FROM spaces rs WHERE rs.deleted_at IS NULL ${mine})) IS TRUE`;
}
