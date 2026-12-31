import {
  LLM_LIMITS,
  LLM_TIMINGS,
  type LlmConversationList,
  type LlmConversationSummary,
  type LlmConversationView,
  type LlmPromptView,
  type LlmProviderView,
  type LlmStreamEvent,
} from '@workfluence/shared';
import { useCallback, useEffect, useReducer, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { writeClipboard } from '../components/clipboard';
import { useConfirm } from '../components/ConfirmDialog';
import { CopyIcon, SendIcon, StopIcon } from '../components/icons';
import { LlmSideNav } from '../components/LlmSideNav';
import { askLlm, batchLlmEvents, chatReducer, initialChat, statusLabel, waitLabel } from '../components/llmStream';
import { EmptyState, Loading, Notice, Page, PageHeader, StatusBadge, useFade } from '../components/ui';
import { SideSlot } from '../layout/AppLayout';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 빈 대화의 추천 (P24 FR-2705) — 누르면 질문 칸에 첫머리를 넣는다. 보내지는 않는다 */
const HINTS = [
  { title: '회의록 요약', desc: '붙여 넣은 회의록을 결정과 할 일로 나눈다', text: '아래 회의록을 결정한 것과 할 일로 나눠 요약해 줘.\n\n' },
  { title: '문장 다듬기', desc: '뜻은 두고 읽기 쉽게 고친다', text: '아래 글을 뜻은 그대로 두고 읽기 쉽게 다듬어 줘.\n\n' },
  { title: '코드 설명', desc: '무엇을 하는 코드인지 차례로 푼다', text: '아래 코드가 무엇을 하는지 차례로 설명해 줘.\n\n' },
] as const;
/** 추천의 첫머리를 **쓰던 질문 앞에** 붙인다 — 쓰던 글은 지우지 않는다. 이미 추천의 첫머리로 시작하면 그것만 바꾼다 */
const withHint = (text: string, cur: string) => {
  const had = HINTS.find((h) => cur.startsWith(h.text));
  return text + (had ? cur.slice(had.text.length) : cur);
};

type EndEvent = Extract<LlmStreamEvent, { type: 'end' }>;

/** 받고 있는 답 하나 — 어느 대화에서 시작했고 무엇으로 끊나 */
type RunningAsk = { controller: AbortController; conversationId: string | null };

/**
 * **첫 답을 기다린 초** (P12 FR-1300·1301). 이 줄만 1초마다 다시 그린다 — 화면 전체(대화 목록·메시지)를 다시 그리지 않게(P12 코드 리뷰 9).
 * 초는 읽어 주지 않는다(`aria-hidden`) — 답 자리는 읽어 주는 곳이라 1초마다 읽는다. 늦어진다는 알림은 한 번 읽힌다. 서버를 부르지 않는다(NFR-121)
 */
function WaitLabel({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  const w = waitLabel(since, now);
  return (
    <p className="llm-waiting">
      {/* 문구는 한 번 읽히고, 1초마다 바뀌는 초는 읽지 않는다 — 읽는 곳은 부모의 `aria-live` */}
      답변을 기다리고 있습니다<span aria-hidden="true"> · {w.seconds}s</span>
      {w.slow && (
        <>
          <br />
          <strong>답변이 늦어지고 있습니다.</strong>
        </>
      )}
    </p>
  );
}

/**
 * LLM 질문 (P10_설계서_Llm G절, FR-1110~1139 · P17 설계서 J.6 LLM 문맥).
 *
 * 내 대화(고정·최근)와 지켜야 할 상한은 **왼쪽 칸**에 있다(`LlmSideNav` — 틀의 `SideSlot`에 그린다, J.3.3). 본문은 글 칸 폭(`--w-read`)의
 * 메시지와 그 아래의 입력 영역이다. 흐름을 읽고 상태를 바꾸는 규칙은 `components/llmStream.ts`에 있고(브라우저 없이 시험한다), 여기는 그리기와
 * 서버 부르기다.
 *
 * **답을 받는 동안 다른 대화로 옮기지 못한다** — 흘러나오는 답은 시작한 대화의 것이다. 멈추고 옮긴다. 그래도 **페이지를 떠나거나
 * 뒤로 가기·주소로 다른 대화를 열면 받던 답을 멈춘다**(요청을 끊는다 — 서버는 창을 닫은 것처럼 받은 데까지 저장한다, FR-1122).
 * 떠난 흐름의 결과로 화면을 옮기지 않는다 (검토 반영 — 코드 리뷰 1·자체 점검 6).
 */
export function LlmPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [list, setList] = useState<LlmConversationList | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [providers, setProviders] = useState<LlmProviderView[] | null>(null);
  const [prompts, setPrompts] = useState<LlmPromptView[]>([]);
  const [conversation, setConversation] = useState<LlmConversationView | null>(null);
  const [providerId, setProviderId] = useState('');
  const [promptId, setPromptId] = useState('');
  const [question, setQuestion] = useState('');
  const [pageError, setPageError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useFade(copied, setCopied);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [chat, dispatch] = useReducer(chatReducer, initialChat);
  const [confirm, dialog] = useConfirm();
  const running = useRef<RunningAsk | null>(null);
  const busy = chat.phase !== 'idle';

  // 페이지를 떠나면 받던 답을 멈춘다
  useEffect(
    () => () => {
      running.current?.controller.abort();
      running.current = null;
    },
    [],
  );

  const loadList = useCallback(
    () =>
      api<LlmConversationList>('/api/llm/conversations')
        .then((l) => {
          setList(l);
          setListFailed(false);
        })
        .catch((e: unknown) => {
          setPageError(errText(e));
          setListFailed(true);
        }),
    [],
  );

  const loadConversation = useCallback(async (cid: string) => {
    const c = await api<LlmConversationView>(`/api/llm/conversations/${encodeURIComponent(cid)}`);
    setConversation(c);
    // 저장된 대화를 다시 읽었다 — 흘러나오던 것을 내린다
    dispatch({ type: 'settled' });
  }, []);

  useEffect(() => {
    void loadList();
    api<LlmProviderView[]>('/api/llm/providers')
      .then(setProviders)
      .catch((e: unknown) => setPageError(errText(e)));
    api<LlmPromptView[]>('/api/llm/prompts')
      .then(setPrompts)
      .catch(() => undefined);
  }, [loadList]);

  // 주소가 바뀌면 그 대화를 연다. **받는 중에 다른 대화로 옮겼으면**(뒤로 가기·주소 입력) 받던 답을 멈춘다
  useEffect(() => {
    const r = running.current;
    if (r && r.conversationId !== (id ?? null)) {
      r.controller.abort();
      running.current = null;
      dispatch({ type: 'reset' });
    }
    if (!id) {
      setConversation(null);
      return;
    }
    let cancelled = false;
    // 주소의 id는 **풀어서** 온다(`%2F` → `/`) — 경로로 넣을 때 다시 싼다 (보안 검토 — `api()`도 `.`·`..` 조각을 막는다)
    api<LlmConversationView>(`/api/llm/conversations/${encodeURIComponent(id)}`)
      .then((c) => {
        if (cancelled) return;
        setConversation(c);
        dispatch({ type: 'settled' });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setConversation(null);
        setPageError(errText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // LLM을 고른다 — 이어 묻는 대화는 그 대화의 LLM(아직 있으면), 아니면 지금 고른 것, 그것도 없으면 첫째
  useEffect(() => {
    if (!providers?.length) return;
    const fromConversation = conversation?.providerId && providers.some((p) => p.id === conversation.providerId) ? conversation.providerId : null;
    setProviderId((cur) => fromConversation ?? (providers.some((p) => p.id === cur) ? cur : providers[0].id));
  }, [providers, conversation]);

  // 저장되지 않은 질문은 입력칸에 되돌린다 (D.5) — 비어 있을 때만. 그 사이 새로 친 것을 덮지 않는다
  useEffect(() => {
    if (chat.restore) setQuestion((cur) => cur || (chat.restore as string));
  }, [chat.restore]);

  const send = async () => {
    const q = question.trim();
    if (!q || busy || !providerId) return;
    setQuestion('');
    setPageError(null);
    setCopied(null);
    dispatch({ type: 'send', question: q, at: Date.now() });
    const me: RunningAsk = { controller: new AbortController(), conversationId: conversation?.id ?? null };
    running.current = me;
    // 떠났거나 다른 대화로 옮겼으면(`running`이 비었다) 이 흐름은 화면을 바꾸지 않는다
    const mine = () => running.current === me;
    const batch = batchLlmEvents((e) => {
      if (mine()) dispatch({ type: 'event', event: e });
    }, LLM_TIMINGS.renderBatchMs);
    // 콜백 안에서 받은 끝 줄 — 흐름이 끝난 뒤에 읽는다
    const box: { end: EndEvent | null } = { end: null };
    try {
      await askLlm(
        { providerId, question: q, ...(conversation ? { conversationId: conversation.id } : promptId ? { promptId } : {}) },
        (e) => {
          if (e.type === 'end') box.end = e;
          batch.push(e);
        },
        {
          signal: me.controller.signal,
          onOpen: () => {
            if (mine()) dispatch({ type: 'opened' });
          },
        },
      );
      batch.flush();
    } catch (e) {
      batch.cancel();
      if (mine()) dispatch({ type: 'failed', message: errText(e) });
      return;
    } finally {
      if (mine()) running.current = null;
    }
    if (me.controller.signal.aborted) return;
    void loadList();
    const end = box.end;
    if (!end?.saved || !end.conversationId) return;
    if (end.conversationId !== conversation?.id) nav(`/llm/${end.conversationId}`);
    else await loadConversation(end.conversationId).catch((e: unknown) => setPageError(errText(e)));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };

  // Ctrl+Enter(맥은 ⌘+Enter)로 보낸다 — Enter만으로는 줄을 바꾼다(긴 질문을 붙여 넣는다)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void send();
    }
  };

  const stop = () => {
    dispatch({ type: 'stop' });
    // 흐름은 끊지 않는다 — 서버가 저장한 결과를 끝 줄로 받는다 (D.1). 멈출 것이 없었다고 하거나(끝나 가던 중) 닿지 않았으면 다시 누를 수 있게
    api<{ stopped: boolean }>('/api/llm/stop', { method: 'POST' })
      .then((r) => {
        if (!r.stopped) dispatch({ type: 'stop-missed' });
      })
      .catch(() => dispatch({ type: 'stop-missed' }));
  };

  const startNew = () => {
    dispatch({ type: 'reset' });
    setPromptId('');
    setPageError(null);
    nav('/llm');
  };

  const togglePin = async (c: LlmConversationSummary) => {
    setPageError(null);
    try {
      await api(`/api/llm/conversations/${encodeURIComponent(c.id)}/pin`, { method: c.pinned ? 'DELETE' : 'PUT' });
      await loadList();
      if (conversation?.id === c.id) await loadConversation(c.id);
    } catch (e) {
      setPageError(errText(e));
    }
  };

  // 지운 대화는 되살릴 수 없다(휴지통 밖 — 6절 LLM 대화) — 한 번 더 묻는다(P17 J.5.10). 확정 단추는 줄의 "{제목} 지우기"와 겹치지 않는 낱말이다
  const remove = async (c: LlmConversationSummary) => {
    const ok = await confirm({ title: '이 대화를 지울까요?', body: `"${c.title}" 대화를 지운다. 되살릴 수 없다.`, confirmLabel: '없앤다' });
    if (!ok) return;
    setPageError(null);
    try {
      await api(`/api/llm/conversations/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
      await loadList();
      if (conversation?.id === c.id) startNew();
    } catch (e) {
      setPageError(errText(e));
    }
  };

  const copyAnswer = async (text: string) => {
    try {
      await writeClipboard(text);
      setCopied('답을 복사했다');
    } catch {
      setPageError('복사하지 못했다 — 브라우저가 클립보드를 막았다');
    }
  };

  const provider = providers?.find((p) => p.id === providerId);
  const hasMessages = (conversation?.messages.length ?? 0) > 0 || !!chat.live;

  return (
    <Page className="talk">
      {dialog}
      <SideSlot>
        <LlmSideNav
          list={list}
          failed={listFailed}
          here="chat"
          currentId={conversation?.id}
          busy={busy}
          onNew={startNew}
          onPin={(c) => void togglePin(c)}
          onRemove={(c) => void remove(c)}
        />
      </SideSlot>
      <PageHeader title="LLM 질문" description="사내 LLM에 묻는다. 지시문은 새 대화를 시작할 때 고르고, 이어 묻는 대화는 시작할 때의 지시문을 쓴다." />
      {pageError && <Notice kind="error">{pageError}</Notice>}
      {providers && providers.length === 0 && (
        <Notice kind="warning" role={null}>
          등록된 LLM이 없다 — 시스템 관리자에게 등록을 요청한다.
        </Notice>
      )}

      <section aria-label="대화">
        {/* 새 대화에는 제목을 두지 않는다 — 왼쪽 칸의 새 대화 단추와 이름이 겹친다(J.8-1) */}
        {conversation && (
          <>
            <h2>{conversation.title}</h2>
            <p className="muted small">
              지시문: {conversation.promptName ?? '(없음)'}
              {conversation.pinned ? ' · 고정' : ''}
            </p>
          </>
        )}

        {hasMessages ? (
          <ol className="llm-messages" aria-label="메시지">
            {conversation?.messages.map((m) => {
              const label = statusLabel(m.status);
              return (
                <li key={m.id} className={`llm-msg llm-${m.role}`}>
                  <p className="muted small">
                    {m.role === 'user' ? '나' : (m.model ?? 'LLM')}
                    {label && (
                      <>
                        {' '}
                        <StatusBadge kind={m.status === 'failed' ? 'bad' : 'paused'}>{label}</StatusBadge>
                      </>
                    )}
                  </p>
                  <div className="llm-text">{m.content}</div>
                  {m.role === 'assistant' && (
                    <button type="button" className="subtle sm" onClick={() => void copyAnswer(m.content)}>
                      <CopyIcon /> 답 복사
                    </button>
                  )}
                </li>
              );
            })}
            {chat.live && (
              <>
                <li className="llm-msg llm-user">
                  <p className="muted small">나</p>
                  <div className="llm-text">{chat.live.question}</div>
                </li>
                <li className={`llm-msg llm-assistant${busy && chat.live.answer ? ' streaming' : ''}`} aria-live="polite" aria-label="흘러나오는 답">
                  <p className="muted small">
                    {provider?.model ?? 'LLM'}
                    {busy && (
                      <>
                        {' '}
                        <StatusBadge kind="wait">{chat.phase === 'stopping' ? '멈추는 중…' : chat.phase === 'sending' ? '보내는 중…' : '답을 받는 중…'}</StatusBadge>
                      </>
                    )}
                  </p>
                  {/* 멈추는 중이면 보이지 않는다 — 사람이 멈추라고 했는데 "늦어지고 있다"고 말하지 않는다 (P12 코드 리뷰 10) */}
                  {chat.waitingSince !== null && chat.phase !== 'stopping' && <WaitLabel since={chat.waitingSince} />}
                  {chat.live.thinking && (
                    <details className="llm-thinking" open={!chat.live.answer}>
                      <summary>생각 과정 (저장하지 않는다)</summary>
                      <div className="llm-text">{chat.live.thinking.trim()}</div>
                    </details>
                  )}
                  <div className="llm-text">{chat.live.answer.replace(/^\s+/, '')}</div>
                </li>
              </>
            )}
          </ol>
        ) : !id ? (
          <>
            <EmptyState title="아직 주고받은 말이 없다" description="지시문과 LLM을 고르고 아래 칸에 질문을 쓴다. 답은 흘러나오는 대로 보인다." />
            {!!providers?.length && (
              <ul className="talk-hints" aria-label="추천">
                {HINTS.map((h) => (
                  <li key={h.title}>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestion((cur) => withHint(h.text, cur));
                        questionRef.current?.focus();
                      }}
                    >
                      <strong>{h.title}</strong>
                      <span>{h.desc}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          !conversation && !pageError && <Loading />
        )}

        {/* 알림은 조치한 자리(입력 영역) 바로 위에 둔다 (P17 J.5.7) */}
        {chat.error && <Notice kind="error">{chat.error}</Notice>}
        {chat.notice && <Notice kind="info">{chat.notice}</Notice>}
        {copied && (
          <p className="copy-toast" role="status">
            {copied}
          </p>
        )}

        {/* 입력창 한 상자 (P24 FR-2705) — 쓰는 칸, 그 아래 줄에 고르기(왼쪽)와 보내기(오른쪽 끝) */}
        <form className="llm-compose" onSubmit={submit}>
          <div className="compose-box">
            <label className="sr-only" htmlFor="llm-question">
              질문
            </label>
            <textarea
              id="llm-question"
              ref={questionRef}
              rows={2}
              value={question}
              maxLength={LLM_LIMITS.questionMaxChars}
              placeholder="무엇이든 묻는다"
              aria-describedby="llm-question-help"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={onKey}
            />
            <div className="compose-row">
              {!conversation && (
                <span className="compose-chip">
                  <label htmlFor="llm-prompt">지시문</label>
                  <select id="llm-prompt" value={promptId} onChange={(e) => setPromptId(e.target.value)} disabled={busy}>
                    <option value="">(없음)</option>
                    {prompts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              {providers && providers.length > 0 && (
                <span className="compose-chip">
                  <label htmlFor="llm-provider">LLM</label>
                  <select id="llm-provider" value={providerId} onChange={(e) => setProviderId(e.target.value)} disabled={busy}>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              {/* 중지는 보내기와 **다른 자리의 다른 단추**다 — 보내기를 두 번 누른 둘째 번이 중지에 닿지 않게(보내기는 오른쪽 끝 제자리에서 막히고
                  중지는 그 왼쪽에 생긴다). 흐름이 열려야(서버가 자리를 잡아야) 누른다 */}
              <span className="compose-end">
                {busy && (
                  <>
                    <span className="muted small">페이지를 떠나도 멈춘다 — 받은 데까지 저장한다</span>
                    <button type="button" className="stop" onClick={stop} disabled={chat.phase !== 'streaming'} title="중지">
                      <StopIcon />
                      <span className="sr-only">{chat.phase === 'stopping' ? '멈추는 중…' : '중지'}</span>
                    </button>
                  </>
                )}
                <button type="submit" className="send" disabled={busy || !providerId || !question.trim()} title="보내기 (Ctrl+Enter)">
                  <SendIcon />
                  <span className="sr-only">보내기</span>
                </button>
              </span>
            </div>
          </div>
          {/* 안내는 칸 아래 도움말이다 — 자리표시(placeholder)는 쓰기 시작하면 사라진다 (P17 J.5.3) */}
          <p id="llm-question-help" className="compose-help">
            Ctrl+Enter로 보낸다(Enter는 줄 바꿈). 위키 페이지의 '텍스트 복사'·'마크다운 복사'로 가져온 내용을 붙여 넣어도 된다.
          </p>
        </form>
      </section>
    </Page>
  );
}
