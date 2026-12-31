/**
 * 사람별 색 열 개 (P24_설계서_Theme FR-2708) — `styles.css`의 `--tone-0`~`--tone-9`와 같은 값이다(`styles.spec.ts`가 견준다).
 *
 * 편집 커서는 **색을 값으로** 다른 사람에게 보내므로 토큰 이름을 쓸 수 없다 — 받는 서버(`presence.ts`)와 캐럿은 `#rrggbb`만 받는다.
 * 어느 색이든 흰 이름표 글이 4.5:1을 넘는다
 */
export const TONES = ['#2458d3', '#c0392b', '#1a7f4b', '#a15c00', '#6f3fc4', '#c2317f', '#0b7a8a', '#b8500b', '#6f6b63', '#4f7a10'] as const;
