// @vitest-environment happy-dom
import type { ChatMessageView, ChatRoomView, ChatServerFrame } from '@workfluence/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPage } from './ChatPage';

// 렌더링마다 같은 객체여야 한다 — 실제 로그인 상태도 바뀌기 전까지 같은 객체다
const AUTH = { me: { id: 'u1', displayName: '나', role: 'member', grants: [] } };
vi.mock('../auth', () => ({ useAuth: () => AUTH }));
// 틀(AppLayout) 없이 그린다 — 왼쪽 칸은 제자리에 그려진다
vi.mock('../layout/AppLayout', () => ({ SideSlot: ({ children }: { children: React.ReactNode }) => <div className="side-inline">{children}</div> }));

/**
 * 컴포넌트 시험 — 채팅 (P21_설계서_Chat G절·FR-2400~2407). 서버는 가짜 `fetch`와 가짜 `WebSocket`이다. 연결의 규칙(재접속·ack·옛 소켓)은
 * `chatLink.spec.ts`가, 실제 서버와의 흐름은 E2E가 본다 — 여기는 **무엇이 그려지고 무엇을 부르나**를 본다.
 */

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {}
  recv(f: ChatServerFrame) {
    act(() => this.onmessage?.({ data: JSON.stringify(f) }));
  }
  drop(code = 1006) {
    act(() => this.onclose?.({ code }));
  }
}

const R1 = '11111111-1111-4111-8111-111111111111';
const R2 = '22222222-2222-4222-8222-222222222222';
const room = (id: string, over: Partial<ChatRoomView> = {}): ChatRoomView => ({
  id,
  kind: 'direct',
  name: null,
  createdBy: 'u1',
  members: [
    { userId: 'u1', username: 'u1', displayName: '나' },
    { userId: 'u2', username: 'u2', displayName: '앨리스' },
  ],
  pastMembers: [],
  lastSeq: 0,
  lastMessageAt: null,
  lastMessage: null,
  unread: 0,
  ...over,
});
const msg = (roomId: string, seq: number, body: string, senderId = 'u2'): ChatMessageView => ({ id: `${roomId}-${seq}`, roomId, seq, senderId, body, kind: 'user', createdAt: '2026-10-12T01:00:00.000Z' });

let rooms: ChatRoomView[];
let messages: Record<string, ChatMessageView[]>;
let calls: { method: string; url: string; body: unknown }[];
const json = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

beforeEach(() => {
  FakeWebSocket.instances = [];
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  rooms = [room(R1, { lastSeq: 2, lastMessage: msg(R1, 2, '두 번째'), unread: 2 }), room(R2, { kind: 'group', name: '팀', members: [{ userId: 'u1', username: 'u1', displayName: '나' }, { userId: 'u3', username: 'u3', displayName: '밥' }] })];
  messages = { [R1]: [msg(R1, 1, '첫 번째'), msg(R1, 2, '<b>두 번째</b>')], [R2]: [] };
  calls = [];
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url === '/api/chat/rooms' && method === 'GET') return Promise.resolve(json(200, { items: rooms }));
    const m = /^\/api\/chat\/rooms\/([^/]+)\/messages\?(.*)$/.exec(url);
    if (m && method === 'GET') {
      const qs = new URLSearchParams(m[2]);
      const after = qs.get('afterSeq');
      const limit = Number(qs.get('limit') ?? 50);
      return Promise.resolve(json(200, { items: (messages[m[1]!] ?? []).filter((x) => (after === null ? true : x.seq > Number(after))).slice(0, limit) }));
    }
    if (/\/read$/.test(url) && method === 'PUT') return Promise.resolve(json(200, { lastReadSeq: body.seq }));
    if (/\/members\/me$/.test(url) && method === 'DELETE') return Promise.resolve(json(200, { ok: true }));
    if (/\/members$/.test(url) && method === 'POST') return Promise.resolve(json(201, room(R2, { kind: 'group', name: '팀', members: [{ userId: 'u1', username: 'u1', displayName: '나' }, { userId: 'u3', username: 'u3', displayName: '밥' }, { userId: 'u2', username: 'u2', displayName: '앨리스' }] })));
    if (url.startsWith('/api/chat/users')) return Promise.resolve(json(200, { items: [{ id: 'u2', displayName: '앨리스' }, { id: 'u3', displayName: '밥' }] }));
    if (url === '/api/chat/rooms' && method === 'POST') return Promise.resolve(json(201, { ...room(R1), created: false }));
    return Promise.resolve(json(404, { message: 'x' }));
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/chat/:id" element={<ChatPage />} />
      </Routes>
    </MemoryRouter>,
  );
