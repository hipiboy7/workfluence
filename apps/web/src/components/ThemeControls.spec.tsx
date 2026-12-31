// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setTheme, startTheme, THEME_EVENT } from '../theme';
import { DropdownMenu } from './DropdownMenu';
import { ThemeButton, ThemeMenuRow } from './ThemeControls';

/** 컴포넌트 시험 — 테마를 고르는 두 자리 (P24_설계서_Theme FR-2704): `data-theme`이 바뀌고, `wf:theme`이 적히고, `wf:theme-change`가 난다 */

let stop: () => void;
let events: string[];
const onTheme = (e: Event) => events.push((e as CustomEvent<{ theme: string }>).detail.theme);
const state = () => [document.documentElement.dataset.theme, window.localStorage.getItem('wf:theme')];

beforeEach(() => {
  window.localStorage.clear();
  setTheme('');
  stop = startTheme();
  events = [];
  window.addEventListener(THEME_EVENT, onTheme);
});
afterEach(() => {
  cleanup();
  stop();
  window.removeEventListener(THEME_EVENT, onTheme);
});

const renderBoth = () =>
  render(
    <>
      <ThemeButton />
      <DropdownMenu className="account-menu" triggerClassName="account-trigger" triggerContent="계정" menuId="m" menuLabel="계정 메뉴">
        {() => (
          <>
            <button type="button" role="menuitem">
              API 토큰
            </button>
            <ThemeMenuRow />
            <button type="button" role="menuitem">
              로그아웃
            </button>
          </>
        )}
      </DropdownMenu>
    </>,
  );

describe('위 막대의 단추', () => {
  it('**누르면 밝게↔어둡게** — 이름은 누르면 될 일을 말한다', () => {
    renderBoth();
    fireEvent.click(screen.getByRole('button', { name: '어둡게 보기' }));
    expect(state()).toEqual(['dark', 'dark']);
    fireEvent.click(screen.getByRole('button', { name: '밝게 보기' }));
    expect(state()).toEqual(['light', 'light']);
    expect(events).toEqual(['dark', 'light']);
  });
});

describe('계정 메뉴의 화면 줄', () => {
  it('**세 칸 가운데 하나가 골라져 있고**, 고르면 단추까지 함께 바뀐다. 메뉴는 열어 둔다', () => {
    renderBoth();
    fireEvent.click(screen.getByRole('button', { name: '계정' }));
    const group = within(screen.getByRole('menu')).getByRole('group', { name: '화면' });
    const checked = () => within(group).getAllByRole('menuitemradio', { checked: true }).map((b) => b.textContent);
    expect(checked()).toEqual(['시스템 따라']);
    fireEvent.click(within(group).getByRole('menuitemradio', { name: '어둡게' }));
    expect(state()).toEqual(['dark', 'dark']);
    expect(checked()).toEqual(['어둡게']);
    expect(screen.getByRole('button', { name: '밝게 보기' })).toBeTruthy();
    fireEvent.click(within(group).getByRole('menuitemradio', { name: '시스템 따라' }));
    expect(state()).toEqual(['light', null]);
    expect(events).toEqual(['dark', 'light']);
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('**키보드로 닿는다** — 위·아래는 메뉴 항목을 이어 가고 왼쪽·오른쪽은 칸 안에서 돈다', async () => {
    renderBoth();
    const trigger = screen.getByRole('button', { name: '계정' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const at = () => document.activeElement?.textContent;
    await waitFor(() => expect(at()).toBe('API 토큰'));
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press('ArrowDown');
    expect(at()).toBe('시스템 따라');
    press('ArrowRight');
    expect(at()).toBe('밝게');
    press('ArrowLeft');
    press('ArrowLeft');
    expect(at()).toBe('어둡게');
    press('ArrowDown');
    expect(at()).toBe('로그아웃');
  });
});
