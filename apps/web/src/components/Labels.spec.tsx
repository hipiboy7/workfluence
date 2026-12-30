// @vitest-environment happy-dom
import type { LabelView } from '@workfluence/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Labels } from './Labels';

/**
 * 컴포넌트 시험 — 페이지 보기의 라벨 구획 (P4_설계서_Admin C절 FR-533·534 · F-029). 이름·칩·붙이기가 한 줄에 흐르고, 떼기 단추는
 * × 아이콘과 "{라벨} 떼기" 이름이다. **떼기는 묻지 않는다** — 다시 붙이면 된다. 비어 있고 쓸 수 없으면 구획을 그리지 않는다. 서버는 가짜 `fetch`다
 */

let rows: LabelView[] = [];
let getStatus = 200;
type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  rows = [{ id: 'l1', name: '회의록' }];
  getStatus = 200;
  calls = [];
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { name: string }) : undefined;
    calls.push({ method, url, body });
    if (method === 'GET' && url === '/api/pages/p1/labels') {
      return Promise.resolve(getStatus === 200 ? json(200, rows) : json(getStatus, { message: '읽기 실패' }));
    }
    if (method === 'POST' && url === '/api/pages/p1/labels') {
      rows = [...rows, { id: `l${rows.length + 1}`, name: body?.name ?? '' }];
      return Promise.resolve(json(201, rows[rows.length - 1]));
    }
    if (method === 'DELETE' && url === '/api/pages/p1/labels/l1') {
      rows = rows.filter((l) => l.id !== 'l1');
      return Promise.resolve(json(200, { ok: true }));
    }
    return Promise.reject(new Error(`시험에 없는 요청: ${method} ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderLabels = (canWrite: boolean) =>
  render(
    <MemoryRouter>
      <Labels pageId="p1" canWrite={canWrite} />
    </MemoryRouter>,
  );

describe('Labels', () => {
  it('**라벨은 칩이고 라벨 화면으로 가는 링크다** — 떼기는 묻지 않고 뗀다 (J.5.10)', async () => {
    renderLabels(true);
    const region = screen.getByRole('region', { name: '라벨' });
    const link = await within(region).findByRole('link', { name: '회의록' });
    expect(link.getAttribute('href')).toBe(`/labels/${encodeURIComponent('회의록')}`);
    expect(link.closest('li')?.className).toBe('chip');
    fireEvent.click(within(region).getByRole('button', { name: '회의록 떼기' }));
    await waitFor(() => expect(within(region).queryByRole('link', { name: '회의록' })).toBeNull());
    expect(document.querySelector('dialog')).toBeNull();
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual(['/api/pages/p1/labels/l1']);
  });

  it('**붙이기는 칸 + 단추 한 줄** — 붙인 뒤 칸을 비운다', async () => {
    renderLabels(true);
    await screen.findByRole('link', { name: '회의록' });
    const input = screen.getByLabelText('라벨 붙이기') as HTMLInputElement;
    expect(input.closest('form')?.className).toBe('inline-form');
    fireEvent.change(input, { target: { value: '결산' } });
    fireEvent.click(screen.getByRole('button', { name: '붙이기' }));
    await screen.findByRole('link', { name: '결산' });
    await waitFor(() => expect(input.value).toBe(''));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: '결산' });
  });

  it('쓸 수 없으면 떼기도 붙이기도 없다', async () => {
    renderLabels(false);
    await screen.findByRole('link', { name: '회의록' });
    expect(screen.queryByRole('button', { name: /떼기/ })).toBeNull();
    expect(screen.queryByLabelText('라벨 붙이기')).toBeNull();
  });

  it('비어 있고 쓸 수 있으면 구획과 붙이기 칸은 보이고 "없다" 안내문은 없다 (F-029)', async () => {
    rows = [];
    renderLabels(true);
    const region = await screen.findByRole('region', { name: '라벨' });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(within(region).getByLabelText('라벨 붙이기')).toBeTruthy();
    expect(region.textContent).not.toMatch(/없다/);
  });

  it('비어 있고 쓸 수 없으면 구획을 그리지 않는다 (F-029)', async () => {
    rows = [];
    renderLabels(false);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole('region', { name: '라벨' })).toBeNull();
  });

  it('비어 있고 쓸 수 없어도 읽기에 실패하면 오류 알림을 보인다 (F-029)', async () => {
    rows = [];
    getStatus = 500;
    renderLabels(false);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('읽기 실패');
    expect(screen.getByRole('region', { name: '라벨' })).toBeTruthy();
  });
});
