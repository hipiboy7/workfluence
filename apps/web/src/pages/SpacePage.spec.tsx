// @vitest-environment happy-dom
import type { MeView, PageSummary, SpaceMemberView, SpaceView } from '@workfluence/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth';
import { SpacePage } from './SpacePage';

/**
 * 컴포넌트 시험 — 스페이스 화면 (P14 D.2·D.3 · P17 J.6 · F-030 시안 B).
 * 첫 화면은 '문서' 탭만 보이고(문서 목록 + 빠른 제목 거르기), Crew와 관리는 같은 주소 안의 '설정' 탭에 둔다.
 * 새 페이지 폼은 머리 "+ 새 페이지" 단추 또는 `?parent=` / `#new-page`로 펼친다. 서버는 가짜 `fetch`다
 */

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
let members: SpaceMemberView[];
let spaceGets = 0;
let answerSpace: (n: number) => Promise<Response>;
let answerTree: () => PageSummary[];
let answerAddMember: () => Promise<Response>;
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

const me: MeView = { id: 'u1', username: 'owner', displayName: '주인', role: 'member', mustChangePassword: false, grants: [], hasPassword: true };
const space: SpaceView = {
  id: 's1',
  key: 'ABCD',
  name: '운영팀',
  description: '',
  kind: 'team',
  status: 'active',
  suspendedByOwner: false,
  categoryId: null,
  categoryName: null,
  createdBy: 'u1',
  createdByUsername: 'owner',
  createdByName: '주인',
  memberCount: 2,
  myRole: 'owner',
  access: { canRead: true, canWrite: true, canManageMembers: true, canEditInfo: true, canChangeStatus: true, canDelete: false, isOwner: true, crewFrozen: false },
  createdAt: '2026-09-27T00:00:00.000Z',
  updatedAt: '2026-09-27T00:00:00.000Z',
};
const page = (id: string, title: string, parentId: string | null, position: number): PageSummary => ({
  id,
  spaceId: 's1',
  parentId,
  title,
  position,
  currentVersionNo: 1,
  restriction: 'none',
  updatedAt: '2026-09-27T00:00:00.000Z',
});
const tree = [page('p1', '회의록', null, 0), page('p2', '규정', null, 1), page('p11', '9월 회의', 'p1', 0)];
const crew: SpaceMemberView[] = [
  { userId: 'u1', username: 'owner', displayName: '주인', role: 'owner', createdAt: '2026-09-27T00:00:00.000Z' },
  { userId: 'u2', username: 'kim', displayName: '김', role: 'editor', createdAt: '2026-09-27T00:00:00.000Z' },
];

beforeEach(() => {
  calls = [];
  members = crew;
  spaceGets = 0;
  answerSpace = () => Promise.resolve(json(200, space));
  answerTree = () => tree;
  answerAddMember = () => Promise.resolve(json(200, {}));
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, url, body });
    if (url === '/api/auth/me') return Promise.resolve(json(200, me));
    if (url === '/api/spaces/s1') return answerSpace(++spaceGets);
    if (url === '/api/pages?spaceId=s1') return Promise.resolve(json(200, answerTree()));
    if (url === '/api/spaces/s1/members' && method === 'GET') return Promise.resolve(json(200, members));
    if (url === '/api/spaces/s1/members' && method === 'POST') return answerAddMember();
    if (url.startsWith('/api/spaces/s1/members/') && method === 'PATCH') {
      const userId = url.split('/').at(-1);
      members = members.map((m) => (m.userId === userId ? { ...m, role: (body as { role: SpaceMemberView['role'] }).role } : m));
      return Promise.resolve(json(200, {}));
    }
    if (url === '/api/templates' || url === '/api/categories') return Promise.resolve(json(200, []));
    if (url === '/api/pages' && method === 'POST') return Promise.resolve(json(201, page('new', '새 문서', 'p1', 1)));
    return Promise.resolve(json(200, {}));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider>
        <Routes>
          <Route path="/spaces/:id" element={<SpacePage />} />
          <Route path="/pages/:id/edit" element={<p>편집 화면</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
const writes = () => calls.filter((c) => c.method !== 'GET');
const reads = (url: string) => calls.filter((c) => c.method === 'GET' && c.url === url).length;
const where = () => (screen.getByLabelText('위치') as HTMLSelectElement).value;
const openSettingsTab = async () => {
  fireEvent.click(await screen.findByRole('tab', { name: '설정' }));
};
const openDocsTab = () => {
  fireEvent.click(screen.getByRole('tab', { name: /문서/ }));
};
const openNewPageForm = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /새 페이지/ }));
};
const lines = (list: HTMLElement) => [...list.children].map((li) => [li.querySelector('a')?.textContent, (li as HTMLElement).style.marginLeft]);

