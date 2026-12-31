import { DOCK } from '@workfluence/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_EVENT, type Theme } from '../theme';
import { connectDockFrame, type DockFrameOptions } from './dockFrame';

/** 칸과 주고받는 글 (P25_규격_Dock 7.3) — React도 브라우저도 없이 본다. 창은 이벤트를 받는 것과 출처만 있으면 된다 */
const ORIGIN = 'https://wiki.example.internal';

let host: EventTarget & { location: { origin: string } };
let frame: { postMessage: ReturnType<typeof vi.fn> };
let theme: Theme;
let on: { [K in 'onReady' | 'onTitle' | 'onLogin' | 'onTimeout']: ReturnType<typeof vi.fn> };
let stop: () => void;

const from = (data: unknown, over: { origin?: string; source?: unknown } = {}) =>
  host.dispatchEvent(Object.assign(new Event('message'), { data, origin: ORIGIN, source: frame, ...over }));
const READY = { dock: 1, type: 'ready', name: '시험 도우미', version: '0.0.1' };

beforeEach(() => {
  vi.useFakeTimers();
  host = Object.assign(new EventTarget(), { location: { origin: ORIGIN } });
  frame = { postMessage: vi.fn() };
  theme = 'light';
  on = { onReady: vi.fn(), onTitle: vi.fn(), onLogin: vi.fn(), onTimeout: vi.fn() };
  stop = connectDockFrame({ host, frame: () => frame, theme: () => theme, ...on } as unknown as DockFrameOptions);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('connectDockFrame (FR-2807)', () => {
  it('H-14 `ready`를 받으면 지금 테마를 한 번 보낸다 — 우리 출처로만', () => {
    theme = 'dark';
    from(READY);
    expect(on.onReady).toHaveBeenCalledTimes(1);
    expect(frame.postMessage.mock.calls).toEqual([[{ dock: 1, type: 'theme', theme: 'dark' }, ORIGIN]]);
  });

  it('H-14 테마를 바꾸면 `theme` 글이 간다 — `ready` 전에 바꾼 것은 `ready`의 답에 실린다', () => {
    theme = 'dark';
    host.dispatchEvent(new Event(THEME_EVENT));
    expect(frame.postMessage).not.toHaveBeenCalled();
    from(READY);
    theme = 'light';
    host.dispatchEvent(new Event(THEME_EVENT));
    expect(frame.postMessage.mock.calls.map(([m]) => (m as { theme: Theme }).theme)).toEqual(['dark', 'light']);
  });

  it('H-15 `title`과 `login` 글을 넘긴다', () => {
    from({ dock: 1, type: 'title', title: '<b>대화</b>' });
    expect(on.onTitle).toHaveBeenCalledWith('<b>대화</b>');
    from({ dock: 1, type: 'login' });
    expect(on.onLogin).toHaveBeenCalledTimes(1);
  });

  it('H-15 다른 출처의 글은 그 칸의 창에서 왔어도, 다른 창의 글은 같은 출처여도 버린다', () => {
    for (const data of [READY, { dock: 1, type: 'title', title: '가짜' }, { dock: 1, type: 'login' }]) {
      from(data, { origin: 'https://evil.example.internal' });
      from(data, { source: { postMessage: vi.fn() } });
      from(data, { source: null });
    }
    expect(on.onReady).not.toHaveBeenCalled();
    expect(on.onTitle).not.toHaveBeenCalled();
    expect(on.onLogin).not.toHaveBeenCalled();
    expect(frame.postMessage).not.toHaveBeenCalled();
  });

  it('칸이 사라졌으면(창이 없다) 보낸 창이 빈 글도 받지 않는다', () => {
    stop();
    stop = connectDockFrame({ host, frame: () => null, theme: () => theme, ...on } as unknown as DockFrameOptions);
    from(READY, { source: null });
    expect(on.onReady).not.toHaveBeenCalled();
  });

  it('모르는 종류와 다른 판의 글은 버린다', () => {
    from({ dock: 1, type: 'open-everything' });
    from({ ...READY, dock: 2 });
    from('ready');
    expect(on.onReady).not.toHaveBeenCalled();
  });

  it('정한 시간 안에 `ready`가 없으면 한 번 알린다 — 왔으면 알리지 않는다', () => {
    vi.advanceTimersByTime(DOCK.readyTimeoutMs - 1);
    expect(on.onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(on.onTimeout).toHaveBeenCalledTimes(1);

    stop();
    on.onTimeout.mockClear();
    stop = connectDockFrame({ host, frame: () => frame, theme: () => theme, ...on } as unknown as DockFrameOptions);
    from(READY);
    vi.advanceTimersByTime(DOCK.readyTimeoutMs * 2);
    expect(on.onTimeout).not.toHaveBeenCalled();
  });

  it('그만두면 글도 테마도 시간도 듣지 않는다', () => {
    from(READY);
    frame.postMessage.mockClear();
    stop();
    from({ dock: 1, type: 'login' });
    host.dispatchEvent(new Event(THEME_EVENT));
    vi.advanceTimersByTime(DOCK.readyTimeoutMs);
    expect(on.onLogin).not.toHaveBeenCalled();
    expect(frame.postMessage).not.toHaveBeenCalled();
    expect(on.onTimeout).not.toHaveBeenCalled();
  });
});
