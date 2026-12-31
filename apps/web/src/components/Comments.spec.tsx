// @vitest-environment happy-dom
import type { CommentView, DocNode } from '@workfluence/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Comments } from './Comments';

/**
 * 컴포넌트 시험 — 페이지 보기의 댓글 구획 (P3_설계서_Content 5절 · F-029). 답은 `.comment.reply`로 들고 답에는 답하기가 없다(FR-421).
 * "댓글 쓰기"·"답 쓰기" 제목은 `sr-only`로 남기고 편집기의 `aria-label`과 같은 글이다. **지우기 전에 확인 대화로 묻는다.** 비어 있고 쓸 수 없으면
 * 구획을 그리지 않는다. 편집기는 가짜다. 서버는 가짜 `fetch`다
 */
vi.mock('./Editor', () => ({
  Editor: ({ editable = true, ariaLabel, value }: { editable?: boolean; ariaLabel?: string; value: DocNode }) =>
    editable ? <div role="textbox" aria-label={ariaLabel} /> : <div className="editor readonly">{JSON.stringify(value.content ?? [])}</div>,
}));

const doc = (text: string): DocNode => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const comment = (id: string, parentId: string | null, text: string, canDelete = true): CommentView => ({
  id,
  pageId: 'p1',
  parentId,
  body: doc(text),
  createdBy: 'u1',
  createdByName: '김',
  createdByUsername: 'kim',
  createdAt: '2026-09-27T00:00:00.000Z',
  updatedAt: '2026-09-27T00:00:00.000Z',
  canDelete,
});
let rows: CommentView[] = [];
let getStatus = 200;
type Call = { method: string; url: string };
let calls: Call[] = [];
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  rows = [comment('c1', null, '원 댓글'), comment('c2', 'c1', '답 하나')];
  getStatus = 200;
  calls = [];
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    calls.push({ method, url });
    if (method === 'GET' && url === '/api/pages/p1/comments') {
      return Promise.resolve(getStatus === 200 ? json(200, rows) : json(getStatus, { message: '읽기 실패' }));
    }
    if (method === 'DELETE' && url.startsWith('/api/comments/')) {
      rows = rows.filter((c) => url !== `/api/comments/${c.id}`);
      return Promise.resolve(json(200, { ok: true }));
    }
    return Promise.reject(new Error(`시험에 없는 요청: ${method} ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const deletes = () => calls.filter((c) => c.method === 'DELETE');
const itemOf = (text: string) => screen.getByText(new RegExp(text)).closest('li')!;

describe('Comments', () => {
  it('**답은 클래스로 들이고 답에는 답하기가 없다** (FR-421)', async () => {
    render(<Comments pageId="p1" canWrite />);
    await screen.findByText(/답 하나/);
    expect(itemOf('원 댓글').className).toBe('comment');
    expect(itemOf('답 하나').className).toBe('comment reply');
    expect(itemOf('답 하나').getAttribute('style')).toBeNull();
    expect(screen.getAllByRole('button', { name: '답하기' })).toHaveLength(1);
    expect(within(itemOf('원 댓글')).getByRole('button', { name: '답하기' })).toBeTruthy();
  });

  it('**쓰는 칸의 이름은 제목(`sr-only`)과 입력란 `aria-label`이 같다** — 답하기를 누르면 작성자 이름이 답하는 줄에 보인다 (F-029)', async () => {
    render(<Comments pageId="p1" canWrite />);
    await screen.findByText(/원 댓글/);
    const region = screen.getByRole('region', { name: '댓글' });
    expect(region.querySelector('label')).toBeNull();
    expect(within(region).getByRole('heading', { name: '댓글 쓰기' }).className).toBe('sr-only');
    expect(within(region).getByRole('textbox', { name: '댓글 쓰기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '답하기' }));
    expect(within(region).getByRole('heading', { name: '답 쓰기' })).toBeTruthy();
    expect(within(region).getByRole('textbox', { name: '답 쓰기' })).toBeTruthy();
    expect(within(region).getByText(/김님에게 답하는 중/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(within(region).getByRole('textbox', { name: '댓글 쓰기' })).toBeTruthy();
    // 페이지 보기의 채운 파란 단추는 '편집' 하나만 — 댓글 등록은 기본 단추다
    expect(screen.getByRole('button', { name: '등록' }).className).toBe('');
  });

  it('**지우기 전에 묻는다** — 그만두면 지우지 않는다. 원 댓글이면 답도 안 보이게 된다고 말한다 (J.5.10)', async () => {
    render(<Comments pageId="p1" canWrite />);
    await screen.findByText(/답 하나/);
    fireEvent.click(within(itemOf('원 댓글')).getByRole('button', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog', { name: '이 댓글을 지울까요?' });
    expect(dialog.textContent).toContain('김님의 댓글을 지운다. 화면에서 되살릴 수 없다.');
    expect(dialog.textContent).toContain('달린 답 1개도 보이지 않게 된다.');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '그만두기' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '그만두기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deletes()).toEqual([]);

    fireEvent.click(within(itemOf('답 하나')).getByRole('button', { name: '삭제' }));
    const second = await screen.findByRole('dialog');
    expect(second.textContent).not.toContain('달린 답');
    fireEvent.click(within(second).getByRole('button', { name: '지운다' }));
    await waitFor(() => expect(screen.queryByText(/답 하나/)).toBeNull());
    expect(deletes()).toEqual([{ method: 'DELETE', url: '/api/comments/c2' }]);
  });

  it('지울 수 있는지는 서버의 `canDelete`를 따른다 · 쓸 수 없으면 쓰는 칸과 답하기가 없다', async () => {
    rows = [comment('c1', null, '남의 댓글', false)];
    render(<Comments pageId="p1" canWrite={false} />);
    await screen.findByText(/남의 댓글/);
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
    expect(screen.queryByRole('button', { name: '답하기' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('비어 있고 쓸 수 있으면 구획과 쓰는 칸은 보이고 "없다" 안내문은 없다 (F-029)', async () => {
    rows = [];
    render(<Comments pageId="p1" canWrite />);
    const region = await screen.findByRole('region', { name: '댓글' });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(within(region).getByRole('textbox', { name: '댓글 쓰기' })).toBeTruthy();
    expect(region.textContent).not.toMatch(/없다/);
  });

  it('비어 있고 쓸 수 없으면 구획을 그리지 않는다 (F-029)', async () => {
    rows = [];
    render(<Comments pageId="p1" canWrite={false} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole('region', { name: '댓글' })).toBeNull();
  });

  it('비어 있고 쓸 수 없어도 읽기에 실패하면 오류 알림을 보인다 (F-029)', async () => {
    rows = [];
    getStatus = 500;
    render(<Comments pageId="p1" canWrite={false} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('읽기 실패');
    expect(screen.getByRole('region', { name: '댓글' })).toBeTruthy();
  });
});
