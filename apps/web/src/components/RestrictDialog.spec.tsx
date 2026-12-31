// @vitest-environment happy-dom
import type { PageRestrictionView, SpaceMemberView } from '@workfluence/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestrictDialog } from './RestrictDialog';

/** 컴포넌트 시험 — 페이지 제한 대화상자 (P23_설계서_Restrict E절, FR-2600·2601). 서버는 가짜 `fetch`다 */
const VIEW_ONLY = /^"보기만"은 이 페이지에만 먹는다\. 따로 제한하지 않은 하위 페이지는 고치고 옮길 수 있다/;
const member = (userId: string, displayName: string, role: SpaceMemberView['role']): SpaceMemberView => ({ userId, username: userId, displayName, role, createdAt: '2026-12-31T00:00:00.000Z' });
const CREW = [member('o', '주인', 'owner'), member('me', '나나', 'editor'), member('e', '편집자', 'editor'), member('v', '독자', 'viewer')];
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Response;

let now: PageRestrictionView;
let refuse: string | null;
let sent: unknown[];
let crew: SpaceMemberView[];
/** 저장의 답을 붙잡아 둔다 — 부르면 답한다 */
let hold: Promise<void> | null;
const onSaved = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  now = { level: 'none', inheritedFrom: [], canRestrict: true, people: [] };
  refuse = null;
  sent = [];
  crew = CREW;
  hold = null;
  onSaved.mockReset();
  onClose.mockReset();
  globalThis.fetch = vi.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/spaces/s1/members') return Promise.resolve(json(200, crew));
    if (url === '/api/pages/p1/restriction' && init?.method === 'PUT') {
      sent.push(JSON.parse(String(init.body)));
      const answer = refuse ? json(409, { message: refuse }) : json(200, now);
      return (hold ?? Promise.resolve()).then(() => answer);
    }
    if (url === '/api/pages/p1/restriction') return Promise.resolve(json(200, now));
    return Promise.reject(new Error(`시험에 없는 요청: ${url}`));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = async (meId = 'me') => {
  render(<RestrictDialog pageId="p1" spaceId="s1" meId={meId} onSaved={onSaved} onClose={onClose} />);
  await screen.findByRole('radio', { name: '제한 없음' });
  return screen.getByRole('dialog', { name: '페이지 제한' });
};
const level = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const helpOf = (name: string) => document.getElementById(screen.getByRole('radio', { name }).getAttribute('aria-describedby')!)!.textContent;
const selectOf = (name: string) => screen.queryByRole('combobox', { name: `${name}의 권한` }) as HTMLSelectElement | null;
const optionsOf = (name: string) => [...selectOf(name)!.options].map((o) => o.textContent);
const pick = (name: string, value: string) => fireEvent.change(selectOf(name)!, { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: '저장' }));

