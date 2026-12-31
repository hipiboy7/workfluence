// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageMarkdown, pageText, type DocNode, type MeView, type PageSummary, type PageView, type SpaceView } from '@workfluence/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth';
import { TREE_CHANGED } from '../layout/SpaceSideNav';
import { PageViewPage } from './PageViewPage';

/**
 * 컴포넌트 시험 — 페이지 보기 (P14 FR-1500·1501·1505 · P17 J.3.5·J.6 · F-030 시안 B).
 * 머리 줄은 본문(.doc-main) 안에 정렬되고 자주 쓰는 조치(편집 · 하위 페이지 · 넓게 보기)와 더 보기 메뉴(내보내기 · 복사 · 옮기기 · 삭제)를 둔다.
 * 제목(H1~H3)이 2개 이상이면 오른쪽 여백에 자동 목차("이 문서의 목차")를 그린다. 서버는 가짜 `fetch`다
 */
function renderMockHeadings(node: DocNode | undefined): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = [];
  const plain = (n: DocNode): string => (typeof n.text === 'string' ? n.text : (n.content ?? []).map(plain).join(''));
  const walk = (n: DocNode) => {
    if (n.type === 'heading') {
      const level = Number((n.attrs as { level?: number } | undefined)?.level ?? 2);
      out.push({ level, text: plain(n) });
      return;
    }
    for (const c of n.content ?? []) walk(c);
  };
  if (node) walk(node);
  return out;
}

let mockCommentHeading = false;

vi.mock('../components/Editor', () => ({
  Editor: ({ value }: { value?: DocNode }) => {
    const hs = renderMockHeadings(value);
    return (
      <div className="editor readonly">
        <div className="ProseMirror">
          {hs.length === 0 ? (
            <div>본문</div>
          ) : (
            hs.map((h, i) => {
              if (h.level === 1) return <h1 key={i}>{h.text}</h1>;
              if (h.level === 3) return <h3 key={i}>{h.text}</h3>;
              return <h2 key={i}>{h.text}</h2>;
            })
          )}
        </div>
      </div>
    );
  },
  EMPTY_DOC: { type: 'doc', content: [] },
}));
/** 라벨·첨부·댓글이 받은 쓰기 권한 — 셋의 화면은 각자의 시험이 본다 */
let passed: Record<string, boolean> = {};
vi.mock('../components/Labels', () => ({
  Labels: ({ canWrite }: { canWrite: boolean }) => {
    passed.labels = canWrite;
    return null;
  },
}));
vi.mock('../components/Attachments', () => ({
  Attachments: ({ canWrite }: { canWrite: boolean }) => {
    passed.attachments = canWrite;
    return null;
  },
}));
vi.mock('../components/Comments', () => ({
  Comments: ({ canWrite }: { canWrite: boolean }) => {
    passed.comments = canWrite;
    return mockCommentHeading ? (
      <section aria-label="댓글">
        <div className="editor readonly">
          <div className="ProseMirror">
            <h2>댓글 안 제목</h2>
          </div>
        </div>
      </section>
    ) : null;
  },
}));
vi.mock('../components/TemplateFromPage', () => ({ TemplateFromPage: () => null }));
vi.mock('../components/MovePage', () => ({
  MovePage: () => (
    <section aria-label="페이지 옮기기" tabIndex={-1}>
      <select aria-label="어디 아래로">
        <option value="">맨 위</option>
      </select>
    </section>
  ),
}));