/** 설정 탭에서 Crew 역할을 바꿔 스페이스를 다시 읽게 한다 */
async function reloadByCrew() {
  const before = spaceGets;
  await openSettingsTab();
  fireEvent.change(await screen.findByLabelText('kim 역할'), { target: { value: 'viewer' } });
  await waitFor(() => expect((screen.getByLabelText('kim 역할') as HTMLSelectElement).value).toBe('viewer'));
  expect(spaceGets).toBe(before + 1);
  await new Promise((r) => setTimeout(r, 30));
}

describe('SpacePage — 첫 화면 문서 탭·빠른 찾기·빈 상태 (F-030)', () => {
  it('**첫 화면은 문서만 보이고 Crew·관리는 설정 탭에 있다** — 빠른 제목 찾기로 문서를 거른다', async () => {
    renderAt('/spaces/s1');
    const dir = await screen.findByRole('list', { name: '스페이스 문서 목록' });
    expect(within(dir).getByRole('link', { name: /회의록/ })).toBeTruthy();
    expect(within(dir).getByRole('link', { name: /규정/ })).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Crew' })).toBeNull();
    expect(screen.queryByLabelText('새 페이지 제목')).toBeNull();

    // 스페이스 안 빠른 제목 거르기
    fireEvent.change(screen.getByLabelText('이 스페이스에서 문서 찾기'), { target: { value: '규정' } });
    expect(within(dir).queryByRole('link', { name: /회의록/ })).toBeNull();
    expect(within(dir).getByRole('link', { name: /규정/ })).toBeTruthy();

    // 설정 탭으로 옮기면 Crew와 관리가 보인다
    await openSettingsTab();
    expect(await screen.findByRole('table', { name: 'Crew' })).toBeTruthy();
  });

  it('**문서가 없으면 빈 상태에 새 페이지 만들기 단추가 자리한다**', async () => {
    answerTree = () => [];
    renderAt('/spaces/s1');
    expect(await screen.findByText('아직 문서가 없다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /새 페이지 만들기/ }));
    const box = await screen.findByLabelText('새 페이지 제목');
    await waitFor(() => expect(document.activeElement).toBe(box));
  });
});

describe('SpacePage — 트리와 하위 페이지', () => {
  it('**트리는 목록 안의 목록이다** — 자식은 부모 줄 안의 목록에 들여쓴다(화면 낭독기가 단계를 읽는다)', async () => {
    renderAt('/spaces/s1');
    const list = await screen.findByRole('list', { name: '페이지 트리' });
    await within(list).findByRole('link', { name: '9월 회의' });
    expect(lines(list)).toEqual([
      ['회의록', '0px'],
      ['규정', '0px'],
    ]);
    const inner = within(list.children[0] as HTMLElement).getByRole('list');
    expect(lines(inner)).toEqual([['9월 회의', '16px']]);
    expect(inner.style.paddingLeft).toBe('0px');
  });

  it('**새 페이지 단추로 폼을 열고 위치를 고르면 그 아래에 만든다** — 기본은 맨 위', async () => {
    renderAt('/spaces/s1');
    await openNewPageForm();
    await screen.findByLabelText('위치');
    expect(where()).toBe('');
    fireEvent.change(screen.getByLabelText('새 페이지 제목'), { target: { value: '새 문서' } });
    fireEvent.change(screen.getByLabelText('위치'), { target: { value: 'p11' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    await screen.findByText('편집 화면');
    expect(writes()[0]).toMatchObject({ method: 'POST', url: '/api/pages', body: { spaceId: 's1', parentId: 'p11', title: '새 문서' } });
  });

  it('**하위 페이지 만들기로 오면(`?parent=`) 폼이 열리고 그 부모를 골라 두고 제목 칸으로 간다** (FR-1500)', async () => {
    renderAt('/spaces/s1?parent=p1');
    const box = await screen.findByLabelText('새 페이지 제목');
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(where()).toBe('p1');
    fireEvent.change(box, { target: { value: '10월 회의' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    await screen.findByText('편집 화면');
    expect(writes()[0].body).toMatchObject({ parentId: 'p1', title: '10월 회의' });
  });

  it('**`?parent=`가 이 스페이스의 트리에 없으면 맨 위** — 칸이 보이는 것과 보내는 것이 같다', async () => {
    renderAt('/spaces/s1?parent=elsewhere');
    const box = await screen.findByLabelText('새 페이지 제목');
    expect(where()).toBe('');
    expect(document.activeElement).not.toBe(box);
    fireEvent.change(box, { target: { value: '새 문서' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    await screen.findByText('편집 화면');
    expect(writes()[0].body).toMatchObject({ parentId: null });
  });
});

describe('SpacePage — 머리와 왼쪽 칸 (P17 J.3.3·J.3.5 · F-030)', () => {
  it('**h1은 이름 하나**이고 종류·분류·중지 배지는 머리 위 메타 줄에, 설명은 아래 줄에 보인다', async () => {
    answerSpace = () => Promise.resolve(json(200, { ...space, status: 'suspended', suspendedByOwner: true, categoryName: '운영', description: '운영 문서' }));
    renderAt('/spaces/s1');
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(h1.textContent).toBe('운영팀');
    const eyebrow = document.querySelector('.space-eyebrow')!;
    expect(eyebrow.textContent).toContain('팀 스페이스');
    expect(eyebrow.textContent).toContain('운영');
    expect(within(eyebrow as HTMLElement).getByText('중지됨 — 읽기만 된다').className).toBe('badge paused');
    expect(h1.parentElement!.querySelector('.description')!.textContent).toBe('운영 문서');
  });

  it('**트리는 왼쪽 칸에 있고, 이 화면이 읽은 것을 넘긴다** — 왼쪽 칸이 스페이스와 트리를 다시 부르지 않는다', async () => {
    renderAt('/spaces/s1');
    const list = await screen.findByRole('list', { name: '페이지 트리' });
    expect(list.closest('.side-inline')).not.toBeNull();
    expect(screen.getAllByRole('list', { name: '페이지 트리' })).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 30));
    expect([reads('/api/spaces/s1'), reads('/api/pages?spaceId=s1')]).toEqual([1, 1]);
  });

  it('**왼쪽 칸의 새 페이지(`#new-page`)로 오면 폼이 열리고 제목 칸으로 간다** — 다시 읽어도 초점을 빼앗지 않는다', async () => {
    renderAt('/spaces/s1#new-page');
    const box = await screen.findByLabelText('새 페이지 제목');
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.closest('form')!.id).toBe('new-page');
    await openSettingsTab();
    const kim = (await screen.findByLabelText('kim 역할')) as HTMLSelectElement;
    kim.focus();
    const before = spaceGets;
    fireEvent.change(kim, { target: { value: 'viewer' } });
    await waitFor(() => expect(kim.value).toBe('viewer'));
    expect(spaceGets).toBe(before + 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement).toBe(kim);
  });

  it('**새 페이지 칸이 이미 열린 채 왼쪽 칸의 새 페이지(`#new-page`)를 다시 눌러도 제목 칸으로 초점이 간다**', async () => {
    render(
      <MemoryRouter initialEntries={['/spaces/s1']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/spaces/:id"
              element={
                <>
                  <SpacePage />
                  <Link to="/spaces/s1#new-page">사이드 새 페이지</Link>
                </>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    await openNewPageForm();
    const box = await screen.findByLabelText('새 페이지 제목');
    await waitFor(() => expect(document.activeElement).toBe(box));
    const filter = screen.getByLabelText('이 스페이스에서 문서 찾기');
    filter.focus();
    expect(document.activeElement).toBe(filter);

    fireEvent.click(screen.getByRole('link', { name: '사이드 새 페이지' }));
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it('**새 페이지 칸이 열린 채 `#new-page`를 눌렀던 뒤 설정 탭에 갔다가 문서 탭을 눌러도 제목 칸이 초점을 빼앗지 않는다**', async () => {
    render(
      <MemoryRouter initialEntries={['/spaces/s1']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/spaces/:id"
              element={
                <>
                  <SpacePage />
                  <Link to="/spaces/s1#new-page">사이드 새 페이지</Link>
                </>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    await openNewPageForm();
    await screen.findByLabelText('새 페이지 제목');
    // 칸이 이미 열린 상태에서 다시 #new-page 진입 — 옛 코드에서는 wantFocus가 true로 남았다
    fireEvent.click(screen.getByRole('link', { name: '사이드 새 페이지' }));

    await openSettingsTab();
    const docsTab = screen.getByRole('tab', { name: /문서/ });
    docsTab.focus();
    fireEvent.click(docsTab);
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement).toBe(docsTab);
    expect(document.activeElement).not.toBe(screen.getByLabelText('새 페이지 제목'));
  });
});

describe('SpacePage — 다시 읽을 때 (Crew를 바꾼 뒤)', () => {
  it('**고른 위치를 되돌리지 않는다** — `?parent=`는 그 값으로 온 때 한 번만 고른다', async () => {
    renderAt('/spaces/s1?parent=p1');
    await screen.findByLabelText('위치');
    await waitFor(() => expect(where()).toBe('p1'));
    fireEvent.change(screen.getByLabelText('위치'), { target: { value: 'p2' } });
    await reloadByCrew();
    openDocsTab();
    expect(where()).toBe('p2');
  });

  it('**고른 부모가 다시 읽은 트리에 없으면 맨 위로 보이고 맨 위로 보낸다** — 그 사이 누가 지웠다', async () => {
    renderAt('/spaces/s1');
    await openNewPageForm();
    fireEvent.change(screen.getByLabelText('위치'), { target: { value: 'p11' } });
    answerTree = () => tree.filter((p) => p.id !== 'p11');
    await reloadByCrew();
    openDocsTab();
    expect(screen.queryByRole('link', { name: '9월 회의' })).toBeNull();
    expect(where()).toBe('');
    fireEvent.change(screen.getByLabelText('새 페이지 제목'), { target: { value: '새 문서' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    await screen.findByText('편집 화면');
    expect(writes().at(-1)).toMatchObject({ url: '/api/pages', body: { parentId: null } });
  });

  it('**늦게 온 옛 읽기는 새 읽기를 덮지 않는다** — 연달아 바꾸면 응답 순서가 뒤바뀐다', async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    answerSpace = (n) =>
      n === 2 ? held.then(() => json(200, { ...space, name: '옛 이름' })) : Promise.resolve(json(200, n === 1 ? space : { ...space, name: '새 이름' }));
    renderAt('/spaces/s1');
    await openSettingsTab();
    fireEvent.change(await screen.findByLabelText('kim 역할'), { target: { value: 'viewer' } });
    await waitFor(() => expect(spaceGets).toBe(2));
    fireEvent.change(screen.getByLabelText('kim 역할'), { target: { value: 'viewer' } });
    await screen.findByRole('heading', { name: '새 이름' });
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('새 이름');
  });
});

describe('SpacePage — 떠 있는 채로 주소가 바뀌면', () => {
  it('**다른 페이지의 하위 페이지 만들기로 다시 오면 그 부모로 바꿔 고른다**', async () => {
    render(
      <MemoryRouter initialEntries={['/spaces/s1?parent=p1']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/spaces/:id"
              element={
                <>
                  <SpacePage />
                  <Link to="/spaces/s1?parent=p2">규정 아래에 만들기</Link>
                </>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    await screen.findByLabelText('위치');
    await waitFor(() => expect(where()).toBe('p1'));
    fireEvent.click(screen.getByRole('link', { name: '규정 아래에 만들기' }));
    await waitFor(() => expect(where()).toBe('p2'));
  });
});

describe('SpacePage — 설정 탭의 Crew 역할 (FR-1512)', () => {
  it('**넣을 때 역할을 고른다** — viewer로도 넣는다', async () => {
    renderAt('/spaces/s1');
    await openSettingsTab();
    await screen.findByLabelText('아이디로 Crew 추가');
    const who = screen.getByLabelText('아이디로 Crew 추가') as HTMLInputElement;
    expect(who.required).toBe(true);
    expect(who.closest('.field')!.querySelector('.field-head .req')!.textContent).toBe('필수');
    expect(screen.getByLabelText('역할').closest('.field')!.querySelector('.req')).toBeNull();
    fireEvent.change(who, { target: { value: 'lee' } });
    fireEvent.change(screen.getByLabelText('역할'), { target: { value: 'viewer' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual({ method: 'POST', url: '/api/spaces/s1/members', body: { username: 'lee', role: 'viewer' } });
  });

  it('**넣은 사람의 역할을 바꾼다** — owner 줄은 고를 수 없다', async () => {
    renderAt('/spaces/s1');
    await openSettingsTab();
    const kim = await screen.findByLabelText('kim 역할');
    expect(screen.queryByLabelText('owner 역할')).toBeNull();
    fireEvent.change(kim, { target: { value: 'viewer' } });
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual({ method: 'PATCH', url: '/api/spaces/s1/members/u2', body: { role: 'viewer' } });
  });

  it('**Crew는 표다** — 이름·아이디·역할 열, owner 줄에는 빼기가 없다', async () => {
    renderAt('/spaces/s1');
    await openSettingsTab();
    const table = await screen.findByRole('table', { name: 'Crew' });
    await within(table).findByText('kim');
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['이름', '아이디', '역할', '조치']);
    const [owner, kim] = within(table).getAllByRole('row').slice(1);
    expect(within(owner).queryByRole('button', { name: '제거' })).toBeNull();
    expect(within(kim).getByRole('button', { name: '제거' }).className).toBe('subtle danger sm');
  });

  it('**Crew에서 빼기는 한 번 더 묻는다** — 그만두면 보내지 않고, 확정하면 뺀다 (J.5.10)', async () => {
    renderAt('/spaces/s1');
    await openSettingsTab();
    fireEvent.click(await screen.findByRole('button', { name: '제거' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('"김"(kim)을(를) 이 스페이스의 Crew에서 뺀다');
    expect(dialog.textContent).toContain('다시 넣으면 돌아온다');
    fireEvent.click(within(dialog).getByRole('button', { name: '그만두기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '제거' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '뺀다' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual({ method: 'DELETE', url: '/api/spaces/s1/members/u2', body: undefined });
  });

  const adminSuspended = (access: Partial<SpaceView['access']>): SpaceView => ({
    ...space,
    status: 'suspended',
    suspendedByOwner: false,
    access: { ...space.access, canWrite: false, canManageMembers: false, canChangeStatus: false, crewFrozen: true, ...access },
  });

  it('**관리자가 건 중지 동안 주인에게는 Crew를 바꾸는 칸이 없고 까닭이 보인다** (P16 FR-1702)', async () => {
    answerSpace = () => Promise.resolve(json(200, adminSuspended({})));
    renderAt('/spaces/s1');
    await openSettingsTab();
    expect(await screen.findByText('관리자가 중지한 스페이스라 Crew를 바꾸지 못한다 — 관리자에게 부탁한다. 다시 쓰게 되면 주인도 바꾼다.')).toBeTruthy();
    expect(screen.getByText(/kim/)).toBeTruthy();
    expect(screen.queryByLabelText('아이디로 Crew 추가')).toBeNull();
    expect(screen.queryByLabelText('kim 역할')).toBeNull();
    expect(screen.queryByRole('button', { name: '제거' })).toBeNull();
  });

  it('주인이 Crew를 바꿀 수 있으면 그 안내가 없다', async () => {
    renderAt('/spaces/s1');
    await openSettingsTab();
    await screen.findByLabelText('아이디로 Crew 추가');
    expect(screen.queryByText(/Crew를 바꾸지 못한다/)).toBeNull();
  });

  it('**주인이 아닌 사람에게는 그 안내가 없다** — viewer는 원래 Crew를 바꾸지 않는다', async () => {
    members = [...crew, { userId: 'u3', username: 'lee', displayName: '이', role: 'viewer', createdAt: '2026-09-27T00:00:00.000Z' }];
    answerSpace = () =>
      Promise.resolve(json(200, { ...adminSuspended({ canEditInfo: false, isOwner: false, crewFrozen: false }), createdBy: 'u9', myRole: 'viewer' }));
    renderAt('/spaces/s1');
    await openSettingsTab();
    await screen.findByText(/lee/);
    expect(screen.queryByText(/Crew를 바꾸지 못한다/)).toBeNull();
    expect(screen.queryByLabelText('아이디로 Crew 추가')).toBeNull();
  });

  it('**주인이 스스로 건 중지에서는 안내가 없고 넣기 칸이 있다** (FR-1701)', async () => {
    answerSpace = () =>
      Promise.resolve(json(200, { ...space, status: 'suspended', suspendedByOwner: true, access: { ...space.access, canWrite: false, crewFrozen: false } }));
    renderAt('/spaces/s1');
    await openSettingsTab();
    await screen.findByLabelText('아이디로 Crew 추가');
    expect(screen.queryByText(/Crew를 바꾸지 못한다/)).toBeNull();
  });

  it('**스스로 풀 수 있는 주인에게는 관리자에게 부탁하라고 하지 않는다**', async () => {
    answerSpace = () => Promise.resolve(json(200, adminSuspended({ canChangeStatus: true })));
    renderAt('/spaces/s1');
    await openSettingsTab();
    expect(await screen.findByText('관리자가 중지한 스페이스라 Crew를 바꾸지 못한다 — 아래 관리 칸의 다시 쓰기로 먼저 풀면 바꾼다.')).toBeTruthy();
    expect(screen.queryByText(/관리자에게 부탁한다/)).toBeNull();
    expect(screen.queryByLabelText('아이디로 Crew 추가')).toBeNull();
  });

  it('**안내는 판정의 `crewFrozen`만 본다**', async () => {
    answerSpace = () => Promise.resolve(json(200, adminSuspended({ crewFrozen: false })));
    renderAt('/spaces/s1');
    await openSettingsTab();
    await screen.findByText(/kim/);
    expect(screen.queryByText(/Crew를 바꾸지 못한다/)).toBeNull();
    expect(screen.queryByLabelText('아이디로 Crew 추가')).toBeNull();
  });

  it('**Crew를 바꾸다 거절되면 지금 상태를 다시 읽는다** — 까닭이 남고 넣기 칸이 안내로 바뀐다', async () => {
    answerSpace = (n) => Promise.resolve(json(200, n === 1 ? space : adminSuspended({})));
    answerAddMember = () => Promise.resolve(json(403, { message: '관리자가 중지한 스페이스다 — Crew는 관리자가 바꾼다' }));
    renderAt('/spaces/s1');
    await openSettingsTab();
    fireEvent.change(await screen.findByLabelText('아이디로 Crew 추가'), { target: { value: 'lee' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    expect(await screen.findByText('관리자가 중지한 스페이스라 Crew를 바꾸지 못한다 — 관리자에게 부탁한다. 다시 쓰게 되면 주인도 바꾼다.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('관리자가 중지한 스페이스다 — Crew는 관리자가 바꾼다');
    expect(screen.getByRole('table', { name: 'Crew' }).closest('section')!.contains(screen.getByRole('alert'))).toBe(true);
    expect(screen.queryByLabelText('아이디로 Crew 추가')).toBeNull();
    expect(spaceGets).toBe(2);
  });
});
