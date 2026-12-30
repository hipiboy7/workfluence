import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { LabelView } from '@workfluence/shared';
import { api } from '../api';
import { CloseIcon } from './icons';
import { Notice } from './ui';

/**
 * 페이지의 라벨 (P4_설계서_Admin C절, FR-533·534 · F-029).
 *
 * 페이지 보기의 한 구획이다 — 카드 없이 위 1px 선과 h2로 잇는다(P17 설계서 J.5.6). 이름 · 칩 · 붙이기 칸·단추가 한 줄에 흐르고 많으면 칩째
 * 다음 줄로 넘어간다. 떼기 단추는 × 아이콘(`CloseIcon`)이고 보조기기 이름은 "{라벨} 떼기"다(J.5.12). **떼기는 묻지 않는다** — 다시 붙이면
 * 된다(J.5.10). 비어 있고 쓸 수 없으면(읽기 오류가 없을 때) 구획을 그리지 않는다
 */
export function Labels({ pageId, canWrite }: { pageId: string; canWrite: boolean }) {
  const [rows, setRows] = useState<LabelView[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<LabelView[]>(`/api/pages/${pageId}/labels`)
      .then(setRows)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [pageId]);
  useEffect(load, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/api/pages/${pageId}/labels`, { method: 'POST', json: { name } });
      setName('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (rows.length === 0 && !canWrite && !error) return null;
  return (
    <section className="doc-section labels" aria-label="라벨">
      <h2>라벨</h2>
      {error && <Notice kind="error">{error}</Notice>}
      {rows.length > 0 && (
        <ul className="chips">
          {rows.map((l) => (
            <li key={l.id} className="chip">
              <Link to={`/labels/${encodeURIComponent(l.name)}`}>{l.name}</Link>
              {canWrite && (
                <button
                  type="button"
                  className="chip-x"
                  title="떼기"
                  aria-label={`${l.name} 떼기`}
                  onClick={() =>
                    void api(`/api/pages/${pageId}/labels/${l.id}`, { method: 'DELETE' })
                      .then(load)
                      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                  }
                >
                  <CloseIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <form className="inline-form" onSubmit={add}>
          <label htmlFor="label-name" className="sr-only">
            라벨 붙이기
          </label>
          <input id="label-name" className="w-s" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 회의록" />
          <button type="submit">붙이기</button>
        </form>
      )}
    </section>
  );
}
