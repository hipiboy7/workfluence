import type { PageRestriction, PageRestrictionDto, PageRestrictionView, SpaceMemberView } from '@workfluence/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { inheritedText } from './restrictionText';
import { Loading, Notice } from './ui';

/** 한 사람에게 준 것. 편집 제한에서는 `view`를 고르지 않은 것으로 본다 — 단계를 오가도 고른 것이 남는다 */
type Pick = 'none' | 'view' | 'edit';
type Loaded = { view: PageRestrictionView; members: SpaceMemberView[] };

/** `helpInherited` — 보기 제한을 물려받는 페이지에서는 "모두"가 상위에서 볼 수 있는 사람까지다 */
const LEVELS: { level: PageRestriction; name: string; help: string; helpInherited?: string }[] = [
  {
    level: 'none',
    name: '제한 없음',
    help: '공간의 Crew가 모두 본다. 고치는 것은 Crew의 자리대로다.',
    helpInherited: '상위에서 볼 수 있는 사람이 모두 본다. 고치는 것은 Crew의 자리대로다.',
  },
  {
    level: 'edit',
    name: '편집 제한',
    help: '모두 보고 댓글을 단다. 고른 사람만 고친다.',
    helpInherited: '상위에서 볼 수 있는 사람이 보고 댓글을 단다. 고른 사람만 고친다.',
  },
  { level: 'view', name: '보기 제한', help: '고른 사람만 본다. 하위 페이지도 함께 가려진다.' },
];

/**
 * 페이지 제한 대화상자 (P23_설계서_Restrict E절, FR-2600·2601). 확인 대화(`ConfirmDialog`)와 같은 `<dialog>` + `showModal()`이다. 연 때의 제한과
 * Crew를 서버에서 새로 받는다 — 화면이 들고 있던 것은 그 사이 바뀌었을 수 있다.
 *
 * 공간의 주인은 목록에 없다(언제나 본다). 거는 사람은 서버가 고칠 사람으로 넣으므로 보이기만 하고 보내지 않는다. **화면에서 바꾸지 않은 사람은 받은
 * 그대로 돌려보내고**, 연 때의 제한을 `expected`로 함께 보낸다 — 그 사이 남이 바꿨으면 서버가 409로 까닭을 말한다
 */
