// @vitest-environment happy-dom
import { DOCK, type DockStatus, type LlmConversationList, type LlmConversationView, type MeView } from '@workfluence/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, RequireAuth } from '../auth';
import { DockProvider } from '../dock';
import { AppLayout } from '../layout/AppLayout';
import { setTheme } from '../theme';
import { DockPage } from './DockPage';
import { LlmBasicPage } from './LlmBasicPage';
import { LlmPromptsPage } from './LlmPromptsPage';
import { AdminLlmPage } from './admin/AdminLlmPage';

/**
 * 컴포넌트 시험 — 도킹의 화면 (P25_설계서_Dock FR-2806·2807·2809). 서버는 가짜 `fetch`이고 칸 안의 모듈은 없다 — 칸이 보낸 것처럼 글을 낸다. 판정은
 * `dockFrame.spec.ts`가, 진짜 칸은 `e2e/dock.spec.ts`가 본다. 여기는 **무엇이 그려지고 무엇을 부르나**를 본다
 */
const ON: DockStatus = { enabled: true, ok: true, name: '시험 도우미', reason: 'ok' };
const OFF: DockStatus = { enabled: false, ok: false, name: 'AI 도우미', reason: 'down' };
const ID = '0b9a3c52-5f0e-4a57-9d7e-0a4f3f1f2a11';

let me: MeView | null;
let status: DockStatus | 'fail' | '401';
let hold: Promise<void> | null;
let calls: string[];
let items: LlmConversationList['items'];

const json = (code: number, body: unknown) =>
  ({ ok: code < 400, status: code, headers: new Headers(), body: null, text: () => Promise.resolve(body === undefined ? '' : JSON.stringify(body)) }) as unknown as Response;
const asked = (path: string) => calls.filter((c) => c === `GET ${path}`).length;

const summary = (id: string, title: string, pinned: boolean): LlmConversationList['items'][number] => ({
  id,
  title,
  providerId: 'p1',
  providerName: '사내 Qwen',
  promptName: null,
  pinned,
  updatedAt: new Date().toISOString(),
  expiresAt: pinned ? null : new Date(Date.now() + 3 * 86_400_000).toISOString(),
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}
const where = () => screen.getByTestId('where').textContent;

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <AuthProvider>
        <DockProvider>
          <Routes>
            <Route path="/login" element={<h1>로그인 화면</h1>} />
            <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
              <Route path="/search" element={<h1>검색 본문</h1>} />
              <Route path="/llm" element={<DockPage />} />
              <Route path="/llm/basic" element={<LlmBasicPage />} />
              <Route path="/llm/basic/:id" element={<LlmBasicPage />} />
              <Route path="/llm/prompts" element={<LlmPromptsPage />} />
              <Route path="/llm/:id" element={<DockPage />} />
              <Route path="/admin/llm" element={<AdminLlmPage />} />
            </Route>
          </Routes>
        </DockProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

/** happy-dom은 칸을 띄우지 않아 창이 없다 — 칸마다 창 하나를 흉내 낸다. 보낸 글을 적는다 */
const windows = new WeakMap<HTMLIFrameElement, { postMessage: ReturnType<typeof vi.fn> }>();
Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
  configurable: true,
  get(this: HTMLIFrameElement) {
    if (!windows.has(this)) windows.set(this, { postMessage: vi.fn() });
    return windows.get(this);
  },
});
// 시험에서는 주소를 부르지 않고 빈 문서로 띄운다 — 두지 않으면 happy-dom이 칸마다 "띄우지 않았다"를 오류로 적는다
HTMLIFrameElement.prototype.getAttribute = function (this: HTMLIFrameElement, name: string) {
  return name === 'srcdoc' ? '' : HTMLElement.prototype.getAttribute.call(this, name);
};

const frame = () => document.querySelector('iframe');
const framed = () =>
  waitFor(() => {
    const f = frame();
    if (!f) throw new Error('칸이 아직 없다');
    return f;
  });
