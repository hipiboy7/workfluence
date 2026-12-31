// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 테마의 판정·저장·따라가기 (P24_설계서_Theme FR-2703). 모듈이 "저장하지 못한 값"을 들고 있어 시험마다 새로 읽는다
 */
let mod: typeof import('./theme');
let media: EventTarget & { matches: boolean };
let stop: () => void = () => undefined;
let events: string[];
const onTheme = (e: Event) => events.push((e as CustomEvent<{ theme: string }>).detail.theme);
const shown = () => document.documentElement.dataset.theme;
const system = (dark: boolean) => {
  media.matches = dark;
  media.dispatchEvent(new Event('change'));
};
/** 다른 탭이 바꾼 것 — 저장소는 이미 바뀌어 있고 이 탭에는 `storage`만 온다 */
const otherTab = (value: string | null) => {
  if (value === null) window.localStorage.removeItem('wf:theme');
  else window.localStorage.setItem('wf:theme', value);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'wf:theme' }));
};

beforeEach(async () => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  media = Object.assign(new EventTarget(), { matches: false });
  window.matchMedia = vi.fn(() => media) as unknown as typeof window.matchMedia;
  events = [];
  window.addEventListener('wf:theme-change', onTheme);
  vi.resetModules();
  mod = await import('./theme');
});
afterEach(() => {
  stop();
  stop = () => undefined;
  window.removeEventListener('wf:theme-change', onTheme);
  vi.restoreAllMocks();
});

describe('판정 (FR-2703)', () => {
  it.each([
    ['', false, 'light'],
    ['', true, 'dark'],
    ['light', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['dark', true, 'dark'],
  ] as const)('고른 값 "%s" × 시스템 어둡게 %s → %s', (pref, dark, expected) => {
    expect(mod.resolveTheme(pref, dark)).toBe(expected);
  });

  it('저장한 값이 없거나 모르는 값이면 시스템 따라다', () => {
    expect(mod.readTheme()).toBe('');
    window.localStorage.setItem('wf:theme', 'sepia');
    expect(mod.readTheme()).toBe('');
  });
});

describe('붙이기와 고르기', () => {
  it('**시작하면 둘 중 하나가 붙는다** — 고른 것이 없으면 시스템을 따른다', () => {
    media.matches = true;
    stop = mod.startTheme();
    expect(shown()).toBe('dark');
  });

  it('고르면 저장하고 붙이고 `wf:theme-change`를 낸다 — 붙은 것이 그대로면 내지 않는다', () => {
    stop = mod.startTheme();
    expect(events).toEqual(['light']);
    mod.setTheme('dark');
    expect([shown(), window.localStorage.getItem('wf:theme')]).toEqual(['dark', 'dark']);
    mod.setTheme('dark');
    expect(events).toEqual(['light', 'dark']);
    // 시스템 따라는 값을 남기지 않는다
    mod.setTheme('');
    expect([shown(), window.localStorage.getItem('wf:theme')]).toEqual(['light', null]);
    expect(events).toEqual(['light', 'dark', 'light']);
  });

  it('**저장소를 쓸 수 없어도 이 화면에서는 바뀐다**', () => {
    const blocked = () => {
      throw new Error('막혔다');
    };
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue({ getItem: blocked, setItem: blocked, removeItem: blocked } as unknown as Storage);
    stop = mod.startTheme();
    expect(shown()).toBe('light');
    mod.setTheme('dark');
    expect([shown(), mod.readTheme()]).toEqual(['dark', 'dark']);
    // 고른 값이 있으니 시스템이 바뀌어도 그대로다
    system(false);
    expect(shown()).toBe('dark');
  });
});

describe('따라가기', () => {
  it('**시스템 설정이 바뀌면 시스템 따라일 때만 따라간다**', () => {
    stop = mod.startTheme();
    system(true);
    expect(shown()).toBe('dark');
    mod.setTheme('light');
    system(false);
    system(true);
    expect(shown()).toBe('light');
  });

  it('다른 탭이 바꾸면 이 탭도 바꾸고 화면 부품에 알린다', () => {
    stop = mod.startTheme();
    const seen = vi.fn();
    const off = mod.subscribeTheme(seen);
    otherTab('dark');
    expect(shown()).toBe('dark');
    expect(seen).toHaveBeenCalledTimes(1);
    otherTab(null);
    expect(shown()).toBe('light');
    off();
    otherTab('dark');
    expect(seen).toHaveBeenCalledTimes(2);
    // 다른 이름의 저장은 상관없다
    window.localStorage.setItem('wf:theme', 'light');
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'wf:read-wide' }));
    expect(shown()).toBe('dark');
  });

  it('그만 따라가면 아무것도 바뀌지 않는다', () => {
    mod.startTheme()();
    system(true);
    otherTab('dark');
    expect(shown()).toBe('light');
  });
});
