import { useSyncExternalStore, type KeyboardEvent } from 'react';
import { currentTheme, readTheme, setTheme, subscribeTheme, type ThemePref } from '../theme';
import { MoonIcon, SunIcon } from './icons';

/**
 * 테마를 고르는 두 자리 (P24_설계서_Theme FR-2704) — 위 막대의 단추(밝게↔어둡게)와 계정 메뉴의 "화면" 줄(시스템 따라·밝게·어둡게).
 * 판정·저장은 `theme.ts`가 하고 여기는 그리기만 한다. 로그인 화면에는 두지 않는다 — 고른 값을 따르기만 한다
 */

const useTheme = () => useSyncExternalStore(subscribeTheme, currentTheme);
const useThemePref = () => useSyncExternalStore(subscribeTheme, readTheme);

export function ThemeButton() {
  const dark = useTheme() === 'dark';
  const label = dark ? '밝게 보기' : '어둡게 보기';
  return (
    <button type="button" className="icon theme-button" aria-label={label} title={label} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}

const CHOICES: { pref: ThemePref; label: string }[] = [
  { pref: '', label: '시스템 따라' },
  { pref: 'light', label: '밝게' },
  { pref: 'dark', label: '어둡게' },
];

export function ThemeMenuRow() {
  const pref = useThemePref();
  // 가로로 놓인 칸이라 왼쪽·오른쪽으로도 옮긴다 — 위·아래는 메뉴가 맡는다(`DropdownMenu`)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const cells = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const at = cells.indexOf(document.activeElement as HTMLElement);
    cells[(at + (e.key === 'ArrowRight' ? 1 : cells.length - 1)) % cells.length]?.focus();
  };
  return (
    <div className="menu-theme">
      <span className="menu-theme-label" aria-hidden="true">
        화면
      </span>
      <div className="seg" role="group" aria-label="화면" onKeyDown={onKey}>
        {/* 고른 뒤에도 메뉴를 열어 둔다 — 바뀐 모습을 보고 다시 고른다 */}
        {CHOICES.map((c) => (
          <button key={c.label} type="button" role="menuitemradio" aria-checked={pref === c.pref} className="seg-btn" onClick={() => setTheme(c.pref)}>
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