const me: MeView = { id: 'u1', username: 'kim', displayName: '김', role: 'member', mustChangePassword: false, grants: [], hasPassword: true };
let page: PageView;
const basePage: PageView = {
  id: 'p1',
  spaceId: 's1',
  parentId: null,
  title: '회의록',
  position: 0,
  currentVersionNo: 2,
  restriction: 'none',
  access: { canRead: true, canWrite: true, canComment: true, canRestrict: true },
  inheritedFrom: [],
  updatedAt: '2026-09-27T00:00:00.000Z',
  content: { type: 'doc', content: [] },
  createdBy: 'u1',
  updatedBy: 'u1',
  createdAt: '2026-09-27T00:00:00.000Z',
} as PageView;
const summary = (id: string, parentId: string | null, title: string): PageSummary => ({
  id,
  spaceId: 's1',
  parentId,
  title,
  position: 0,
  currentVersionNo: 1,
  restriction: 'none',
  updatedAt: '2026-09-27T00:00:00.000Z',
});
let tree: PageSummary[] = [];
let canWrite = true;
let pageStatus = 200;
let deleteRefused: string | null = null;
type Call = { method: string; url: string };
let calls: Call[] = [];
const space = (): SpaceView =>
  ({
    id: 's1',
    name: '운영팀',
    key: 'OPS',
    kind: 'team',
    memberCount: 2,
    access: { canRead: true, canWrite, canManageMembers: false, canChangeStatus: false, canDelete: false, isOwner: false },
  }) as SpaceView;
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  canWrite = true;
  pageStatus = 200;
  deleteRefused = null;
  passed = {};
  mockCommentHeading = false;
  page = basePage;
  tree = [summary('p1', null, '회의록')];
  calls = [];
  window.localStorage.clear();
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    if (url === '/api/auth/me') return Promise.resolve(json(200, me));
    if (method === 'DELETE' && url === '/api/pages/p1') return Promise.resolve(deleteRefused ? json(400, { message: deleteRefused }) : json(200, { ok: true }));
    if (url === '/api/pages/p1/restriction' && method === 'PUT') {
      const { level } = JSON.parse(String(init?.body)) as { level: PageView['restriction'] };
      page = { ...page, restriction: level };
      tree = tree.map((p) => (p.id === 'p1' ? { ...p, restriction: level } : p));
      return Promise.resolve(json(200, { level, inheritedFrom: [], canRestrict: true, people: [] }));
    }
    if (url === '/api/pages/p1/restriction') return Promise.resolve(json(200, { level: page.restriction, inheritedFrom: page.inheritedFrom, canRestrict: true, people: [] }));
    if (url === '/api/spaces/s1/members') return Promise.resolve(json(200, []));
    if (url === '/api/pages/p1') return Promise.resolve(pageStatus === 200 ? json(200, page) : json(pageStatus, { message: '페이지를 찾을 수 없다' }));
    if (url === '/api/spaces/s1') return Promise.resolve(json(200, space()));
    if (url === '/api/pages?spaceId=s1') return Promise.resolve(json(200, tree));
    return Promise.reject(new Error(`시험에 없는 요청: ${method} ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/pages/p1']}>
      <AuthProvider>
        <Routes>
          <Route path="/pages/:id" element={<PageViewPage />} />
          <Route path="/spaces/:id" element={<p>스페이스 화면</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
const crumbs = async () => within(await screen.findByRole('navigation', { name: '현재 위치' }));
const openMoreMenu = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '문서 더 보기' }));
  return screen.getByRole('menu', { name: '문서 추가 조치' });
};

describe('PageViewPage — 하위 페이지·옮기기 (FR-1505 · F-030)', () => {
  it('**쓸 수 있으면 보인다** — 하위 페이지는 새 페이지 칸으로 부모를 싣고 가고, 더 보기 안의 옮기기는 칸을 연다', async () => {
    renderPage();
    const child = await screen.findByRole('link', { name: '하위 페이지' });
    expect(child.getAttribute('href')).toBe('/spaces/s1?parent=p1#new-page');
    expect(screen.queryByRole('region', { name: '페이지 옮기기' })).toBeNull();
    const menu = await openMoreMenu();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '옮기기' }));
    expect(screen.getByRole('region', { name: '페이지 옮기기' })).toBeTruthy();
  });

  it('**쓸 수 없으면 쓰기 조치가 없다** — viewer·중지된 스페이스', async () => {
    canWrite = false;
    page = { ...basePage, access: { canRead: true, canWrite: false, canComment: false, canRestrict: false } };
    renderPage();
    await screen.findByRole('heading', { name: '회의록' });
    expect((await crumbs()).getByRole('link', { name: '운영팀' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '편집' })).toBeNull();
    expect(screen.queryByRole('link', { name: '하위 페이지' })).toBeNull();
    const menu = await openMoreMenu();
    expect(within(menu).queryByRole('menuitem', { name: '옮기기' })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: '삭제' })).toBeNull();
    // 읽기 도구(내보내기·복사)는 남는다
    expect(within(menu).getByRole('menuitem', { name: 'HTML로 내보내기' })).toBeTruthy();
  });
});

describe('PageViewPage — 페이지 제한 (P23 E절)', () => {
  it('**제한이 없으면 자물쇠도 물려받은 글도 없다**', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: '회의록' });
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/물려받았다/)).toBeNull();
  });

  it('**제목 옆 자물쇠는 이름을 갖고, 제목의 접근 이름은 제목 그대로다** (FR-2609)', async () => {
    page = { ...basePage, restriction: 'edit' };
    tree = [{ ...summary('p1', null, '회의록'), restriction: 'edit' }];
    renderPage();
    const h1 = await screen.findByRole('heading', { level: 1, name: '회의록' });
    expect(within(h1.parentElement!).getByRole('img', { name: '편집 제한' })).toBeTruthy();
    expect(h1.querySelector('[role="img"]')).toBeNull();
    expect(screen.queryByText(/물려받았다/)).toBeNull();
  });

  it('**물려받기만 했으면 그렇게 말하고 상위의 이름을 적는다** (FR-2609)', async () => {
    page = { ...basePage, inheritedFrom: [{ id: 'a', title: '가' }, { id: 'b', title: '나' }] };
    renderPage();
    const h1 = await screen.findByRole('heading', { level: 1, name: '회의록' });
    expect(within(h1.parentElement!).getByRole('img', { name: '물려받은 보기 제한' })).toBeTruthy();
    expect(screen.getByText('상위 페이지 ‘가’, ‘나’의 제한을 물려받았다.')).toBeTruthy();
  });

  it('**고칠 수 없고 댓글만 다는 사람** — 편집·옮기기·삭제·제한이 없고 댓글만 쓴다. 하위 페이지는 공간의 권한이라 남는다 (A.1-7)', async () => {
    page = { ...basePage, restriction: 'edit', access: { canRead: true, canWrite: false, canComment: true, canRestrict: false } };
    renderPage();
    expect(await screen.findByRole('link', { name: '하위 페이지' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '편집' })).toBeNull();
    const menu = await openMoreMenu();
    for (const name of ['제한', '옮기기', '삭제']) expect(within(menu).queryByRole('menuitem', { name })).toBeNull();
    expect(passed).toEqual({ labels: false, attachments: false, comments: true });
  });

  it('**제한을 걸 수 없으면 메뉴에 없다** — 고칠 수는 있는 개인 공간', async () => {
    page = { ...basePage, access: { ...basePage.access, canRestrict: false } };
    renderPage();
    const menu = await openMoreMenu();
    expect(within(menu).queryByRole('menuitem', { name: '제한' })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: '옮기기' })).toBeTruthy();
  });

  it('**제한을 바꾸면 닫고 말하고, 페이지와 트리를 다시 받아 자물쇠를 그린다** — 초점은 더 보기 단추로', async () => {
    renderPage();
    const menu = await openMoreMenu();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '제한' }));
    const dialog = await screen.findByRole('dialog', { name: '페이지 제한' });
    fireEvent.click(await within(dialog).findByRole('radio', { name: '보기 제한' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect((await screen.findByText('제한을 바꿨다.')).getAttribute('role')).toBe('status');
    expect(screen.queryByRole('dialog')).toBeNull();
    // 제목 옆과 왼쪽 트리 두 곳
    await waitFor(() => expect(screen.getAllByRole('img', { name: '보기 제한' })).toHaveLength(2));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '문서 더 보기' }));
  });

  it.each([
    ['되었으면', 200],
    ['막혔으면', 409],
  ])('**저장이 끝나기 전에 다른 페이지로 가면 그 결과가 새 페이지에 닿지 않는다** — %s', async (_what, status) => {
    tree = [summary('p1', null, '회의록'), summary('p2', null, '주간 보고')];
    let answer: () => void = () => undefined;
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/pages/p2') return Promise.resolve(json(200, { ...basePage, id: 'p2', title: '주간 보고' }));
      if (url === '/api/pages/p2/restriction') return Promise.resolve(json(200, { level: 'none', inheritedFrom: [], canRestrict: true, people: [] }));
      if (url === '/api/pages/p1/restriction' && init?.method === 'PUT') {
        return new Promise<Response>((r) => {
          answer = () => {
            if (status === 200) tree = [{ ...tree[0]!, restriction: 'view' }, tree[1]!];
            r(json(status, { message: '그 사이 다른 사람이 제한을 바꿨다' }));
          };
        });
      }
      return base(input as RequestInfo, init);
    }) as unknown as typeof fetch;
    const changed = vi.fn();
    window.addEventListener(TREE_CHANGED, changed);
    try {
      renderPage();
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '제한' }));
      fireEvent.click(await screen.findByRole('radio', { name: '보기 제한' }));
      fireEvent.click(screen.getByRole('button', { name: '저장' }));
      fireEvent.click(screen.getByRole('link', { name: '주간 보고', hidden: true }));
      await screen.findByRole('heading', { level: 1, name: '주간 보고', hidden: true });
      // 새 페이지에서 연 대화상자를 앞 페이지의 저장이 닫지 않는다
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '제한' }));
      await screen.findByRole('radio', { name: '보기 제한' });
      await act(async () => {
        answer();
        await new Promise((r) => setTimeout(r, 0));
      });
      if (status === 200) await waitFor(() => expect(screen.getByRole('img', { name: '보기 제한', hidden: true })).toBeTruthy());
      expect(changed).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
      expect(screen.getByRole('dialog', { name: '페이지 제한' })).toBeTruthy();
      expect(screen.queryByText('제한을 바꿨다.')).toBeNull();
      expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
    } finally {
      window.removeEventListener(TREE_CHANGED, changed);
    }
  });

  it('**볼 수 없는 하위 때문에 지우지 못하면 서버의 까닭을 그대로 보인다** — 화면을 떠나지 않는다', async () => {
    deleteRefused = '볼 수 없는 하위 페이지가 있다 — 공간의 주인에게 묻는다';
    renderPage();
    const menu = await openMoreMenu();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '삭제' }));
    expect((await screen.findByRole('alert')).textContent).toBe(deleteRefused);
    expect(screen.getByRole('heading', { level: 1, name: '회의록' })).toBeTruthy();
  });
});

describe('PageViewPage — 머리 줄 · 글 칸 · 자동 목차 (P17 J.3.5·J.6 · F-030)', () => {
  it('**머리 줄의 조치** — 편집은 유일한 주 단추 링크, 내보내기·복사·옮기기·삭제는 더 보기 메뉴에 정리된다', async () => {
    renderPage();
    const edit = await screen.findByRole('link', { name: '편집' });
    expect(edit.getAttribute('href')).toBe('/pages/p1/edit');
    expect(edit.className).toBe('btn primary sm');
    const menu = await openMoreMenu();
    const exportLink = within(menu).getByRole('menuitem', { name: 'HTML로 내보내기' });
    expect(exportLink.getAttribute('href')).toBe('/api/pages/p1/export');
    expect(exportLink.hasAttribute('download')).toBe(true);
    expect(within(menu).getByRole('menuitem', { name: '텍스트 복사' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: '마크다운 복사' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: '삭제' }).className).toContain('danger');
  });

  it('**빵부스러기는 스페이스 / 상위 페이지들 / 지금 페이지** — 지금 페이지는 링크가 아닌 글이다', async () => {
    page = { ...basePage, parentId: 'p2' };
    tree = [summary('p0', null, '문서'), summary('p2', 'p0', '회의'), summary('p1', 'p2', '회의록')];
    renderPage();
    const nav = await crumbs();
    const links = nav.getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['운영팀', '/spaces/s1'],
      ['문서', '/pages/p0'],
      ['회의', '/pages/p2'],
    ]);
    const current = nav.getByText('회의록');
    expect(current.tagName).toBe('SPAN');
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(screen.getAllByRole('heading', { name: '회의록' })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('회의록');
  });

  it('트리를 읽지 못하면 빵부스러기는 스페이스 / 페이지만이다 — 페이지는 그대로 보인다', async () => {
    page = { ...basePage, parentId: 'p2' };
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) =>
      String(input) === '/api/pages?spaceId=s1' ? Promise.resolve(json(500, { message: '고장' })) : base(input as RequestInfo, init),
    ) as unknown as typeof fetch;
    renderPage();
    const nav = await crumbs();
    expect(nav.getAllByRole('link').map((a) => a.textContent)).toEqual(['운영팀']);
    expect(nav.getByText('회의록').getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('heading', { name: '회의록' })).toBeTruthy();
  });

  it('**메타는 "버전 N · 시각 · 이력 보기" 한 줄이고 버전은 한 곳에만 보인다**. 탭 제목은 페이지 제목', async () => {
    renderPage();
    const meta = (await screen.findByText(/버전 2/)).closest('p')!;
    expect(screen.getAllByText(/버전 2/)).toHaveLength(1);
    expect(meta.className).toBe('doc-meta doc-meta-b');
    expect(within(meta).getByRole('link', { name: '이력 보기' }).getAttribute('href')).toBe('/pages/p1/history');
    expect(meta.querySelector('time')?.getAttribute('datetime')).toBe('2026-09-27T00:00:00.000Z');
    await waitFor(() => expect(document.title).toBe('회의록 - 스페이스 - workfluence'));
  });

  it('**넓게 보기** — 누르면 글 칸이 넓어지고 눌린 상태를 말한다. 브라우저가 기억한다', async () => {
    renderPage();
    const button = await screen.findByRole('button', { name: '넓게 보기' });
    const doc = screen.getByRole('heading', { level: 1 }).closest('article')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(doc.className).toBe('doc doc-main');
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(doc.className).toBe('doc doc-main wide');
    expect(window.localStorage.getItem('wf:read-wide')).toBe('1');
  });

  it('**자동 문서 목차** — 제목(H1~H3)이 2개 이상이면 목차를 그리고, 넓게 보기이거나 제목이 1개 이하면 `aside`까지 감춘다 (F-030)', async () => {
    page = {
      ...basePage,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '1. 사전 확인' }] },
          { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '세부 절차' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '2. 사후 보고' }] },
        ],
      },
    };
    renderPage();
    const toc = await screen.findByRole('navigation', { name: '이 문서의 목차' });
    expect(screen.getByRole('complementary', { name: '문서 목차' })).toBeTruthy();
    expect(within(toc).getAllByRole('button').map((b) => b.textContent)).toEqual(['1. 사전 확인', '세부 절차', '2. 사후 보고']);
    fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
    expect(screen.queryByRole('navigation', { name: '이 문서의 목차' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: '문서 목차' })).toBeNull();
  });

  it('**목차가 없는 페이지(제목 1개 이하)는 `aside`를 그리지 않는다**', async () => {
    renderPage();
    await screen.findByRole('heading', { name: '회의록' });
    expect(screen.queryByRole('complementary', { name: '문서 목차' })).toBeNull();
  });

  it('**빈 제목과 댓글 안 제목을 건너뛰고 정확한 본문 제목으로 이동한다** — 본문 제목에는 위 막대 가림 방지 `scroll-margin-top`이 있다', async () => {
    mockCommentHeading = true;
    page = {
      ...basePage,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '첫 절' }] },
          { type: 'heading', attrs: { level: 2 }, content: [] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '둘째 절' }] },
        ],
      },
    };
    renderPage();
    const toc = await screen.findByRole('navigation', { name: '이 문서의 목차' });
    expect(within(toc).getAllByRole('button').map((b) => b.textContent)).toEqual(['첫 절', '둘째 절']);

    const secondHeading = screen.getByRole('heading', { level: 2, name: '둘째 절' });
    const commentHeading = screen.getByRole('heading', { level: 2, name: '댓글 안 제목' });
    const allH2 = screen.getAllByRole('heading', { level: 2 });
    const emptyHeading = allH2.find((el) => el.textContent === '')!;
    const scrollSecond = vi.fn();
    const scrollEmpty = vi.fn();
    const scrollComment = vi.fn();
    secondHeading.scrollIntoView = scrollSecond;
    emptyHeading.scrollIntoView = scrollEmpty;
    commentHeading.scrollIntoView = scrollComment;

    fireEvent.click(within(toc).getByRole('button', { name: '둘째 절' }));
    expect(scrollSecond).toHaveBeenCalledTimes(1);
    expect(scrollEmpty).not.toHaveBeenCalled();
    expect(scrollComment).not.toHaveBeenCalled();

    // 본문 제목이 위 막대(54px) 아래에 서도록 CSS에 scroll-margin-top이 있어야 한다
    const css = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');
    expect(css).toMatch(/\.doc-body\s+\.ProseMirror[^}]*scroll-margin-top\s*:/);
  });

  it('**자동 목차 강조가 스크롤 위치를 따라온다** — 아래 절로 내렸다가 맨 위로 돌아오면 첫 항목으로 돌아온다', async () => {
    page = {
      ...basePage,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '첫 절' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '둘째 절' }] },
        ],
      },
    };
    renderPage();
    const toc = await screen.findByRole('navigation', { name: '이 문서의 목차' });
    const hFirst = screen.getByRole('heading', { level: 2, name: '첫 절' });
    const hSecond = screen.getByRole('heading', { level: 2, name: '둘째 절' });
    let tops = [120, 620];
    vi.spyOn(hFirst, 'getBoundingClientRect').mockImplementation(() => ({ top: tops[0], bottom: tops[0] + 28, left: 0, right: 0, width: 0, height: 28, x: 0, y: tops[0], toJSON: () => ({}) }));
    vi.spyOn(hSecond, 'getBoundingClientRect').mockImplementation(() => ({ top: tops[1], bottom: tops[1] + 28, left: 0, right: 0, width: 0, height: 28, x: 0, y: tops[1], toJSON: () => ({}) }));

    const btnFirst = within(toc).getByRole('button', { name: '첫 절' });
    const btnSecond = within(toc).getByRole('button', { name: '둘째 절' });
    expect(btnFirst.className).toContain('active');

    // 둘째 절이 상단을 지나도록 스크롤
    tops = [-300, 70];
    fireEvent.scroll(window);
    await waitFor(() => expect(btnSecond.className).toContain('active'));
    expect(btnFirst.className).not.toContain('active');

    // 맨 위로 복귀
    tops = [120, 620];
    fireEvent.scroll(window);
    await waitFor(() => expect(btnFirst.className).toContain('active'));
    expect(btnSecond.className).not.toContain('active');
  });

  it('**끝 가까운 항목을 누르면 직접 스크롤할 때까지 누른 강조가 유지되고, 맨 끝에 닿으면 마지막 항목이 강조된다**', async () => {
    page = {
      ...basePage,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '첫 절' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '둘째 절' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '셋째 절' }] },
        ],
      },
    };
    const origScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    const origInnerH = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    const origScrollH = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollHeight');
    let scrollY = 0;
    const innerH = 900;
    const scrollH = 1600;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => innerH });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => scrollH });

    try {
      renderPage();
      const toc = await screen.findByRole('navigation', { name: '이 문서의 목차' });
      const h1 = screen.getByRole('heading', { level: 2, name: '첫 절' });
      const h2 = screen.getByRole('heading', { level: 2, name: '둘째 절' });
      const h3 = screen.getByRole('heading', { level: 2, name: '셋째 절' });
      // 끝 가까운 셋째 절은 기준선(96px)까지 올라오지 못하고 320px에 멈춘다
      const tops = [-600, -100, 320];
      vi.spyOn(h1, 'getBoundingClientRect').mockImplementation(() => ({ top: tops[0], bottom: tops[0] + 28, left: 0, right: 0, width: 0, height: 28, x: 0, y: tops[0], toJSON: () => ({}) }));
      vi.spyOn(h2, 'getBoundingClientRect').mockImplementation(() => ({ top: tops[1], bottom: tops[1] + 28, left: 0, right: 0, width: 0, height: 28, x: 0, y: tops[1], toJSON: () => ({}) }));
      vi.spyOn(h3, 'getBoundingClientRect').mockImplementation(() => ({ top: tops[2], bottom: tops[2] + 28, left: 0, right: 0, width: 0, height: 28, x: 0, y: tops[2], toJSON: () => ({}) }));
      h3.scrollIntoView = vi.fn();

      const btn2 = within(toc).getByRole('button', { name: '둘째 절' });
      const btn3 = within(toc).getByRole('button', { name: '셋째 절' });

      // 셋째 절 클릭 → 부드러운 스크롤 이벤트가 여러 번 와도 셋째 절 강조를 유지한다
      fireEvent.click(btn3);
      expect(btn3.className).toContain('active');
      scrollY = 400;
      fireEvent.scroll(window);
      expect(btn3.className).toContain('active');
      expect(btn2.className).not.toContain('active');

      // 사용자가 직접 휠로 스크롤하면 잠금이 풀려 현재 위치(둘째 절)를 따라간다
      fireEvent.wheel(window);
      fireEvent.scroll(window);
      await waitFor(() => expect(btn2.className).toContain('active'));
      expect(btn3.className).not.toContain('active');

      // 문서 맨 끝에 닿으면 셋째 절(마지막 항목)을 강조한다
      scrollY = scrollH - innerH;
      fireEvent.scroll(window);
      await waitFor(() => expect(btn3.className).toContain('active'));
      expect(btn2.className).not.toContain('active');
    } finally {
      if (origScrollY) Object.defineProperty(window, 'scrollY', origScrollY);
      if (origInnerH) Object.defineProperty(window, 'innerHeight', origInnerH);
      if (origScrollH) Object.defineProperty(document.documentElement, 'scrollHeight', origScrollH);
    }
  });

  it('**더 보기 메뉴에서 텍스트 복사를 고르면 열기 단추로 초점이 돌아오고, 옮기기는 옮기기 칸으로 간다**', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true });
    renderPage();
    const trigger = await screen.findByRole('button', { name: '문서 더 보기' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const copyItem = within(screen.getByRole('menu', { name: '문서 추가 조치' })).getByRole('menuitem', { name: '텍스트 복사' });
    copyItem.focus();
    fireEvent.click(copyItem);
    await screen.findByRole('status');
    expect(document.activeElement).toBe(trigger);

    // 옮기기는 열기 단추가 아닌 옮기기 칸 안으로 초점이 간다
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu', { name: '문서 추가 조치' })).getByRole('menuitem', { name: '옮기기' }));
    const moveRegion = await screen.findByRole('region', { name: '페이지 옮기기' });
    await waitFor(() => expect(moveRegion.contains(document.activeElement)).toBe(true));
  });

  it('**더 보기 메뉴는 키보드(Enter·화살표·Tab·Esc)로 조작하고, 옮기기를 고르면 초점이 옮기기 칸으로 간다**', async () => {
    renderPage();
    const trigger = await screen.findByRole('button', { name: '문서 더 보기' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = screen.getByRole('menu', { name: '문서 추가 조치' });
    const items = within(menu).getAllByRole('menuitem');
    await waitFor(() => expect(document.activeElement).toBe(items[0]));

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);

    // Tab으로 빠져나가면 메뉴가 닫힌다
    fireEvent.keyDown(menu, { key: 'Tab' });
    expect(screen.queryByRole('menu', { name: '문서 추가 조치' })).toBeNull();

    // 다시 열고 Esc로 닫으면 단추로 초점이 돌아온다
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByRole('menu', { name: '문서 추가 조치' })).toBeTruthy());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '문서 추가 조치' })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // 옮기기를 고르면 초점이 옮기기 칸 안으로 이동한다
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu', { name: '문서 추가 조치' })).getByRole('menuitem', { name: '옮기기' }));
    const moveRegion = await screen.findByRole('region', { name: '페이지 옮기기' });
    await waitFor(() => expect(moveRegion.contains(document.activeElement)).toBe(true));
  });

  describe('텍스트 복사 · 마크다운 복사 (FR-1140)', () => {
    const copyDoc: DocNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '본문 *별*' }] }] };
    const stubClipboard = (writeText: (t: string) => Promise<void>) => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    };

    it('"텍스트 복사"는 제목 + 평문을 넣고 그렇게 말한다', async () => {
      page = { ...basePage, title: '회의록', content: copyDoc };
      const writeText = vi.fn(() => Promise.resolve());
      stubClipboard(writeText);
      renderPage();
      const menu = await openMoreMenu();
      fireEvent.click(within(menu).getByRole('menuitem', { name: '텍스트 복사' }));
      expect((await screen.findByRole('status')).textContent).toBe('텍스트를 복사했다.');
      expect(writeText).toHaveBeenCalledWith(pageText('회의록', copyDoc));
    });

    it('"마크다운 복사"는 마크다운을 넣는다 — 본문의 `*`는 이스케이프된다', async () => {
      page = { ...basePage, title: '회의록', content: copyDoc };
      const writeText = vi.fn(() => Promise.resolve());
      stubClipboard(writeText);
      renderPage();
      const menu = await openMoreMenu();
      fireEvent.click(within(menu).getByRole('menuitem', { name: '마크다운 복사' }));
      await screen.findByRole('status');
      expect(writeText).toHaveBeenCalledWith(pageMarkdown('회의록', copyDoc));
      expect(writeText.mock.calls[0]).toEqual(['# 회의록\n\n본문 \\*별\\*']);
    });

    it('**클립보드가 막히면 조용히 넘어가지 않고 말한다** — 오류 알림띠로(P17 J.5.7)', async () => {
      page = { ...basePage, title: 't', content: copyDoc };
      stubClipboard(() => Promise.reject(new Error('NotAllowedError')));
      renderPage();
      const menu = await openMoreMenu();
      fireEvent.click(within(menu).getByRole('menuitem', { name: '텍스트 복사' }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toMatch(/복사하지 못했다/);
      expect(alert.className).toBe('notice error');
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('**다시 누르면 앞의 말을 지운다** — 막혔다가 되면 오류가 남지 않는다', async () => {
      page = { ...basePage, title: 't', content: copyDoc };
      let allow = false;
      stubClipboard(() => (allow ? Promise.resolve() : Promise.reject(new Error('NotAllowedError'))));
      renderPage();
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '마크다운 복사' }));
      await screen.findByRole('alert');
      allow = true;
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '마크다운 복사' }));
      expect((await screen.findByRole('status')).textContent).toBe('마크다운을 복사했다.');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('클립보드 API가 없는 곳(안전하지 않은 출처)에서는 옛 방식으로 한 번 더 한다', async () => {
      page = { ...basePage, title: 't', content: copyDoc };
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      const exec = vi.fn(() => true);
      Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
      renderPage();
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '텍스트 복사' }));
      await screen.findByRole('status');
      expect(exec).toHaveBeenCalledWith('copy');
      expect(document.querySelector('textarea')).toBeNull();
      exec.mockReturnValue(false);
      fireEvent.click(within(await openMoreMenu()).getByRole('menuitem', { name: '마크다운 복사' }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/복사하지 못했다/);
    });
  });

  it('**삭제는 묻지 않고 지운 뒤 스페이스로 간다** — 휴지통에서 되살린다(J.5.10). 왼쪽 칸에 트리가 바뀌었다고 알린다', async () => {
    const changed = vi.fn();
    const onChanged = (e: Event) => changed((e as CustomEvent<string>).detail);
    window.addEventListener(TREE_CHANGED, onChanged);
    try {
      renderPage();
      const menu = await openMoreMenu();
      fireEvent.click(within(menu).getByRole('menuitem', { name: '삭제' }));
      expect(await screen.findByText('스페이스 화면')).toBeTruthy();
      expect(document.querySelector('dialog')).toBeNull();
      expect(calls.filter((c) => c.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/api/pages/p1' }]);
      expect(changed).toHaveBeenCalledWith('s1');
    } finally {
      window.removeEventListener(TREE_CHANGED, onChanged);
    }
  });

  it('**트리로 다른 페이지로 가는 사이 앞 페이지의 제목·조치를 보이지 않는다** (병합 전 검토 14)', async () => {
    tree = [summary('p1', null, '회의록'), summary('p2', null, '주간 보고'), summary('p3', 'p2', '월요일')];
    const second: PageView = { ...basePage, id: 'p2', title: '주간 보고', currentVersionNo: 5 };
    let answer: (r: Response) => void = () => undefined;
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/pages/p2') {
        calls.push({ method, url });
        if (method === 'DELETE') return Promise.resolve(json(200, { ok: true }));
        return new Promise<Response>((r) => (answer = r));
      }
      return base(input as RequestInfo, init);
    }) as unknown as typeof fetch;
    renderPage();
    await screen.findByRole('heading', { level: 1, name: '회의록' });
    fireEvent.click(screen.getByRole('button', { name: '주간 보고 접기' }));
    expect(screen.queryByRole('link', { name: '월요일' })).toBeNull();

    fireEvent.click(screen.getByRole('link', { name: '주간 보고' }));
    await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: '회의록' })).toBeNull());
    expect(screen.queryByRole('link', { name: '편집' })).toBeNull();
    expect(screen.getByText('불러오는 중…')).toBeTruthy();
    expect(screen.getByRole('button', { name: '주간 보고 펼치기' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('link', { name: '주간 보고' }).getAttribute('aria-current')).toBe('page');
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([]);

    await act(async () => {
      answer(json(200, second));
    });
    expect(await screen.findByRole('heading', { level: 1, name: '주간 보고' })).toBeTruthy();
    const menu = await openMoreMenu();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '삭제' }));
    expect(await screen.findByText('스페이스 화면')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/api/pages/p2' }]);
  });

  it('**열지 못하면 까닭을 알림띠로 말한다** — 흩어진 "← 목록" 링크는 없다(위 막대가 있다)', async () => {
    pageStatus = 404;
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: '페이지를 열 수 없다' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('페이지를 찾을 수 없다');
    expect(screen.queryByRole('link', { name: /목록/ })).toBeNull();
  });
});
