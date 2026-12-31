import { DOCK, dockThemeMessage, parseDockMessage } from '@workfluence/shared';
import { THEME_EVENT, type Theme } from '../theme';

/** 이 문서의 창에서 쓰는 것만 — Node에서 시험한다 */
export type DockHost = {
  location: { origin: string };
  addEventListener: (type: string, f: (e: Event) => void) => void;
  removeEventListener: (type: string, f: (e: Event) => void) => void;
};
type FrameWindow = { postMessage: (message: unknown, targetOrigin: string) => void };

export type DockFrameOptions = {
  host: DockHost;
  /** 그 칸의 창. 부를 때마다 묻는다 — 칸이 사라졌으면 `null`이다 */
  frame: () => FrameWindow | null | undefined;
  /** 지금 붙은 테마 */
  theme: () => Theme;
  onReady: () => void;
  onTitle: (title: string) => void;
  onLogin: () => void;
  /** `DOCK.readyTimeoutMs` 안에 `ready`가 없었다 */
  onTimeout: () => void;
};

/**
 * 칸(iframe)과 글을 주고받는다 (P25_규격_Dock 7.3, FR-2807). 돌려주는 함수로 그만둔다.
 *
 * - **보낸 창과 출처를 둘 다 본다** — 같은 출처의 다른 탭·다른 창이 보낸 글도, 그 칸이 다른 출처로 옮겨 가 보낸 글도 버린다(H-15)
 * - 보내는 대상은 늘 우리 출처다(`*`를 쓰지 않는다)
 * - `ready` 전에 바뀐 테마는 따로 알리지 않는다 — `ready`에 지금 테마를 보낸다. 칸이 스스로 다시 떠 `ready`를 또 보내면 또 답한다
 */
export function connectDockFrame(o: DockFrameOptions): () => void {
  let ready = false;
  const sendTheme = () => o.frame()?.postMessage(dockThemeMessage(o.theme()), o.host.location.origin);
  const timer = setTimeout(o.onTimeout, DOCK.readyTimeoutMs);

  const onMessage = (e: Event) => {
    const { origin, source, data } = e as MessageEvent;
    const frame = o.frame();
    if (!frame || source !== (frame as unknown) || origin !== o.host.location.origin) return;
    const m = parseDockMessage(data);
    if (!m) return;
    if (m.type === 'ready') {
      ready = true;
      clearTimeout(timer);
      sendTheme();
      o.onReady();
    } else if (m.type === 'title') o.onTitle(m.title);
    else o.onLogin();
  };
  const onTheme = () => {
    if (ready) sendTheme();
  };
  o.host.addEventListener('message', onMessage);
  o.host.addEventListener(THEME_EVENT, onTheme);
  return () => {
    clearTimeout(timer);
    o.host.removeEventListener('message', onMessage);
    o.host.removeEventListener(THEME_EVENT, onTheme);
  };
}

/**
 * 초점이 끼운 칸으로 들어가면 부른다. **칸 안을 누른 것은 이 문서에 `mousedown`으로 오지 않는다** — 바깥을 누르면 닫히는 메뉴·알림이 칸을 눌러도 열린 채
 * 남는다. 초점이 넘어가며 이 창이 `blur`되는 것으로 안다(다른 창으로 옮긴 것과는 `activeElement`가 가른다)
 */
export function onFrameFocus(f: () => void): () => void {
  const onBlur = () => {
    if (document.activeElement?.tagName === 'IFRAME') f();
  };
  window.addEventListener('blur', onBlur);
  return () => window.removeEventListener('blur', onBlur);
}