const sock = () => FakeWebSocket.instances.at(-1)!;
/** 대화 칸 — 왼쪽 목록의 미리보기와 같은 글이 겹쳐 보이지 않게 */
const pane = () => within(screen.getByRole('region', { name: '대화' }));
const hello = () => sock().recv({ type: 'hello', userId: 'u1', roomIds: [R1, R2] });

describe('방 목록 (FR-2400)', () => {
  it('내 방이 이름과 함께 보이고 안 읽은 수가 붙는다 — 1:1은 상대 이름, 여럿은 방 이름', async () => {
    open('/chat');
    const nav = await screen.findByRole('navigation', { name: '채팅 방 목록' });
    expect(await within(nav).findByText('앨리스')).toBeTruthy();
    expect(within(nav).getByText('팀')).toBeTruthy();
    expect(within(nav).getByLabelText('안 읽은 메시지 2개')).toBeTruthy();
    expect(screen.getByText('방을 고른다')).toBeTruthy();
  });
});

describe('대화 (FR-2403·2405)', () => {
  it('고른 방의 메시지를 번호 순으로 평문으로 그리고 읽음을 알린다 — HTML은 해석하지 않는다', async () => {
    open(`/chat/${R1}`);
    expect(await screen.findByText('첫 번째')).toBeTruthy();
    expect(screen.getByText('<b>두 번째</b>')).toBeTruthy(); // 태그가 글자로 보인다
    await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', url: `/api/chat/rooms/${R1}/read`, body: { seq: 2 } }));
    const nav = screen.getByRole('navigation', { name: '채팅 방 목록' });
    await waitFor(() => expect(within(nav).queryByLabelText(/안 읽은 메시지/)).toBeNull());
  });

  it('**방 주소로 바로 열었을 때 늦게 도착한 방 목록 응답이 읽은 방의 안 읽은 수를 되살리지 않는다**', async () => {
    let releaseRooms!: (r: Response) => void;
    const heldRooms = new Promise<Response>((ok) => (releaseRooms = ok));
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      if (String(input) === '/api/chat/rooms' && (init?.method ?? 'GET') === 'GET') return heldRooms;
      return base(input as RequestInfo, init);
    }) as unknown as typeof fetch;

    open(`/chat/${R1}`);
    await pane().findByText('첫 번째');
    await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', url: `/api/chat/rooms/${R1}/read`, body: { seq: 2 } }));

    // 읽음을 보낸 뒤 그 전에 떠난 방 목록 응답(unread: 2, lastSeq: 2)이 뒤늦게 도착한다
    await act(async () => {
      releaseRooms(json(200, { items: rooms }));
    });
    const nav = await screen.findByRole('navigation', { name: '채팅 방 목록' });
    expect(within(nav).getByText('앨리스')).toBeTruthy();
    expect(within(nav).queryByLabelText(/안 읽은 메시지/)).toBeNull();
  });

  it('**방 목록에서 눌러 열었을 때 늦게 도착한 방 목록 응답이 읽은 방의 안 읽은 수를 되살리지 않는다**', async () => {
    let roomsCall = 0;
    let releaseStale!: (r: Response) => void;
    const staleRooms = new Promise<Response>((ok) => (releaseStale = ok));
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      if (String(input) === '/api/chat/rooms' && (init?.method ?? 'GET') === 'GET') {
        roomsCall++;
        if (roomsCall === 2) return staleRooms;
      }
      return base(input as RequestInfo, init);
    }) as unknown as typeof fetch;

    open('/chat');
    const nav = await screen.findByRole('navigation', { name: '채팅 방 목록' });
    expect(within(nav).getByLabelText('안 읽은 메시지 2개')).toBeTruthy();
    hello();
    // 방을 열기 직전에 출발한 방 목록 요청(unread: 2, lastSeq: 2)
    sock().recv({ type: 'room', roomId: R1, change: 'members' });
    await waitFor(() => expect(roomsCall).toBe(2));

    // 목록에서 눌러 열고 읽음 전송까지 끝낸다
    fireEvent.click(within(nav).getByRole('link', { name: /앨리스/ }));
    await pane().findByText('첫 번째');
    await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', url: `/api/chat/rooms/${R1}/read`, body: { seq: 2 } }));
    await waitFor(() => expect(within(nav).queryByLabelText(/안 읽은 메시지/)).toBeNull());

    // 그 전에 떠난 방 목록 응답이 이제 도착한다
    await act(async () => {
      releaseStale(json(200, { items: rooms }));
    });
    expect(within(nav).queryByLabelText(/안 읽은 메시지/)).toBeNull();
  });

  it('**늦게 도착한 방 목록에 아직 못 받은 새 메시지(lastSeq > 받은 번호)가 있으면 서버의 안 읽은 수를 유지한다**', async () => {
    let releaseRooms!: (r: Response) => void;
    const heldRooms = new Promise<Response>((ok) => (releaseRooms = ok));
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
      if (String(input) === '/api/chat/rooms' && (init?.method ?? 'GET') === 'GET') return heldRooms;
      return base(input as RequestInfo, init);
    }) as unknown as typeof fetch;

    open(`/chat/${R1}`);
    await pane().findByText('첫 번째');
    await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', url: `/api/chat/rooms/${R1}/read`, body: { seq: 2 } }));

    // 서버에는 이 화면이 아직 못 받은 3번 메시지가 더 있다
    await act(async () => {
      releaseRooms(json(200, { items: [room(R1, { lastSeq: 3, lastMessage: msg(R1, 3, '새 글'), unread: 1 }), rooms[1]!] }));
    });
    const nav = await screen.findByRole('navigation', { name: '채팅 방 목록' });
    expect(within(nav).getByLabelText('안 읽은 메시지 1개')).toBeTruthy();
  });

  it('보낸 사람마다 바탕색 클래스가 다르다 — 방 안에서 겹치지 않는다', async () => {
    open(`/chat/${R1}`);
    const first = (await screen.findByText('첫 번째')).closest('li')!;
    const second = screen.getByText('<b>두 번째</b>').closest('li')!;
    const tone = (li: Element) => [...li.classList].find((c) => c.startsWith('tone-'));
    expect(tone(first)).toBeTruthy();
    expect(tone(second)).toBeTruthy();
    if (first.classList.contains('mine') !== second.classList.contains('mine')) expect(tone(first)).not.toBe(tone(second));
  });

  it('안내 줄 프레임은 말풍선이 아니라 가운데 한 줄로 그린다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    sock().recv({ type: 'message', roomId: R1, seq: 3, senderId: 'u2', body: '상대님이 채팅방을 나갔습니다', kind: 'leave', createdAt: '2026-10-12T01:05:00.000Z' });
    const line = await pane().findByText('상대님이 채팅방을 나갔습니다'); // 왼쪽 방 목록의 미리보기에도 같은 글이 있다
    expect(line.closest('li')!.classList.contains('chat-notice')).toBe(true);
    expect(line.closest('li')!.classList.contains('chat-msg')).toBe(false);
  });

  it('나간 사람의 메시지에는 "(나간 사람) 이름"이 남는다 — 이름이 지워지지 않는다 (F-021)', async () => {
    rooms = [room(R2, { kind: 'group', name: '팀', members: [{ userId: 'u1', username: 'u1', displayName: '나' }], pastMembers: [{ userId: 'u3', displayName: '밥' }], lastSeq: 1, lastMessage: msg(R2, 1, '떠나기 전 말', 'u3') })];
    messages[R2] = [msg(R2, 1, '떠나기 전 말', 'u3')];
    open(`/chat/${R2}`);
    expect(await pane().findByText('떠나기 전 말')).toBeTruthy();
    expect(pane().getByText('(나간 사람) 밥')).toBeTruthy(); // 나갔다는 것과 누구였는지가 함께 남는다
    expect(pane().queryByText('(나간 사람)')).toBeNull();
  });

  it('연결이 붙기 전에는 보내지 못하고, 붙으면 보낸다 — 입력칸을 비운다', async () => {
    open(`/chat/${R1}`);
    const box = (await screen.findByLabelText('메시지')) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '안녕하세요' } });
    expect((screen.getByRole('button', { name: '보내기' }) as HTMLButtonElement).disabled).toBe(true);
    hello();
    await waitFor(() => expect((screen.getByRole('button', { name: '보내기' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect(sock().sent).toHaveLength(1);
    expect(JSON.parse(sock().sent[0]!)).toMatchObject({ type: 'send', roomId: R1, body: '안녕하세요' });
    expect(box.value).toBe('');
  });

  it('Enter로 보내고 Shift+Enter는 줄바꿈이다', async () => {
    open(`/chat/${R1}`);
    const box = await screen.findByLabelText('메시지');
    hello();
    fireEvent.change(box, { target: { value: '줄' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(sock().sent).toHaveLength(0);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(sock().sent).toHaveLength(1));
  });

  it('새 메시지 프레임이 오면 그 자리에서 보이고, 다른 방의 것은 그 방의 안 읽은 수를 올린다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    sock().recv({ type: 'message', roomId: R1, seq: 3, senderId: 'u2', body: '방금 온 것', kind: 'user', createdAt: '2026-10-12T01:05:00.000Z' });
    await waitFor(() => expect(pane().getByText('방금 온 것')).toBeTruthy());
    sock().recv({ type: 'message', roomId: R2, seq: 1, senderId: 'u3', body: '팀 소식', kind: 'user', createdAt: '2026-10-12T01:06:00.000Z' });
    const nav = screen.getByRole('navigation', { name: '채팅 방 목록' });
    await waitFor(() => expect(within(nav).getByLabelText('안 읽은 메시지 1개')).toBeTruthy());
  });

  it('같은 번호가 두 번 와도 한 번만 그린다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    const f: ChatServerFrame = { type: 'message', roomId: R1, seq: 3, senderId: 'u2', body: '중복', kind: 'user', createdAt: '2026-10-12T01:05:00.000Z' };
    sock().recv(f);
    sock().recv(f);
    await waitFor(() => expect(pane().getAllByText('중복')).toHaveLength(1));
  });
});

describe('끊김·실패 (G절)', () => {
  it('끊기면 알리고, 다시 붙으면 놓친 메시지를 메운다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    const first = sock();
    first.drop();
    expect(await screen.findByText(/연결이 끊겼다/)).toBeTruthy();
    messages[R1] = [...messages[R1]!, msg(R1, 3, '끊긴 사이에 온 것')];
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(2), { timeout: 3_000 });
    hello();
    expect(await screen.findByText('끊긴 사이에 온 것')).toBeTruthy();
    expect(calls.some((c) => c.url === `/api/chat/rooms/${R1}/messages?afterSeq=2&limit=200`)).toBe(true);
  });

  it('세션이 끝나(4401) 닫히면 다시 로그인하라고 말하고 다시 붙지 않는다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    sock().drop(4401);
    expect(await screen.findByText(/로그인이 끝나/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1_200));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('서버가 그 메시지를 거절하면 까닭을 보이고, 되풀이할 수 있는 실패는 같은 값으로 다시 보낸다', async () => {
    open(`/chat/${R1}`);
    const box = await screen.findByLabelText('메시지');
    hello();
    fireEvent.change(box, { target: { value: '보낼 말' } });
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    const sent = JSON.parse(sock().sent[0]!);
    sock().recv({ type: 'error', code: 'RATE_LIMITED', roomId: R1, clientMsgId: sent.clientMsgId });
    expect(await screen.findByText(/너무 자주 보냈다/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '다시 보내기' }));
    expect(JSON.parse(sock().sent[1]!)).toMatchObject({ body: '보낼 말', clientMsgId: sent.clientMsgId });
    sock().recv({ type: 'ack', clientMsgId: sent.clientMsgId, roomId: R1, seq: 3, createdAt: 't' });
    await waitFor(() => expect(screen.queryByText(/너무 자주 보냈다/)).toBeNull());
  });

  it('본문 문제는 다시 보내기를 주지 않는다 — 고쳐서 새로 보낸다', async () => {
    open(`/chat/${R1}`);
    const box = await screen.findByLabelText('메시지');
    hello();
    fireEvent.change(box, { target: { value: '긴 글' } });
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    sock().recv({ type: 'error', code: 'TOO_LONG', roomId: R1, clientMsgId: JSON.parse(sock().sent[0]!).clientMsgId });
    expect(await screen.findByText(/메시지가 너무 길다/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '다시 보내기' })).toBeNull();
  });
});

