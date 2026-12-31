// @vitest-environment happy-dom
import { PAGE_TREE_MAX_DEPTH, type PageSummary } from '@workfluence/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MovePage } from './MovePage';

/**
 * 컴포넌트 시험 — 옮기기 칸 (P14_설계서_Spaces D.2, FR-1501·1502·1504). 자리는 **형제 가운데 몇 번째**(0부터)로 보낸다. 자기와 그 아래는 새 부모로
 * 고를 수 없다(편의 — 판정은 서버). 거절되면 서버의 까닭을 그대로 보인다. 서버는 가짜 `fetch`다
 */

const page = (id: string, parentId: string | null, position: number): PageSummary => ({
  id,
  spaceId: 's1',
  parentId,
  title: id.toUpperCase(),
  position,
  currentVersionNo: 1,
  restriction: 'none',
  updatedAt: '2026-09-27T00:00:00.000Z',
});
const tree = [page('a', null, 0), page('b', null, 1), page('a1', 'a', 0), page('a2', 'a', 1)];

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
let pages: PageSummary[] = tree;
let moveAnswer: { status: number; body: unknown } = { status: 200, body: {} };
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  calls = [];
  pages = tree;
  moveAnswer = { status: 200, body: {} };
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    calls.push({ method, url, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    if (method === 'GET' && url === '/api/pages?spaceId=s1') return Promise.resolve(json(200, pages));
    if (method === 'PATCH' && url.endsWith('/move')) return Promise.resolve(json(moveAnswer.status, moveAnswer.body));
    return Promise.reject(new Error(`시험에 없는 요청: ${method} ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const optionTexts = (label: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.textContent?.trim());
const moves = () => calls.filter((c) => c.method === 'PATCH');

describe('MovePage — 새 부모와 자리', () => {
  it('**구획 폼이고 구역 이름은 제목이 붙인다** — 시험·보조기기가 "페이지 옮기기"로 찾는다. 제약은 칸 아래 도움말로 칸에 이어진다 (P17 J.5.4)', async () => {
    render(<MovePage page={tree[0]} onMoved={vi.fn()} onCancel={vi.fn()} />);
    const region = screen.getByRole('region', { name: '페이지 옮기기' });
    expect(region.querySelector('h2')?.textContent).toBe('페이지 옮기기');
    const parent = await screen.findByLabelText('어디 아래로');
    const help = document.getElementById(parent.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe(`자기 자신과 그 아래로는 옮길 수 없다. 페이지는 ${PAGE_TREE_MAX_DEPTH}단계까지 들어간다.`);
    expect(screen.getByRole('button', { name: '옮기기' }).className).toBe('primary');
  });

  it('**자기와 그 아래는 새 부모로 고를 수 없다** — A를 옮길 때 A·A1·A2가 없다', async () => {
    render(<MovePage page={tree[0]} onMoved={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByLabelText('어디 아래로');
    expect(optionTexts('어디 아래로')).toEqual(['맨 위', 'B']);
  });

  it('**그대로 누르면 지금 자리** — 같은 부모 안에서 자기를 뺀 형제 가운데 몇 번째를 보낸다', async () => {
    const onMoved = vi.fn();
    render(<MovePage page={tree[3]} onMoved={onMoved} onCancel={vi.fn()} />);
    await screen.findByLabelText('자리');
    // A2는 A 아래 두 번째 — 자기를 뺀 형제는 A1 하나, 지금 자리는 "A1 다음"
    expect(optionTexts('자리')).toEqual(['맨 앞', 'A1 다음']);
    expect((screen.getByLabelText('자리') as HTMLSelectElement).value).toBe('1');
    fireEvent.change(screen.getByLabelText('자리'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(moves()).toEqual([{ method: 'PATCH', url: '/api/pages/a2/move', body: { parentId: 'a', position: 0 } }]);
  });

  it('**앞자리에 있으면 기본도 그 자리** — 첫째 자식은 맨 앞(맨 뒤로 보내지 않는다)', async () => {
    render(<MovePage page={tree[2]} onMoved={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByLabelText('자리');
    expect(optionTexts('자리')).toEqual(['맨 앞', 'A2 다음']);
    expect((screen.getByLabelText('자리') as HTMLSelectElement).value).toBe('0');
  });

  it('**다른 부모를 고르면 기본은 맨 뒤** — 그 부모의 형제 수', async () => {
    const onMoved = vi.fn();
    render(<MovePage page={tree[1]} onMoved={onMoved} onCancel={vi.fn()} />);
    await screen.findByLabelText('어디 아래로');
    fireEvent.change(screen.getByLabelText('어디 아래로'), { target: { value: 'a' } });
    expect(optionTexts('자리')).toEqual(['맨 앞', 'A1 다음', 'A2 다음']);
    expect((screen.getByLabelText('자리') as HTMLSelectElement).value).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(moves()[0].body).toEqual({ parentId: 'a', position: 2 });
  });

  it('맨 위로 — 부모는 `null`', async () => {
    render(<MovePage page={tree[2]} onMoved={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByLabelText('어디 아래로');
    fireEvent.change(screen.getByLabelText('어디 아래로'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('자리'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    await waitFor(() => expect(moves()).toHaveLength(1));
    expect(moves()[0].body).toEqual({ parentId: null, position: 1 });
  });

  it('**부모가 목록에 없으면(고아) 맨 위로 친다** — 칸이 보이는 것과 보내는 것이 같다', async () => {
    // 부모가 그 사이 지워져 트리에 없다 — 트리는 이 페이지를 맨 위 단계에 보인다(`flattenTree`)
    const orphan = page('o1', 'gone', 0);
    const withOrphan = [...tree, orphan];
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url: String(input), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
      return Promise.resolve(method === 'GET' ? json(200, withOrphan) : json(200, {}));
    }) as unknown as typeof fetch;
    const onMoved = vi.fn();
    render(<MovePage page={orphan} onMoved={onMoved} onCancel={vi.fn()} />);
    await screen.findByLabelText('어디 아래로');
    expect((screen.getByLabelText('어디 아래로') as HTMLSelectElement).value).toBe('');
    // 맨 위의 형제는 A·B — 다른 부모로 가는 것이라 기본은 맨 뒤
    expect(optionTexts('자리')).toEqual(['맨 앞', 'A 다음', 'B 다음']);
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(moves()).toEqual([{ method: 'PATCH', url: '/api/pages/o1/move', body: { parentId: null, position: 2 } }]);
  });

  it('**거절되면 서버의 까닭을 그대로 보이고 넘어가지 않는다** (FR-1504)', async () => {
    moveAnswer = { status: 400, body: { message: '페이지 트리는 10단계까지다' } };
    const onMoved = vi.fn();
    render(<MovePage page={tree[1]} onMoved={onMoved} onCancel={vi.fn()} />);
    await screen.findByLabelText('어디 아래로');
    fireEvent.change(screen.getByLabelText('어디 아래로'), { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('페이지 트리는 10단계까지다');
    expect(onMoved).not.toHaveBeenCalled();
  });

  it('**볼 수 없는 하위 때문에 막히면 서버의 까닭을 그대로 보인다** — 화면에는 그 하위가 없어 말하지 않으면 고장으로 보인다 (P23 D.4-4)', async () => {
    const message = `볼 수 없는 하위 페이지 때문에 페이지 트리 깊이는 ${PAGE_TREE_MAX_DEPTH}를 넘을 수 없다 — 공간의 주인에게 묻는다`;
    moveAnswer = { status: 400, body: { message } };
    const onMoved = vi.fn();
    render(<MovePage page={tree[1]} onMoved={onMoved} onCancel={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('어디 아래로'), { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: '옮기기' }));
    const alert = await screen.findByRole('alert');
    expect([alert.className, alert.textContent]).toEqual(['notice error', message]);
    expect(onMoved).not.toHaveBeenCalled();
  });

  it('닫기', async () => {
    const onCancel = vi.fn();
    render(<MovePage page={tree[0]} onMoved={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(await screen.findByRole('button', { name: '닫기' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('**열리면 트리를 읽은 뒤 "어디 아래로" 칸으로 초점이 간다**', async () => {
    render(<MovePage page={tree[0]} onMoved={vi.fn()} onCancel={vi.fn()} />);
    const parent = await screen.findByLabelText('어디 아래로');
    await waitFor(() => expect(document.activeElement).toBe(parent));
  });
});

describe('MovePage — 물려받는 보기 제한이 바뀌면 옮기기 전에 말한다 (P23 FR-2607)', () => {
  const view = (p: PageSummary): PageSummary => ({ ...p, restriction: 'view' });
  // 가(보기 제한) ▸ 가1 ▸ 가11 · 나(보기 제한) · 다 · 라(편집 제한)
  const ga = view(page('가', null, 0));
  const ga1 = page('가1', '가', 0);
  const ga11 = page('가11', '가1', 0);
  const na = view(page('나', null, 1));
  const da = page('다', null, 2);
  const ra: PageSummary = { ...page('라', null, 3), restriction: 'edit' };
  const open = async (moving: PageSummary, to: string, all: PageSummary[] = [ga, ga1, ga11, na, da, ra]) => {
    pages = all;
    render(<MovePage page={moving} onMoved={vi.fn()} onCancel={vi.fn()} />);
    const select = await screen.findByLabelText('어디 아래로');
    // 고르기 전 — 지금 자리면 바뀌는 것이 없다
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(select, { target: { value: to } });
    return screen.queryByRole('status');
  };

  it('**물려받던 것이 모두 사라지면** 공간의 모두가 볼 수 있게 된다 — 옮기기 단추 앞의 알림띠', async () => {
    const notice = await open(ga11, '다');
    expect(notice?.textContent).toBe('옮기면 공간의 모두가 볼 수 있게 된다 — 상위 페이지 ‘가’의 제한을 더 물려받지 않는다.');
    expect(notice?.className).toBe('notice warning');
    expect(notice!.compareDocumentPosition(screen.getByRole('button', { name: '옮기기' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 되돌려 고르면 사라진다
    fireEvent.change(screen.getByLabelText('어디 아래로'), { target: { value: '가1' } });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('**늘기만 하면** 고른 사람만 볼 수 있게 된다 — 새 부모 자신의 제한도 센다', async () => {
    expect((await open(da, '나'))?.textContent).toBe('옮기면 고른 사람만 볼 수 있게 된다 — 상위 페이지 ‘나’의 제한을 물려받는다.');
  });

  it('**다른 제한으로 갈아타면** 볼 수 있는 사람이 달라진다', async () => {
    expect((await open(ga1, '나'))?.textContent).toBe('옮기면 볼 수 있는 사람이 달라진다 — 물려받는 상위 페이지의 제한이 바뀐다.');
  });

  it('**자기도 보기 제한이면 모두에게 열린다고 말하지 않는다** — 직접 건 것은 따라간다', async () => {
    const own = view(ga1);
    expect((await open(own, '다', [ga, own, da]))?.textContent).toBe('옮기면 볼 수 있는 사람이 달라진다 — 물려받는 상위 페이지의 제한이 바뀐다.');
  });

  it('물려받는 것이 그대로면 말하지 않는다 — 같은 상위 안에서 옮기기, 편집 제한(물려받지 않는다) 아래로 옮기기', async () => {
    expect(await open(ga11, '가')).toBeNull();
    cleanup();
    expect(await open(da, '라')).toBeNull();
  });
});