export function RestrictDialog({ pageId, spaceId, meId, onSaved, onClose }: { pageId: string; spaceId: string; meId: string; onSaved: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [level, setLevel] = useState<PageRestriction>('none');
  /** 이 화면에서 고른 것만 — 나머지는 받은 목록(`stored`)이 말한다 */
  const [picks, setPicks] = useState<Readonly<Record<string, Pick>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 저장하는 동안에는 닫지도 다시 보내지도 않는다 — 닫으면 실패한 까닭을 보일 자리가 없다. 다시 그리기 전의 두 번째 누름도 막게 ref로 본다
  const saving = useRef(false);
  const close = useRef(onClose);
  close.current = () => {
    if (!saving.current) onClose();
  };

  useEffect(() => {
    const opener = document.activeElement;
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    cancelRef.current?.focus();
    const onCancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    // Esc를 이어 누르면 브라우저가 cancel을 막아도 스스로 닫는다 — 저장하는 중이면 다시 열고, 아니면 그만둔 것이다. `d.open`이면 정리할 때의
    // `close()`가 늦게 알린 것이다(다시 붙은 뒤)
    const onClosed = () => {
      if (d.open) return;
      if (saving.current) {
        d.showModal();
        cancelRef.current?.focus();
      } else close.current();
    };
    d.addEventListener('cancel', onCancel);
    d.addEventListener('close', onClosed);
    return () => {
      d.removeEventListener('cancel', onCancel);
      d.removeEventListener('close', onClosed);
      if (d.open) d.close();
      // 떨어진 대화는 브라우저가 초점을 돌려놓지 않는다 (P17 병합 전 검토 15 — `ConfirmDialog`)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([api<PageRestrictionView>(`/api/pages/${pageId}/restriction`), api<SpaceMemberView[]>(`/api/spaces/${spaceId}/members`)])
      .then(([view, members]) => {
        if (!alive) return;
        setLoaded({ view, members });
        setLevel(view.level);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [pageId, spaceId]);

  const stored = loaded?.view.people ?? [];
  const members = loaded?.members ?? [];
  const inheriting = (loaded?.view.inheritedFrom.length ?? 0) > 0;
  /** 지금 단계에서 그 사람에게 준 것 — 읽기만 하는 Crew에게 고치기를 두지 않는다(그 사이 자리가 내려갔을 수 있다) */
  const pickOf = (m: SpaceMemberView): Pick => {
    if (m.userId === meId) return 'edit';
    const was = stored.find((s) => s.userId === m.userId);
    const p = picks[m.userId] ?? (was ? (was.canEdit ? 'edit' : 'view') : 'none');
    if (level === 'edit') return p === 'edit' ? 'edit' : 'none';
    return p === 'edit' && m.role === 'viewer' ? 'view' : p;
  };
  const crew = members.filter((m) => m.role !== 'owner');
  /** 표시 이름이 겹치면 아이디로 가른다 */
  const selectName = (m: SpaceMemberView) => (crew.some((o) => o.userId !== m.userId && o.displayName === m.displayName) ? `${m.displayName}(${m.username})의 권한` : `${m.displayName}의 권한`);
  const rows = crew.filter((m) => m.userId === meId || level === 'view' || m.role !== 'viewer');

  /**
   * 보낼 목록. 주인의 줄과, 단계가 그대로일 때 손대지 않은 줄은 받은 값 그대로다 — 자리가 내려가 화면에 없거나 "보기만"으로 보이는 사람도 그렇다.
   * 아무것도 바꾸지 않은 저장이 제한을 바꾸지 않는다
   */
  const toSend = (): PageRestrictionDto['people'] => {
    if (level === 'none') return [];
    const roleOf = new Map(members.map((m) => [m.userId, m.role]));
    const kept = stored
      .filter((p) => p.userId !== meId && roleOf.has(p.userId) && (roleOf.get(p.userId) === 'owner' || (level === loaded?.view.level && picks[p.userId] === undefined)))
      .map((p) => ({ userId: p.userId, canEdit: p.canEdit }));
    const keptIds = new Set(kept.map((p) => p.userId));
    return [...kept, ...rows.filter((m) => m.userId !== meId && !keptIds.has(m.userId) && pickOf(m) !== 'none').map((m) => ({ userId: m.userId, canEdit: pickOf(m) === 'edit' }))];
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (saving.current || !loaded) return;
    const { view } = loaded;
    const expected = view.people ? { level: view.level, people: view.people.map((p) => ({ userId: p.userId, canEdit: p.canEdit })) } : undefined;
    saving.current = true;
    setBusy(true);
    setError(null);
    api<PageRestrictionView>(`/api/pages/${pageId}/restriction`, { method: 'PUT', json: { level, people: toSend(), expected } satisfies PageRestrictionDto })
      .then(() => {
        onSaved();
        // 그 사이 다른 페이지로 가서 떨어졌으면 닫을 것도 없다 — 새 화면이 연 대화를 닫지 않는다
        if (ref.current) onClose();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        saving.current = false;
        setBusy(false);
      });
  };

  const inherited = inheritedText(loaded?.view.inheritedFrom ?? []);
  return (
    <dialog ref={ref} className="confirm restrict" aria-labelledby="restrict-title">
      <form onSubmit={save}>
        <h2 id="restrict-title">페이지 제한</h2>
        {error && <Notice kind="error">{error}</Notice>}
        {!loaded && !error && <Loading />}
        {loaded && (
          <>
            {inherited && <Notice kind="info" role="note">{inherited} 상위와 여기 모두에 고른 사람만 본다.</Notice>}
            <fieldset>
              <legend>누가 보고 고치나</legend>
              {LEVELS.map((l) => (
                <div key={l.level} className="restrict-level">
                  <label>
                    <input type="radio" name="restrict-level" value={l.level} checked={level === l.level} aria-describedby={`restrict-${l.level}-help`} onChange={() => setLevel(l.level)} />
                    {l.name}
                  </label>
                  <p id={`restrict-${l.level}-help`} className="field-help">
                    {inheriting ? (l.helpInherited ?? l.help) : l.help}
                  </p>
                </div>
              ))}
            </fieldset>
            {level === 'view' && (
              <Notice kind="info" role="note">"보기만"은 이 페이지에만 먹는다. 따로 제한하지 않은 하위 페이지는 고치고 옮길 수 있다 — 하위도 막으려면 하위에 따로 건다.</Notice>
            )}
            {level !== 'none' && (
              <fieldset>
                <legend>Crew에서 고르기</legend>
                <ul className="restrict-people">
                  {rows.map((m) => (
                    <li key={m.userId}>
                      <span className="restrict-name">
                        {m.displayName} <span className="muted">{m.userId === meId ? '(나)' : m.username}</span>
                      </span>
                      <select
                        aria-label={selectName(m)}
                        value={pickOf(m)}
                        disabled={m.userId === meId}
                        onChange={(e) => {
                          const v = e.target.value as Pick;
                          setPicks((prev) => ({ ...prev, [m.userId]: v }));
                        }}
                      >
                        <option value="none">고르지 않음</option>
                        {level === 'view' && <option value="view">보기만</option>}
                        {(m.role !== 'viewer' || m.userId === meId) && <option value="edit">고치기</option>}
                      </select>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
          </>
        )}
        <p>공간의 주인과 관리자는 언제나 볼 수 있다.</p>
        <div className="form-actions">
          <button type="button" ref={cancelRef} onClick={() => close.current()}>
            그만두기
          </button>
          <button type="submit" className="primary" disabled={!loaded} aria-busy={busy}>
            저장
          </button>
        </div>
      </form>
    </dialog>
  );
}
