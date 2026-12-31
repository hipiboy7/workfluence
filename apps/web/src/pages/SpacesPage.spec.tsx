// @vitest-environment happy-dom
import type { MeView, SpaceAccess, SpaceView } from '@workfluence/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth';
import { SpacesPage } from './SpacesPage';

/**
 * 컴포넌트 시험 — 홈(내 스페이스 목록, P17 J.6 · F-030 시안 B). h1 "스페이스" 하나, 머리 "+ 팀 스페이스 만들기" 단추로 폼을 펼치고,
 * 스페이스 목록은 카드 그리드 + 종류 거르기(전체·팀·개인)다. 기계 키(WF...)를 표에 늘어놓지 않는다. 서버는 가짜 `fetch`다
 */

const NO: SpaceAccess = { canRead: true, canWrite: false, canManageMembers: false, canEditInfo: false, canChangeStatus: false, canDelete: false, isOwner: false, crewFrozen: false };
const space = (over: Partial<SpaceView>): SpaceView => ({
  id: 's1',
  key: 'ABCD',
  name: '운영팀',
  description: '',
  kind: 'team',
  status: 'active',
  suspendedByOwner: false,
  categoryId: null,
  categoryName: null,
  createdBy: 'm1',
  createdByUsername: 'kim',
  createdByName: '김',
  memberCount: 2,
  myRole: 'owner',
  access: NO,
  createdAt: '2026-09-27T00:00:00.000Z',
  updatedAt: '2026-09-27T00:00:00.000Z',
  ...over,
});