describe('새 대화 (FR-2401·2402)', () => {
  it('1:1 — 사람을 고르면 방을 만들고(이미 있으면 그 방) 그 방으로 간다', async () => {
    open('/chat');
    fireEvent.click(await screen.findByRole('button', { name: /새 대화/ }));
    fireEvent.click(await screen.findByRole('button', { name: '앨리스' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: '/api/chat/rooms', body: { kind: 'direct', userId: 'u2' } }));
  });

  it('여럿 — 이름과 사람들을 골라 만든다', async () => {
    open('/chat');
    fireEvent.click(await screen.findByRole('button', { name: /새 대화/ }));
    fireEvent.click(screen.getByLabelText('여럿'));
    const create = screen.getByRole('button', { name: '방 만들기' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('방 이름'), { target: { value: '프로젝트' } });
    fireEvent.click(await screen.findByLabelText('앨리스'));
    fireEvent.click(screen.getByLabelText('밥'));
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: '/api/chat/rooms', body: { kind: 'group', name: '프로젝트', userIds: ['u2', 'u3'] } }));
  });
});

describe('여럿 방의 초대·나가기 (FR-2402)', () => {
  it('여럿 방의 참여자는 사람을 초대한다 — 이미 든 사람은 목록에 없다', async () => {
    open(`/chat/${R2}`);
    fireEvent.click(await screen.findByRole('button', { name: '사람 초대' }));
    const box = await screen.findByRole('region', { name: '사람 초대' });
    expect(await within(box).findByLabelText('앨리스')).toBeTruthy();
    expect(within(box).queryByLabelText('밥')).toBeNull(); // 이미 든 사람
    fireEvent.click(within(box).getByLabelText('앨리스'));
    fireEvent.click(within(box).getByRole('button', { name: '초대' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: `/api/chat/rooms/${R2}/members`, body: { userIds: ['u2'] } }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '사람 초대' })).toBeNull());
    expect(await screen.findByText(/참여자 3명/)).toBeTruthy();
  });

  it('만든 사람이 아니어도 여럿 방이면 초대 단추가 있다. 1:1 방에는 초대도 나가기도 없다', async () => {
    rooms = [room(R2, { kind: 'group', name: '팀', createdBy: 'u3', members: [{ userId: 'u1', username: 'u1', displayName: '나' }, { userId: 'u3', username: 'u3', displayName: '밥' }] }), room(R1)];
    open(`/chat/${R2}`);
    await screen.findByText(/참여자 2명/);
    expect(screen.getByRole('button', { name: '사람 초대' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '방에서 나가기' })).toBeTruthy();
    cleanup();
    open(`/chat/${R1}`);
    await screen.findByLabelText('메시지');
    expect(screen.queryByRole('button', { name: '방에서 나가기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '사람 초대' })).toBeNull();
  });

  it('나가기는 확인을 받고, 나가면 방 목록으로 돌아간다', async () => {
    open(`/chat/${R2}`);
    fireEvent.click(await screen.findByRole('button', { name: '방에서 나가기' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false); // 확인 전에는 보내지 않는다
    fireEvent.click(await screen.findByRole('button', { name: '나간다' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'DELETE', url: `/api/chat/rooms/${R2}/members/me`, body: undefined }));
    expect(await screen.findByText('방을 고른다')).toBeTruthy();
  });
});

describe('놓친 메시지 메우기와 받기 전의 프레임 (코드 리뷰 1·2)', () => {
  it('끊긴 사이 200개를 넘게 쌓였어도 이어서 받아 빈 구간이 없다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    sock().drop();
    messages[R1] = [...messages[R1]!, ...Array.from({ length: 450 }, (_, i) => msg(R1, i + 3, `쌓인 ${i + 3}`))];
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(2), { timeout: 3_000 });
    hello();
    await waitFor(() => expect(pane().getByText('쌓인 452')).toBeTruthy(), { timeout: 3_000 });
    const gets = calls.filter((c) => c.url.startsWith(`/api/chat/rooms/${R1}/messages?afterSeq=`)).map((c) => c.url);
    expect(gets).toEqual([`/api/chat/rooms/${R1}/messages?afterSeq=2&limit=200`, `/api/chat/rooms/${R1}/messages?afterSeq=202&limit=200`, `/api/chat/rooms/${R1}/messages?afterSeq=402&limit=200`]);
    expect(pane().getAllByRole('listitem').length).toBeGreaterThan(450); // 번호가 이어진다
  });

  it('방을 열려고 메시지를 받아 오는 사이에 먼저 도착한 실시간 메시지를 버리지 않는다', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (/\/messages\?/.test(String(input)) && (init?.method ?? 'GET') === 'GET') await gate; // 받아 오는 중
      return (original as typeof fetch)(input as string, init);
    }) as unknown as typeof fetch;
    open(`/chat/${R1}`);
    hello();
    sock().recv({ type: 'message', roomId: R1, seq: 3, senderId: 'u2', body: '먼저 온 것', kind: 'user', createdAt: '2026-10-12T01:05:00.000Z' });
    release();
    await waitFor(() => expect(pane().getByText('첫 번째')).toBeTruthy());
    expect(pane().getByText('먼저 온 것')).toBeTruthy();
  });
});

