import type { LlmConversationList, LlmConversationSummary, LlmConversationView } from '@workfluence/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { writeClipboard } from '../components/clipboard';
import { useConfirm } from '../components/ConfirmDialog';
import { LlmSavedMessage } from '../components/LlmSavedMessage';
import { LlmSideNav } from '../components/LlmSideNav';
import { EmptyState, Loading, Notice, Page, PageHeader, useFade } from '../components/ui';
import { useDock } from '../dock';
import { SideSlot } from '../layout/AppLayout';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 예전 LLM 질문 (P25_설계서_Dock A절 쟁점 2, FR-2809) — 도킹이 켜진 설치에서 그 전에 쌓인 대화를 **읽고, 지우고, 고정을 푸는** 자리. 묻는 칸·새 대화·
 * 새 고정·지시문 고르기는 그리지 않는다(서버도 409로 막는다). 고정하지 않은 대화는 보존 기간이 지나면 저절로 지워져 이 자리는 비어 간다.
 *
 * 도킹이 꺼져 있으면 대화는 `/llm`에 있다 — 그쪽으로 보낸다
 */
export function LlmBasicPage() {
  const { id } = useParams();
  const { status, ask } = useDock();
  const [failed, setFailed] = useState(false);
  // 주소로 바로 들어오면 아직 모른다. 틀이 이미 묻고 있으면 그 답을 같이 기다린다
  const unknown = !status;
  const check = useCallback(() => {
    setFailed(false);
    void ask().then((s) => setFailed(!s));
  }, [ask]);
  useEffect(() => {
    if (unknown) check();
  }, [unknown, check]);

  if (status && !status.enabled) return <Navigate to={id ? `/llm/${id}` : '/llm'} replace />;
  if (!status) {
    return (
      <Page width="read">
        <SideSlot>{null}</SideSlot>
        {failed ? (
          <Notice kind="error">
            도우미의 상태를 확인하지 못했다{' '}
            <button type="button" className="sm" onClick={check}>
              다시 시도
            </button>
          </Notice>
        ) : (
          <Loading />
        )}
      </Page>
    );
  }
  return <OldConversations id={id} moduleName={status.name} />;
}

function OldConversations({ id, moduleName }: { id: string | undefined; moduleName: string }) {
  const nav = useNavigate();
  const [list, setList] = useState<LlmConversationList | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [conversation, setConversation] = useState<LlmConversationView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useFade(copied, setCopied);
  const [confirm, dialog] = useConfirm();

  const loadList = useCallback(
    () =>
      api<LlmConversationList>('/api/llm/conversations')
        .then((l) => {
          setList(l);
          setListFailed(false);
        })
        .catch((e: unknown) => {
          setError(errText(e));
          setListFailed(true);
        }),
    [],
  );
  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setConversation(null);
    setCopied(null);
    if (!id) return;
    let alive = true;
    setError(null);
    api<LlmConversationView>(`/api/llm/conversations/${encodeURIComponent(id)}`)
      .then((c) => {
        if (alive) setConversation(c);
      })
      .catch((e: unknown) => {
        if (alive) setError(errText(e));
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const act = async (c: LlmConversationSummary, path: string, after: () => void) => {
    setError(null);
    try {
      await api(`/api/llm/conversations/${encodeURIComponent(c.id)}${path}`, { method: 'DELETE' });
      await loadList();
      if (c.id === id) after();
    } catch (e) {
      setError(errText(e));
    }
  };
  // 되돌릴 수 없다 — 새 고정은 받지 않는다. 풀면 보존 기간이 지난 대화는 곧 지워진다
  const unpin = async (c: LlmConversationSummary) => {
    const ok = await confirm({
      title: '고정을 풀까요?',
      body: `"${c.title}" 대화의 고정을 푼다. 다시 고정할 수 없고, 보존 기간이 지나면 지워진다.`,
      confirmLabel: '푼다',
    });
    if (ok) await act(c, '/pin', () => setConversation((v) => v && { ...v, pinned: false }));
  };
  const remove = async (c: LlmConversationSummary) => {
    const ok = await confirm({ title: '이 대화를 지울까요?', body: `"${c.title}" 대화를 지운다. 되살릴 수 없다.`, confirmLabel: '없앤다' });
    if (ok) await act(c, '', () => nav('/llm/basic'));
  };

  const copy = async (text: string) => {
    try {
      await writeClipboard(text);
      setCopied('답을 복사했다');
    } catch {
      setError('복사하지 못했다 — 브라우저가 클립보드를 막았다');
    }
  };

  return (
    <Page className="talk">
      {dialog}
      <SideSlot>
        <LlmSideNav readOnly list={list} failed={listFailed} here="chat" currentId={id} onPin={(c) => void unpin(c)} onRemove={(c) => void remove(c)} />
      </SideSlot>
      <PageHeader title="예전 LLM 질문" description="도우미를 붙이기 전에 LLM에 묻고 받은 대화다. 읽기와 지우기, 고정 풀기만 된다." />
      <Notice kind="info" role={null}>
        여기서는 더 묻지 못한다 — 지금은 도우미가 답한다. <Link to="/llm">{moduleName}(으)로 가기</Link>
      </Notice>
      {error && <Notice kind="error">{error}</Notice>}
      <section aria-label="대화">
        {conversation ? (
          <>
            <h2>{conversation.title}</h2>
            <p className="muted small">
              지시문: {conversation.promptName ?? '(없음)'}
              {conversation.pinned ? ' · 고정' : ''}
            </p>
            <ol className="llm-messages" aria-label="메시지">
              {conversation.messages.map((m) => (
                <LlmSavedMessage key={m.id} message={m} onCopy={(t) => void copy(t)} />
              ))}
            </ol>
          </>
        ) : id ? (
          !error && <Loading />
        ) : (
          list && <EmptyState title={list.items.length ? '대화를 고른다' : '남은 대화가 없다'} description={list.items.length ? '왼쪽 칸에서 읽을 대화를 누른다.' : undefined} />
        )}
        {copied && (
          <p className="copy-toast" role="status">
            {copied}
          </p>
        )}
      </section>
    </Page>
  );
}
