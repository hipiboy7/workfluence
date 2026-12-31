/**
 * 밝게·어둡게 (P24_설계서_Theme FR-2703). 고른 값은 `''`(시스템 따라)·`light`·`dark` 셋이고, 화면에는 늘 `<html data-theme="light|dark">`
 * **둘 중 하나**가 붙는다. 고른 값은 이 브라우저에만 둔다(`wf:theme`) — 서버에 저장하지 않는다.
 *
 * React 밖에 둔다 — 화면 부품을 그리기 전에 붙여야 하고(`themeStart.ts`), 화면 부품은 `subscribeTheme`로 따라온다.
 */
export type Theme = 'light' | 'dark';
/** `''`은 시스템 따라 */
export type ThemePref = '' | Theme;

export const THEME_KEY = 'wf:theme';
/** 붙은 테마가 바뀌면 `window`에 낸다 — `detail: { theme }`. 끼운 화면처럼 이 문서의 CSS를 함께 쓰지 못하는 쪽이 듣는다 */
export const THEME_EVENT = 'wf:theme-change';
const DARK_QUERY = '(prefers-color-scheme: dark)';

const toPref = (v: string | null): ThemePref => (v === 'light' || v === 'dark' ? v : '');

/** 저장소를 쓸 수 없을 때(막은 정책) 이 화면에서만 기억하는 값 — 누른 것이 먹지 않는 것보다 낫다 */
let unsaved: ThemePref | null = null;
const listeners = new Set<() => void>();
const announce = () => listeners.forEach((f) => f());

/** 고른 값. 없거나 모르는 값이면 시스템 따라 */
export function readTheme(): ThemePref {
  if (unsaved !== null) return unsaved;
  try {
    return toPref(window.localStorage.getItem(THEME_KEY));
  } catch {
    return '';
  }
}

/** 고른 값과 시스템 설정으로 붙일 테마를 정한다 */
export function resolveTheme(pref: ThemePref, systemDark: boolean): Theme {
  return pref || (systemDark ? 'dark' : 'light');
}

const systemDark = (): boolean => window.matchMedia?.(DARK_QUERY).matches ?? false;

/** 지금 붙어 있어야 하는 테마 */
export const currentTheme = (): Theme => resolveTheme(readTheme(), systemDark());

/** `<html>`에 붙인다. 붙어 있던 것과 다를 때만 알린다 */
export function applyTheme(theme: Theme = currentTheme()): void {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  root.dataset.theme = theme;
  window.dispatchEvent(new CustomEvent<{ theme: Theme }>(THEME_EVENT, { detail: { theme } }));
}

/** 고른다 — 저장하고 곧바로 붙인다. 시스템 따라는 저장한 값을 지운다 */
export function setTheme(pref: ThemePref): void {
  try {
    if (pref) window.localStorage.setItem(THEME_KEY, pref);
    else window.localStorage.removeItem(THEME_KEY);
    unsaved = null;
  } catch {
    unsaved = pref;
  }
  applyTheme();
  announce();
}

/** 고른 값이나 붙은 테마가 바뀌면 부른다 */
export function subscribeTheme(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** 화면 부품을 그리기 전에 붙이고, 시스템 설정과 다른 탭을 따라간다. 돌려주는 함수로 그만 따라간다 */
export function startTheme(): () => void {
  const sync = () => {
    applyTheme();
    announce();
  };
  // 시스템 따라가 아니면 고른 값이 그대로라 아무것도 바뀌지 않는다
  const media = window.matchMedia?.(DARK_QUERY);
  // `key`가 null이면 다른 탭이 저장소를 통째로 비웠다
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY || e.key === null) sync();
  };
  media?.addEventListener('change', sync);
  window.addEventListener('storage', onStorage);
  applyTheme();
  return () => {
    media?.removeEventListener('change', sync);
    window.removeEventListener('storage', onStorage);
  };
}