describe('RestrictDialog', () => {
  it('**단계 셋과 설명** — 제한 없음이면 사람 칸이 없고, 주인과 관리자는 언제나 본다고 늘 말한다', async () => {
    const dialog = await open();
    expect((screen.getByRole('radio', { name: '제한 없음' }) as HTMLInputElement).checked).toBe(true);
    expect(helpOf('제한 없음')).toBe('공간의 Crew가 모두 본다. 고치는 것은 Crew의 자리대로다.');
    expect(helpOf('편집 제한')).toBe('모두 보고 댓글을 단다. 고른 사람만 고친다.');
    expect(helpOf('보기 제한')).toBe('고른 사람만 본다. 하위 페이지도 함께 가려진다.');
    expect(within(dialog).queryByRole('group', { name: 'Crew에서 고르기' })).toBeNull();
    expect(within(dialog).getByText('공간의 주인과 관리자는 언제나 볼 수 있다.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '그만두기' }));
  });

  it('**보기 제한** — 주인은 줄이 없고, 나는 늘 고치기이고, 읽기만 하는 Crew에게는 고치기가 없다. "보기만"의 뜻을 고르는 자리에서 말한다', async () => {
    await open();
    level('보기 제한');
    expect(selectOf('주인')).toBeNull();
    expect(selectOf('나나')!.value).toBe('edit');
    expect(selectOf('나나')!.disabled).toBe(true);
    expect(screen.getByText('(나)')).toBeTruthy();
    expect(optionsOf('편집자')).toEqual(['고르지 않음', '보기만', '고치기']);
    expect(optionsOf('독자')).toEqual(['고르지 않음', '보기만']);
    expect(screen.getByText(VIEW_ONLY)).toBeTruthy();

    pick('편집자', 'edit');
    pick('독자', 'view');
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    // 거는 사람은 보내지 않는다 — 서버가 넣는다
    expect(sent).toEqual([{ level: 'view', people: [{ userId: 'e', canEdit: true }, { userId: 'v', canEdit: false }], expected: { level: 'none', people: [] } }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('**편집 제한** — 읽기만 하는 Crew는 줄이 없고 "보기만"도 없다. 고른 사람만 보낸다', async () => {
    await open();
    level('편집 제한');
    expect(selectOf('독자')).toBeNull();
    expect(optionsOf('편집자')).toEqual(['고르지 않음', '고치기']);
    expect(screen.queryByText(VIEW_ONLY)).toBeNull();
    save();
    await waitFor(() => expect(sent).toEqual([{ level: 'edit', people: [], expected: { level: 'none', people: [] } }]));
  });

  it('**걸려 있던 것을 보이고, 단계를 오가도 고른 것이 남는다.** 편집 제한에서 "보기만"은 고르지 않은 것이다', async () => {
    now = { ...now, level: 'view', people: [{ userId: 'e', username: 'e', displayName: '편집자', canEdit: false }] };
    await open();
    expect((screen.getByRole('radio', { name: '보기 제한' }) as HTMLInputElement).checked).toBe(true);
    expect(selectOf('편집자')!.value).toBe('view');
    level('편집 제한');
    expect(selectOf('편집자')!.value).toBe('none');
    level('보기 제한');
    expect(selectOf('편집자')!.value).toBe('view');
  });

  it('**풀면 빈 목록을 보낸다**', async () => {
    now = { ...now, level: 'view', people: [{ userId: 'e', username: 'e', displayName: '편집자', canEdit: true }] };
    await open();
    level('제한 없음');
    save();
    await waitFor(() => expect(sent).toEqual([{ level: 'none', people: [], expected: { level: 'view', people: [{ userId: 'e', canEdit: true }] } }]));
  });

  it('**Crew가 아닌 관리자가 걸면** 바꿀 수 없는 줄이 없다', async () => {
    await open('admin');
    level('편집 제한');
    expect(selectOf('나나')!.disabled).toBe(false);
    expect(screen.queryByText('(나)')).toBeNull();
  });

  it('**물려받은 상위의 이름을 말한다**', async () => {
    now = { ...now, inheritedFrom: [{ id: 'a', title: '인사' }] };
    await open();
    expect(screen.getByText('상위 페이지 ‘인사’의 제한을 물려받았다. 상위와 여기 모두에 고른 사람만 본다.')).toBeTruthy();
    // 상위에서 가려진 사람은 여기서도 못 본다 — "모두 본다"고 말하지 않는다
    expect(helpOf('제한 없음')).toBe('상위에서 볼 수 있는 사람이 모두 본다. 고치는 것은 Crew의 자리대로다.');
    expect(helpOf('편집 제한')).toBe('상위에서 볼 수 있는 사람이 보고 댓글을 단다. 고른 사람만 고친다.');
    expect(helpOf('보기 제한')).toBe('고른 사람만 본다. 하위 페이지도 함께 가려진다.');
  });

  it('**실패하면 서버의 까닭을 대화상자 안에 보이고 닫지 않는다** — 고쳐서 다시 보낼 수 있다', async () => {
    refuse = '그 사이 다른 사람이 제한을 바꿨다';
    const dialog = await open();
    level('편집 제한');
    save();
    expect((await within(dialog).findByRole('alert')).textContent).toBe(refuse);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    refuse = null;
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('**아무것도 바꾸지 않고 저장하면 받은 목록이 그대로 간다** — 줄이 없는 주인과 자리가 내려간 사람도 빠지지 않는다', async () => {
    const person = (userId: string, canEdit: boolean) => ({ userId, username: userId, displayName: userId, canEdit });
    now = { ...now, level: 'edit', people: [person('o', true), person('e', true), person('v', true)] };
    await open();
    expect(selectOf('주인')).toBeNull();
    expect(selectOf('독자')).toBeNull();
    save();
    const same = [{ userId: 'o', canEdit: true }, { userId: 'e', canEdit: true }, { userId: 'v', canEdit: true }];
    await waitFor(() => expect(sent).toEqual([{ level: 'edit', people: same, expected: { level: 'edit', people: same } }]));
  });

  it('**단계를 바꾸고 사람을 빼도 주인의 줄은 돌려보낸다**. 사람 목록을 받지 못했으면 `expected`를 보내지 않는다', async () => {
    const person = (userId: string, canEdit: boolean) => ({ userId, username: userId, displayName: userId, canEdit });
    now = { ...now, level: 'edit', people: [person('o', true), person('e', true)] };
    await open();
    level('보기 제한');
    pick('편집자', 'none');
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ level: 'view', people: [{ userId: 'o', canEdit: true }] });
    cleanup();

    now = { ...now, level: 'none', people: null };
    await open();
    save();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ level: 'none', people: [] });
  });

  it('**표시 이름이 겹치는 사람만 아이디로 가른다**', async () => {
    crew = [...CREW, { ...member('e2', '편집자', 'editor') }];
    await open();
    level('보기 제한');
    expect(screen.getAllByRole('combobox').map((s) => s.getAttribute('aria-label'))).toEqual(['나나의 권한', '편집자(e)의 권한', '독자의 권한', '편집자(e2)의 권한']);
  });

  it('**저장하는 동안에는 두 번 보내지 않고 닫히지 않는다** — 브라우저가 스스로 닫아도 다시 연다. 끝나면 닫는다', async () => {
    let release: () => void = () => undefined;
    hold = new Promise((r) => (release = r));
    const dialog = (await open()) as HTMLDialogElement;
    level('편집 제한');
    const form = dialog.querySelector('form')!;
    // 한 묶음으로 — 다시 그려지기 전의 두 번째 누름
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    save();
    fireEvent.click(screen.getByRole('button', { name: '그만두기' }));
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      // Chromium은 Esc를 이어 누르면 cancel을 막아도 닫는다
      dialog.close();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sent).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('**저장하는 중이 아닌데 브라우저가 스스로 닫으면 그만둔 것이다** — 떼어 낼 때의 닫기는 알리지 않는다', async () => {
    const dialog = (await open()) as HTMLDialogElement;
    await act(async () => {
      dialog.close();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    dialog.showModal();
    cleanup();
    await new Promise((r) => setTimeout(r, 0));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('**그만두기와 Esc는 보내지 않고 닫는다**', async () => {
    const dialog = await open();
    fireEvent.click(screen.getByRole('button', { name: '그만두기' }));
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([]);
  });
});