let me: MeView;
let personal: SpaceView[];
let team: SpaceView[];
let calls: { method: string; url: string; body: unknown }[];
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  me = { id: 'm1', username: 'kim', displayName: '김', role: 'admin', mustChangePassword: false, grants: [], hasPassword: true };
  personal = [space({ id: 'p1', key: 'KIM1', name: '김의 공간', kind: 'personal', memberCount: 1 })];
  team = [];
  calls = [];
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    calls.push({ method, url, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    if (url === '/api/auth/me') return Promise.resolve(json(200, me));
    if (url === '/api/spaces?scope=personal') return Promise.resolve(json(200, personal));
    if (url === '/api/spaces?scope=team') return Promise.resolve(json(200, team));
    if (method === 'POST' && url === '/api/spaces') {
      team = [space({ id: 't9', key: 'NEW1', name: '새 팀', memberCount: 1 })];
      return Promise.resolve(json(201, team[0]));
    }
    return Promise.reject(new Error(`시험에 없는 요청: ${method} ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <SpacesPage />
      </AuthProvider>
    </MemoryRouter>,
  );

describe('SpacesPage — 홈 (P17 J.6 · F-030)', () => {
  it('**h1은 "스페이스" 하나이고, 위 막대·왼쪽 칸에 있는 메뉴·인사말·로그아웃을 본문에 되풀이하지 않는다** — 관리자라도', async () => {
    renderPage();
    await screen.findByRole('link', { name: '김의 공간' });
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1.map((h) => h.textContent)).toEqual(['스페이스']);
    for (const name of ['사용자 관리', '감사로그', '스페이스 관리', '검색', '휴지통', 'LLM 질문', '운영 설정', 'LLM 연결', '비밀번호 변경']) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
    expect(screen.queryByText(/김님/)).toBeNull();
  });

  it('**스페이스 목록은 카드 그리드다** — 이름 링크·분류/종류·설명·Crew·상태를 보이고 기계 키는 보이지 않으며 종류로 거른다', async () => {
    team = [space({ id: 't1', key: 'OPS1', name: '운영팀', description: '운영 매뉴얼', status: 'suspended', categoryName: '운영', memberCount: 3 })];
    renderPage();
    const firstLink = await screen.findByRole('link', { name: '김의 공간' });
    expect(firstLink.getAttribute('href')).toBe('/spaces/p1');
    const secondLink = screen.getByRole('link', { name: '운영팀' });
    const secondCard = secondLink.closest('article')!;
    expect(secondCard.textContent).toContain('운영');
    expect(secondCard.textContent).toContain('운영 매뉴얼');
    expect(secondCard.textContent).toContain('Crew 3명');
    expect(secondCard.textContent).not.toContain('OPS1');
    expect(within(secondCard).getByText('중지').className).toBe('badge paused');
    expect(within(firstLink.closest('article')!).getByText('활성').className).toBe('badge ok');

    // 종류 거르기: 팀만 보기 → 개인 공간 숨김
    const scopeBar = screen.getByRole('group', { name: '스페이스 종류 거르기' });
    fireEvent.click(within(scopeBar).getByRole('button', { name: '팀 1' }));
    expect(screen.queryByRole('link', { name: '김의 공간' })).toBeNull();
    expect(screen.getByRole('link', { name: '운영팀' })).toBeTruthy();
  });

  it('0건이면 빈 상태를 보이고 팀 스페이스 만들기 단추가 자리한다', async () => {
    personal = [];
    renderPage();
    expect(await screen.findByText('아직 스페이스가 없다.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /팀 스페이스 만들기/ }).length).toBeGreaterThanOrEqual(1);
  });

  it('**설명이 비어 있으면 설명 줄을 그리지 않는다** — "설명이 등록되지 않은 스페이스다."를 보이지 않는다', async () => {
    personal = [space({ id: 'p1', key: 'KIM1', name: '김의 공간', kind: 'personal', description: '' })];
    renderPage();
    const link = await screen.findByRole('link', { name: '김의 공간' });
    const card = link.closest('article')!;
    expect(card.textContent).not.toContain('설명이 등록되지 않은 스페이스다');
    expect(card.querySelector('.space-card-desc')).toBeNull();
  });

  it('**스페이스가 있는데 거르기 결과만 비면 "아직 스페이스가 없다." 대신 거르기 안내를 보이고 전체 보기로 돌아간다**', async () => {
    renderPage();
    await screen.findByRole('link', { name: '김의 공간' });
    const scopeBar = screen.getByRole('group', { name: '스페이스 종류 거르기' });
    fireEvent.click(within(scopeBar).getByRole('button', { name: '팀 0' }));
    expect(screen.queryByText('아직 스페이스가 없다.')).toBeNull();
    expect(screen.getByText('참여 중인 팀 스페이스가 없다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '전체 보기' }));
    expect(screen.getByRole('link', { name: '김의 공간' })).toBeTruthy();
  });

  it('**개인으로 거른 채 팀 스페이스를 만들면 전체로 돌려 방금 만든 스페이스가 바로 보인다**', async () => {
    renderPage();
    await screen.findByRole('link', { name: '김의 공간' });
    const scopeBar = screen.getByRole('group', { name: '스페이스 종류 거르기' });
    fireEvent.click(within(scopeBar).getByRole('button', { name: '개인 1' }));
    fireEvent.click(screen.getByRole('button', { name: /팀 스페이스 만들기/ }));
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '새 팀' } });
    fireEvent.click(within(screen.getByRole('form', { name: '팀 스페이스 만들기' })).getByRole('button', { name: '만들기' }));
    expect(await screen.findByRole('link', { name: '새 팀' })).toBeTruthy();
    expect(within(scopeBar).getByRole('button', { name: /^전체 / }).getAttribute('aria-pressed')).toBe('true');
  });

  it('**팀 스페이스 만들기는 머리 단추로 펼친다** — 라벨 "이름"으로 쓰고 "만들기"를 누르면 만들고 폼을 닫는다', async () => {
    renderPage();
    await screen.findByRole('link', { name: '김의 공간' });
    expect(screen.queryByRole('form', { name: '팀 스페이스 만들기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /팀 스페이스 만들기/ }));
    const form = screen.getByRole('form', { name: '팀 스페이스 만들기' });
    expect(form.className).toBe('inline-form');
    const button = within(form).getByRole('button', { name: '만들기' });
    expect(button.className).toBe('primary');
    const nameBox = screen.getByLabelText('이름') as HTMLInputElement;
    expect(nameBox.required).toBe(true);
    fireEvent.change(nameBox, { target: { value: '새 팀' } });
    fireEvent.click(button);
    expect(await screen.findByRole('link', { name: '새 팀' })).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')).toEqual({ method: 'POST', url: '/api/spaces', body: { name: '새 팀', kind: 'team' } });
    await waitFor(() => expect(screen.queryByRole('form', { name: '팀 스페이스 만들기' })).toBeNull());
  });
});
