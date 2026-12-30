import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { can, type SpaceView } from '@workfluence/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { PlusIcon } from '../components/icons';
import { EmptyState, Field, Loading, Notice, Page, PageHeader, StatusBadge } from '../components/ui';

type ScopeFilter = 'all' | 'team' | 'personal';

export function SpacesPage() {
  const { me } = useAuth();
  const [rows, setRows] = useState<SpaceView[] | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    Promise.all([api<SpaceView[]>('/api/spaces?scope=personal'), api<SpaceView[]>('/api/spaces?scope=team')])
      .then(([p, t]) => setRows([...p, ...t]))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  const counts = useMemo(() => {
    const list = rows ?? [];
    return {
      all: list.length,
      team: list.filter((s) => s.kind === 'team').length,
      personal: list.filter((s) => s.kind === 'personal').length,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    if (!rows) return null;
    if (scope === 'all') return rows;
    return rows.filter((s) => s.kind === scope);
  }, [rows, scope]);

  if (!me) return null;
  const principal = { id: me.id, role: me.role, grants: me.grants };
  const canCreate = can(principal, 'space.create');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/api/spaces', { method: 'POST', json: { name, kind: 'team' } });
      setName('');
      setCreating(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const openCreate = () => {
    setCreating(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  return (
    <Page>
      <PageHeader
        title="스페이스"
        description="참여 중인 팀 스페이스와 개인 작업 공간이다."
        actions={
          canCreate && (
            <button type="button" className={creating ? 'ghost' : 'primary'} aria-expanded={creating} onClick={() => (creating ? setCreating(false) : openCreate())}>
              <PlusIcon /> 팀 스페이스 만들기
            </button>
          )
        }
      />
      {error && <Notice kind="error">{error}</Notice>}

      {canCreate && creating && (
        <section className="card create-drawer" aria-labelledby="sp-create-title">
          <h2 id="sp-create-title">팀 스페이스 만들기</h2>
          <form className="inline-form" aria-labelledby="sp-create-title" onSubmit={create}>
            <Field id="sp-name" label="이름" required>
              <input id="sp-name" ref={inputRef} className="w-m" placeholder="예: 플랫폼 운영팀" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <button type="submit" className="primary">
              만들기
            </button>
            <button type="button" className="ghost" onClick={() => setCreating(false)}>
              취소
            </button>
          </form>
        </section>
      )}

      {rows !== null && rows.length > 0 && (
        <div className="seg-bar" role="group" aria-label="스페이스 종류 거르기">
          {(
            [
              ['all', `전체 ${counts.all}`],
              ['team', `팀 ${counts.team}`],
              ['personal', `개인 ${counts.personal}`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" className={scope === k ? 'seg-btn active' : 'seg-btn'} aria-pressed={scope === k} onClick={() => setScope(k)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {filtered === null ? (
        !error && <Loading />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="아직 스페이스가 없다."
          description="팀 스페이스를 만들거나, 팀 스페이스의 주인에게 Crew로 넣어 달라고 부탁한다."
          action={
            canCreate && (
              <button type="button" className="primary" onClick={openCreate}>
                <PlusIcon /> 팀 스페이스 만들기
              </button>
            )
          }
        />
      ) : (
        <div className="space-grid" aria-label="내 스페이스">
          {filtered.map((s) => (
            <article key={s.id} className={`space-card${s.status !== 'active' ? ' is-paused' : ''}`}>
              <div className="space-card-top">
                <span className="space-kind-tag">{s.kind === 'personal' ? '개인' : s.categoryName ?? '팀'}</span>
                {s.status === 'active' ? <StatusBadge kind="ok">활성</StatusBadge> : <StatusBadge kind="paused">중지</StatusBadge>}
              </div>
              <h2 className="space-card-title">
                <Link to={`/spaces/${s.id}`}>{s.name}</Link>
              </h2>
              <p className="space-card-desc">{s.description || '설명이 등록되지 않은 스페이스다.'}</p>
              <div className="space-card-foot">
                <span>{s.kind === 'team' ? `Crew ${s.memberCount}명` : '개인 전용'}</span>
                <span className="space-card-arrow" aria-hidden="true">
                  열기 →
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </Page>
  );
}
