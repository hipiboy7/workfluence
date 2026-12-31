import type { LlmConversationView } from '@workfluence/shared';
import { CopyIcon } from './icons';
import { statusLabel } from './llmStream';
import { StatusBadge } from './ui';

/** 저장된 메시지 한 줄 — LLM 질문과 예전 대화(P25 FR-2809)가 같이 쓴다. 답에는 **답 복사**가 붙는다 */
export function LlmSavedMessage({ message: m, onCopy }: { message: LlmConversationView['messages'][number]; onCopy: (text: string) => void }) {
  const label = statusLabel(m.status);
  return (
    <li className={`llm-msg llm-${m.role}`}>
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
        <button type="button" className="subtle sm" onClick={() => onCopy(m.content)}>
          <CopyIcon /> 답 복사
        </button>
      )}
    </li>
  );
}