const fromFrame = (data: unknown) =>
  act(() => {
    window.dispatchEvent(Object.assign(new Event('message'), { data, origin: window.location.origin, source: frame()!.contentWindow }));
  });
const mainnav = () => screen.getByRole('navigation', { name: '주 메뉴' });

beforeEach(() => {
  me = { id: 'm1', username: 'kim', displayName: '김', role: 'root', mustChangePassword: false, grants: [], hasPassword: true };
  status = ON;
  hold = null;
  calls = [];
  items = [summary(ID, '회의록 요약', false), summary('p-1', '고정한 대화', true)];
  globalThis.fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    calls.push(`${method} ${url}`);
    if (url === '/api/auth/me') return me ? json(200, me) : json(401, { message: '로그인이 필요하다' });
    if (url === '/api/auth/config') return json(200, { chatEnabled: true });
    if (url === '/api/notifications/unread-count') return json(200, { count: 0 });
    if (url === '/api/dock/status') {
      await hold;
      if (status === '401') return json(401, { message: '로그인이 필요하다' });
      return status === 'fail' ? json(500, { message: '고장' }) : json(200, status);
    }
    if (url === '/api/llm/conversations') return json(200, { items, limits: { retentionDays: 7, conversationMax: 100, pinnedMax: 20 } } satisfies LlmConversationList);
    if (url === '/api/llm/providers' || url === '/api/llm/admin/providers') return json(200, []);
    if (url === '/api/llm/prompts') return json(200, [{ id: 'pr1', name: '세 줄', content: '세 줄로', updatedAt: new Date().toISOString() }]);
    if (method === 'GET' && url === `/api/llm/conversations/${ID}`) {
      return json(200, {
        ...summary(ID, '회의록 요약', false),
        systemPrompt: null,
        messages: [
          { id: 'q', role: 'user', content: '요약해 줘', model: null, status: 'done', createdAt: new Date().toISOString() },
          { id: 'a', role: 'assistant', content: '세 줄 요약', model: 'mock-qwen3', status: 'done', createdAt: new Date().toISOString() },
        ],
      } satisfies LlmConversationView);
    }
    if (method === 'DELETE' && url.startsWith('/api/llm/conversations/')) {
      const [, , , , id, pin] = url.split('/');
      items = pin ? items.map((c) => (c.id === id ? { ...c, pinned: false } : c)) : items.filter((c) => c.id !== id);
      return json(204, undefined);
    }
    throw new Error(`시험에 없는 요청: ${method} ${url}`);
  }) as unknown as typeof fetch;
  window.localStorage.clear();
  // 창이 좁아(happy-dom 1024) 접힌 채 시작하지 않게
  window.localStorage.setItem('wf:side-collapsed', '0');
  setTheme('light');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('도킹이 꺼진 설치 (FR-2800)', () => {
  it('`/llm`은 예전 LLM 질문이고 왼쪽 칸·메뉴 글자도 그대로다', async () => {
    status = OFF;
    renderAt('/llm');
    expect(await screen.findByRole('heading', { level: 1, name: 'LLM 질문' })).toBeTruthy();
    expect(frame()).toBeNull();
    expect(within(mainnav()).getByRole('link', { name: 'LLM 질문' }).getAttribute('aria-current')).toBe('page');
    expect(within(document.getElementById('side')!).getByRole('button', { name: '새 대화' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '왼쪽 칸 접기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /김님/ }));
    expect(screen.queryByRole('menuitem', { name: '예전 LLM 질문' })).toBeNull();
    expect(asked('/api/dock/status')).toBe(1);
  });

  it('상태를 묻는 동안 예전 화면도 칸도 그리지 않는다 — 메뉴는 예전 글자다', async () => {
    let release = () => undefined as void;
    hold = new Promise((r) => (release = r));
    renderAt('/llm');
    expect(await screen.findByText('불러오는 중…')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'LLM 질문' })).toBeNull();
    expect(frame()).toBeNull();
    expect(asked('/api/llm/conversations')).toBe(0);
    expect(screen.queryByRole('navigation', { name: '바로가기' })).toBeNull();
    expect(within(mainnav()).getByRole('link', { name: 'LLM 질문' })).toBeTruthy();
    await act(async () => release());
    await framed();
  });

  it('`/llm/basic`은 `/llm`으로 간다 — 연 대화도 따라간다', async () => {
    status = OFF;
    renderAt(`/llm/basic/${ID}`);
    await waitFor(() => expect(where()).toBe(`/llm/${ID}`));
    expect(await screen.findByRole('button', { name: '보내기' })).toBeTruthy();
  });
});

describe('도킹이 켜진 설치 — 칸 (FR-2806·2807)', () => {
  it('H-14 칸의 주소는 지금 테마로 시작하고, 테마를 바꿔도 주소는 그대로다', async () => {
    setTheme('dark');
    renderAt('/llm');
    const f = await framed();
    expect(f.getAttribute('src')).toBe('/dock/?theme=dark');
    expect(f.getAttribute('title')).toBe('시험 도우미');
    expect(f.getAttribute('allow')).toBe('clipboard-write');
    expect(f.hasAttribute('sandbox')).toBe(false);
    fromFrame({ dock: 1, type: 'ready' });
    act(() => setTheme('light'));
    expect(windows.get(f)!.postMessage.mock.calls).toEqual([
      [{ dock: 1, type: 'theme', theme: 'dark' }, window.location.origin],
      [{ dock: 1, type: 'theme', theme: 'light' }, window.location.origin],
    ]);
    expect(frame()).toBe(f);
    expect(f.getAttribute('src')).toBe('/dock/?theme=dark');
  });

  it('꽉 채운다 — 왼쪽 칸과 접기 단추가 없고, `ready`가 오면 불러오는 표시가 사라지고 "본문 바로가기"가 칸으로 간다', async () => {
    renderAt('/llm');
    const f = await framed();
    expect(document.getElementById('side')).toBeNull();
    expect(screen.queryByRole('button', { name: /왼쪽 칸/ })).toBeNull();
    expect(document.querySelector('.app-body')!.classList.contains('fill')).toBe(true);
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe('불러오는 중…');
    const skip = screen.getByRole('link', { name: '본문 바로가기' });
    expect(skip.getAttribute('href')).toBe('#main');

    fromFrame({ dock: 1, type: 'ready' });
    expect(within(screen.getByRole('main')).queryByRole('status')).toBeNull();
    expect(skip.getAttribute('href')).toBe(`#${f.id}`);
    fireEvent.click(skip);
    expect(document.activeElement).toBe(f);

    // 떠나면 틀이 돌아온다
    fireEvent.click(within(mainnav()).getByRole('link', { name: '검색' }));
    expect(await screen.findByRole('navigation', { name: '바로가기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '왼쪽 칸 접기' })).toBeTruthy();
    expect(skip.getAttribute('href')).toBe('#main');
  });

  it('메뉴와 탭 제목이 모듈의 이름이다. H-15 `title` 글은 탭 제목에 글자로만 들어간다', async () => {
    renderAt('/llm');
    await framed();
    expect(within(mainnav()).getByRole('link', { name: '시험 도우미' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('link', { name: 'LLM 질문' })).toBeNull();
    expect(document.title).toBe('시험 도우미 - workfluence');
    fromFrame({ dock: 1, type: 'title', title: '<b>새 대화</b>' });
    expect(document.title).toBe('<b>새 대화</b> - 시험 도우미 - workfluence');
    // 빈 제목이면 이름으로 돌아온다
    fromFrame({ dock: 1, type: 'title', title: ' ' });
    expect(document.title).toBe('시험 도우미 - workfluence');
  });

  it('H-15 `login` 글을 받으면 로그인 화면으로 간다 — 다른 창의 글로는 가지 않는다', async () => {
    renderAt('/llm');
    await framed();
    me = null;
    act(() => {
      window.dispatchEvent(Object.assign(new Event('message'), { data: { dock: 1, type: 'login' }, origin: window.location.origin, source: window }));
    });
    expect(asked('/api/auth/me')).toBe(1);
    expect(where()).toBe('/llm');
    fromFrame({ dock: 1, type: 'login' });
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeTruthy();
  });

  it('로그인이 살아 있는데 `login` 글이 오면 되풀이해 띄우지 않고 까닭을 말한다', async () => {
    renderAt('/llm');
    await framed();
    fromFrame({ dock: 1, type: 'login' });
    expect((await screen.findByRole('alert')).textContent).toContain('위키의 로그인은 살아 있습니다');
    expect(frame()).toBeNull();
    expect(where()).toBe('/llm');
  });

  it('정한 시간 안에 `ready`가 없으면 안내가 뜨고, 다시 시도하면 새 칸을 띄운다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderAt('/llm');
    const first = await framed();
    act(() => vi.advanceTimersByTime(DOCK.readyTimeoutMs));
    expect(screen.getByRole('alert').textContent).toContain('도우미 화면을 불러오지 못했습니다');
    expect(frame()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    const second = await framed();
    expect(second).not.toBe(first);
    fromFrame({ dock: 1, type: 'ready' });
    act(() => vi.advanceTimersByTime(DOCK.readyTimeoutMs));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('H-12 규격이 맞지 않으면 칸을 넣지 않고 까닭을 말한다', async () => {
    status = { enabled: true, ok: false, name: 'AI 도우미', reason: 'contract' };
    renderAt('/llm');
    expect((await screen.findByRole('alert')).textContent).toContain('규격이 맞지 않습니다');
    expect(frame()).toBeNull();
    expect(within(mainnav()).getByRole('link', { name: 'AI 도우미' })).toBeTruthy();
    // 예전 LLM으로 저절로 넘기지 않는다 (A절 쟁점 7)
    expect(asked('/api/llm/conversations')).toBe(0);
  });

  it('닿지 않으면 다른 안내다 — 다시 시도로 올라온 모듈을 띄우고 메뉴의 이름도 바뀐다', async () => {
    status = { enabled: true, ok: false, name: 'AI 도우미', reason: 'down' };
    renderAt('/llm');
    expect((await screen.findByRole('alert')).textContent).toContain('도우미에 연결하지 못했습니다');
    expect(frame()).toBeNull();
    status = ON;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await framed();
    expect(within(mainnav()).getByRole('link', { name: '시험 도우미' })).toBeTruthy();
  });

  it('상태를 묻지 못했으면 예전 화면으로 넘기지 않고 그렇게 말한다', async () => {
    status = 'fail';
    renderAt('/llm');
    expect((await screen.findByRole('alert')).textContent).toContain('상태를 확인하지 못했습니다');
    expect(asked('/api/llm/conversations')).toBe(0);
  });

  it('상태를 묻다 세션이 끝난 것을 알면 로그인 화면으로 간다', async () => {
    renderAt('/search');
    await waitFor(() => expect(within(mainnav()).getByRole('link', { name: '시험 도우미' })).toBeTruthy());
    status = '401';
    me = null;
    fireEvent.click(within(mainnav()).getByRole('link', { name: '시험 도우미' }));
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeTruthy();
  });

  it('화면을 옮겨도 상태를 다시 묻지 않는다 — 칸을 여는 화면만 다시 묻는다', async () => {
    renderAt('/search');
    await waitFor(() => expect(within(mainnav()).getByRole('link', { name: '시험 도우미' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /김님/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '예전 LLM 질문' }));
    expect(await screen.findByRole('heading', { level: 1, name: '예전 LLM 질문' })).toBeTruthy();
    expect(asked('/api/dock/status')).toBe(1);
    fireEvent.click(within(mainnav()).getByRole('link', { name: '시험 도우미' }));
    await framed();
    expect(asked('/api/dock/status')).toBe(2);
  });

  it('칸 안을 누르면(초점이 칸으로 간다) 열어 둔 계정 메뉴가 닫힌다', async () => {
    renderAt('/llm');
    const f = await framed();
    fromFrame({ dock: 1, type: 'ready' });
    fireEvent.click(screen.getByRole('button', { name: /김님/ }));
    expect(screen.getByRole('menu', { name: '계정 메뉴' })).toBeTruthy();
    // 다른 창으로 옮긴 것(초점이 칸에 없다)으로는 닫히지 않는다
    fireEvent.blur(window);
    expect(screen.getByRole('menu', { name: '계정 메뉴' })).toBeTruthy();
    f.focus();
    fireEvent.blur(window);
    expect(screen.queryByRole('menu', { name: '계정 메뉴' })).toBeNull();
  });
});

describe('예전 LLM 질문 — 도킹이 켜졌을 때 (FR-2809)', () => {
  it('예전 대화의 주소는 읽기만 하는 자리로 가고, 묻는 칸·새 대화·새 고정이 없다', async () => {
    renderAt(`/llm/${ID}`);
    expect(await screen.findByText('세 줄 요약')).toBeTruthy();
    expect(where()).toBe(`/llm/basic/${ID}`);
    expect(screen.getByText(/여기서는 더 묻지 못한다/)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: '보내기' })).toBeNull();
    const side = within(document.getElementById('side')!);
    expect(side.queryByText('새 대화')).toBeNull();
    expect(side.queryByRole('button', { name: '회의록 요약 고정' })).toBeNull();
    expect(side.getByRole('button', { name: '고정한 대화 고정 풀기' })).toBeTruthy();
    expect(side.getByRole('link', { name: /회의록 요약/ }).getAttribute('href')).toBe(`/llm/basic/${ID}`);
  });

  it('고정은 한 번 더 묻고 푼다 — 풀면 다시 고정하는 단추가 없다', async () => {
    renderAt('/llm/basic');
    fireEvent.click(await screen.findByRole('button', { name: '고정한 대화 고정 풀기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '푼다' }));
    await waitFor(() => expect(calls).toContain('DELETE /api/llm/conversations/p-1/pin'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /고정(하기| 풀기)?$/ })).toBeNull());
    expect(screen.getByRole('button', { name: '고정한 대화 지우기' })).toBeTruthy();
  });

  it('지우면 목록에서 사라지고, 열어 둔 대화였으면 빈 자리로 돌아온다', async () => {
    renderAt(`/llm/basic/${ID}`);
    fireEvent.click(await screen.findByRole('button', { name: '회의록 요약 지우기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '없앤다' }));
    await waitFor(() => expect(where()).toBe('/llm/basic'));
    await waitFor(() => expect(screen.queryByText('세 줄 요약')).toBeNull());
    expect(screen.queryByRole('link', { name: /회의록 요약/ })).toBeNull();
  });

  it('내 지시문도 읽기와 지우기만 된다 — 새로 쓰거나 고치는 길과 왼쪽 칸의 새 대화가 없다', async () => {
    renderAt('/llm/prompts');
    await screen.findByRole('heading', { level: 1, name: '내 지시문' });
    const side = within(document.getElementById('side')!);
    expect((await side.findByRole('link', { name: /회의록 요약/ })).getAttribute('href')).toBe(`/llm/basic/${ID}`);
    expect(side.queryByText('새 대화')).toBeNull();
    expect(await screen.findByRole('button', { name: '세 줄 지우기' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '세 줄 고치기' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('LLM 연결 관리 (A절 쟁점 3)', () => {
  it.each([
    [ON, true],
    [OFF, false],
  ])('도킹이 켜졌을 때만 지금은 도우미 모듈이 답한다고 알린다', async (s, shown) => {
    status = s;
    renderAt('/admin/llm');
    expect(await screen.findByRole('heading', { level: 1, name: 'LLM 연결' })).toBeTruthy();
    await waitFor(() => expect(asked('/api/dock/status')).toBe(1));
    await act(async () => undefined);
    expect(!!screen.queryByText(/지금은 도우미 모듈이 답한다/)).toBe(shown);
    expect(screen.getByRole('button', { name: '등록' })).toBeTruthy();
  });
});
