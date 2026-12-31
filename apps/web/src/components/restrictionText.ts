import type { PageRestriction, RestrictionSource } from '@workfluence/shared';

/** 페이지 제한을 말하는 글 (P23_설계서_Restrict E절, FR-2609) — 보기 화면·트리·대화상자가 같은 말을 쓴다 */

/** 직접 건 자물쇠의 이름. 걸지 않았으면 `null` */
export function ownLockName(restriction: PageRestriction): string | null {
  return restriction === 'view' ? '보기 제한' : restriction === 'edit' ? '편집 제한' : null;
}

/** 페이지 제목 옆 자물쇠의 이름 — 직접 건 것이 먼저다. 자물쇠가 없으면 `null` */
export function pageLockName(page: { restriction: PageRestriction; inheritedFrom: readonly RestrictionSource[] }): string | null {
  return ownLockName(page.restriction) ?? (page.inheritedFrom.length > 0 ? '물려받은 보기 제한' : null);
}

/** 트리 줄의 자물쇠 이름 — `inherited`는 보기 제한을 건 가장 가까운 상위의 제목이다 */
export function treeLockName(restriction: PageRestriction, inherited: string | null): string | null {
  return ownLockName(restriction) ?? (inherited === null ? null : `상위 페이지 ‘${inherited}’에서 물려받은 보기 제한`);
}

/** "상위 페이지 ‘가’, ‘나’의 제한을 물려받았다." — 물려받은 것이 없으면 `null` */
export function inheritedText(from: readonly RestrictionSource[]): string | null {
  return from.length === 0 ? null : `상위 페이지 ${from.map((s) => `‘${s.title}’`).join(', ')}의 제한을 물려받았다.`;
}