describe('연결 상한으로 밀려났을 때 (코드 리뷰 4)', () => {
  it('스스로 다시 붙지 않고 알린다 — 누르면 다시 붙는다', async () => {
    open(`/chat/${R1}`);
    await screen.findByText('첫 번째');
    hello();
    sock().drop(4409);
    expect(await screen.findByText(/연결이 너무 많아/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1_200));
    expect(FakeWebSocket.instances).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '다시 연결' }));
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});

describe('받는 사람 고르기 (@ — F-024)', () => {
  const team = () =>
    room(R2, {
      kind: 'group',
      name: '팀',
      members: [
        { userId: 'u1', username: 'u1', displayName: '나' },
        { userId: 'u3', username: 'bob', displayName: '밥' },
        { userId: 'ag', username: 'aiagent', displayName: 'ai agent' },
      ],
    });

  it('맨 앞에 @를 치면 나를 뺀 참여자가 뜨고, Enter로 고르면 "@이름 "이 되고 보내지 않는다 — 보낸 본문에 @이름이 그대로 있다', async () => {
    rooms = [team()];
    open(`/chat/${R2}`);
    const box = (await screen.findByLabelText('메시지')) as HTMLTextAreaElement;
    hello();
    fireEvent.change(box, { target: { value: '@' } });
    const list = screen.getByRole('listbox', { name: '받는 사람' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['밥 bob', 'ai agent aiagent']);
    fireEvent.change(box, { target: { value: '@ai' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('@ai agent ');
    expect(sock().sent).toHaveLength(0);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText('에게 말한다')).toBeTruthy();
    fireEvent.change(box, { target: { value: '@ai agent 오늘 회의 정리해 줘' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(sock().sent).toHaveLength(1));
    expect(JSON.parse(sock().sent[0]!)).toMatchObject({ body: '@ai agent 오늘 회의 정리해 줘' });
  });

  it('아래 화살표·클릭으로 고르고, Esc로 닫는다', async () => {
    rooms = [team()];
    open(`/chat/${R2}`);
    const box = (await screen.findByLabelText('메시지')) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '@' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('@ai agent ');
    fireEvent.change(box, { target: { value: '@' } });
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(box.value).toBe('@밥 ');
    fireEvent.change(box, { target: { value: '@' } });
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true }); // Shift+Tab은 초점을 뒤로 옮기는 길이다 — 고르지 않는다(자체 점검 7)
    expect(box.value).toBe('@');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('대화에서 맨 앞의 @이름은 글자 그대로 남고 강조된다 — 나에게 한 말은 더 눈에 띈다', async () => {
    rooms = [team()];
    messages[R2] = [msg(R2, 1, '@나 확인 부탁', 'u3'), msg(R2, 2, '@ai agent 요약해 줘', 'u3'), msg(R2, 3, '그냥 @밥 아님', 'u3')];
    open(`/chat/${R2}`);
    const toMe = await pane().findByText('@나');
    expect(toMe.className).toBe('chat-to to-me');
    expect(toMe.parentElement!.textContent).toBe('@나 확인 부탁');
    expect(pane().getByText('@ai agent').className).toBe('chat-to');
    expect(pane().getByText('그냥 @밥 아님').querySelector('.chat-to')).toBeNull(); // 맨 앞이 아니면 그냥 글이다
  });

  it('나와 표시 이름이 같은 사람이 있으면 그 이름을 부른 말은 나에게도 한 말로 강조한다 — 이름만으로는 가릴 수 없다(자체 점검 5)', async () => {
    rooms = [room(R2, { kind: 'group', name: '팀', members: [{ userId: 'u9', username: 'other', displayName: '나' }, { userId: 'u1', username: 'u1', displayName: '나' }, { userId: 'u3', username: 'bob', displayName: '밥' }] })];
    messages[R2] = [msg(R2, 1, '@나 확인 부탁', 'u3')];
    open(`/chat/${R2}`);
    expect((await pane().findByText('@나')).className).toBe('chat-to to-me');
  });
});
