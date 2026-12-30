import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ASSIGNABLE_MEMBER_ROLES, type PageTemplateView, type PageSummary, type SpaceMemberView, type SpaceView } from '@workfluence/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { useConfirm } from '../components/ConfirmDialog';
import { EMPTY_DOC } from '../components/Editor';
import { FileIcon, PlusIcon, SearchIcon } from '../components/icons';
import { flattenTree, indentedTitle } from '../components/pageTree';
import { SpaceManage } from '../components/SpaceManage';
import { EmptyState, Field, FormActions, FormRow, FormRows, FormSection, Loading, Notice, Page, PageHeader, StatusBadge } from '../components/ui';
import { SideSlot } from '../layout/AppLayout';
import { SpaceSideNav, announceTreeChanged } from '../layout/SpaceSideNav';

type MemberRole = (typeof ASSIGNABLE_MEMBER_ROLES)[number];
type ErrorAt = 'top' | 'page' | 'crew';
type SpaceTab = 'docs' | 'settings';

const ROLE_LABELS: Record<SpaceMemberView['role'], string> = { owner: 'owner', editor: 'editor (쓰기)', viewer: 'viewer (읽기만)' };

/**
 * B안 스페이스 첫 화면 (큰 문제 1 — 구조 재설계):
 * - 첫 화면은 '문서' 탭만 보인다(1440×900에서 스크롤 없이 문서 목록 + 빠른 제목 거르기).
 * - Crew와 스페이스 관리는 같은 주소 안의 '설정' 탭으로 옮긴다.
 * - ?parent= 또는 #new-page 로 오면 문서 탭으로 전환해 새 페이지 폼을 열고 제목 칸으로 초점을 보낸다.
 */
export function SpacePage() {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const location = useLocation();
  const nav = useNavigate();
  const { me } = useAuth();
  const [confirm, dialog] = useConfirm();
  const [space, setSpace] = useState<SpaceView | null>(null);
  const [tree, setTree] = useState<PageSummary[]>([]);
  const [crew, setCrew] = useState<SpaceMemberView[]>([]);
  const [error, setError] = useState<{ at: ErrorAt; text: string } | null>(null);
  const [tab, setTab] = useState<SpaceTab>('docs');
  const [docFilter, setDocFilter] = useState('');
  const [newOpen, setNewOpen] = useState(() => location.hash === '#new-page' || !!search.get('parent'));
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState('');
  const [templates, setTemplates] = useState<PageTemplateView[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [username, setUsername] = useState('');
  const [addRole, setAddRole] = useState<MemberRole>('editor');
  const titleBox = useRef<HTMLInputElement>(null);
  const wantFocus = useRef(false);
  const seq = useRef(0);

  const load = useCallback(
    (keepError = false) => {
      if (!keepError) setError(null);
      const mine = ++seq.current;
      api<SpaceView>(`/api/spaces/${id}`)
        .then(async (s) => {
          const pages = await api<PageSummary[]>(`/api/pages?spaceId=${id}`);
          const members = s.kind === 'team' ? await api<SpaceMemberView[]>(`/api/spaces/${id}/members`) : [];
          if (mine !== seq.current) return;
          setSpace(s);
          setTree(pages);
          setCrew(members);
        })
        .catch((e: unknown) => {
          if (mine === seq.current) setError({ at: 'top', text: e instanceof Error ? e.message : String(e) });
        });
    },
    [id],
  );
  useEffect(() => load(), [load]);
  useEffect(() => {
    api<PageTemplateView[]>('/api/templates')
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, []);

  const rows = useMemo(() => flattenTree(tree), [tree]);
  const visibleRows = useMemo(() => {
    const q = docFilter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.title.toLowerCase().includes(q));
  }, [rows, docFilter]);

  const wanted = search.get('parent');
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (!wanted || applied.current === wanted || !tree.some((p) => p.id === wanted)) return;
    applied.current = wanted;
    setParentId(wanted);
    setTab('docs');
    setNewOpen(true);
    wantFocus.current = true;
  }, [wanted, tree]);

  const canWrite = space?.access.canWrite ?? false;
  const focusedFor = useRef<string | null>(null);
  useEffect(() => {
    if (location.hash !== '#new-page' || !canWrite || focusedFor.current === location.key) return;
    focusedFor.current = location.key;
    setTab('docs');
    setNewOpen(true);
    wantFocus.current = true;
  }, [location.hash, location.key, canWrite]);

  useEffect(() => {
    if (tab === 'docs' && newOpen && canWrite && wantFocus.current) {
      wantFocus.current = false;
      titleBox.current?.focus();
    }
  }, [tab, newOpen, canWrite]);

  const openNewPage = () => {
    setTab('docs');
    setNewOpen(true);
    wantFocus.current = true;
    setTimeout(() => titleBox.current?.focus(), 0);
  };

  const act = async (at: ErrorAt, fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError({ at, text: e instanceof Error ? e.message : String(e) });
      load(true);
    }
  };

  const addPage = async (e: FormEvent) => {
    e.preventDefault();
    await act('page', async () => {
      const picked = templates.find((t) => t.id === templateId);
      const p = await api<PageSummary>('/api/pages', {
        method: 'POST',
        json: { spaceId: id, parentId: parentValue || null, title, content: picked?.content ?? EMPTY_DOC },
      });
      setTitle('');
      announceTreeChanged(id);
      nav(`/pages/${p.id}/edit`);
    });
  };

  const removeMember = async (m: SpaceMemberView) => {
    const ok = await confirm({
      title: 'Crew에서 뺄까요?',
      body: `"${m.displayName}"(${m.username})을(를) 이 스페이스의 Crew에서 뺀다. Crew로 받은 읽기·쓰기가 사라진다 — 다시 넣으면 돌아온다.`,
      confirmLabel: '뺀다',
    });
    if (!ok) return;
    await act('crew', () => api(`/api/spaces/${id}/members/${m.userId}`, { method: 'DELETE' }));
  };

  if (error?.at === 'top' && !space)
    return (
      <Page>
        <PageHeader title="스페이스를 열 수 없다" />
        <Notice kind="error">{error.text}</Notice>
      </Page>
    );
  if (!space)
    return (
      <Page>
        <SideSlot>{null}</SideSlot>
        <Loading />
      </Page>
    );

  const parentValue = rows.some((r) => r.id === parentId) ? parentId : '';
  const { canManageMembers, canEditInfo, canChangeStatus, canDelete } = space.access;
  const hasSettings = space.kind === 'team' || canEditInfo || canChangeStatus || canDelete;
  const errorAt = (at: ErrorAt) => (error?.at === at ? <Notice kind="error">{error.text}</Notice> : null);
  const topError = error && (error.at === 'top' || (error.at === 'page' && !space.access.canWrite)) ? <Notice kind="error">{error.text}</Notice> : null;

  return (
    <Page>
      <SideSlot>
        <SpaceSideNav spaceId={id} space={space} pages={tree} />
      </SideSlot>

      <div className="space-eyebrow">
        <span>{space.kind === 'personal' ? '개인 스페이스' : '팀 스페이스'}</span>
        {space.categoryName && (
          <>
            <span aria-hidden="true">·</span>
            <span>{space.categoryName}</span>
          </>
        )}
        {space.kind === 'team' && (
          <>
            <span aria-hidden="true">·</span>
            <span>Crew {space.memberCount}명</span>
          </>
        )}
        {space.status !== 'active' && <StatusBadge kind="paused">중지됨 — 읽기만 된다</StatusBadge>}
      </div>

      <PageHeader
        title={space.name}
        description={space.description || undefined}
        actions={
          space.access.canWrite && rows.length > 0 && (
            <button
              type="button"
              className={newOpen && tab === 'docs' ? 'ghost' : 'primary'}
              aria-expanded={newOpen && tab === 'docs'}
              aria-controls="new-page"
              onClick={() => (newOpen && tab === 'docs' ? setNewOpen(false) : openNewPage())}
            >
              <PlusIcon /> 새 페이지
            </button>
          )
        }
      />

      {/* B안: 같은 주소 안에서 '문서'와 '설정' 탭을 나눈다 (키보드 좌·우 화살표 지원) */}
      {hasSettings && (
        <div
          className="tab-bar"
          role="tablist"
          aria-label="스페이스 구역"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const next: SpaceTab = tab === 'docs' ? 'settings' : 'docs';
              setTab(next);
              document.getElementById(next === 'docs' ? 'tab-docs' : 'tab-settings')?.focus();
            }
          }}
        >
          <button
            type="button"
            role="tab"
            id="tab-docs"
            tabIndex={tab === 'docs' ? 0 : -1}
            aria-selected={tab === 'docs'}
            aria-controls="panel-docs"
            className={tab === 'docs' ? 'tab-btn active' : 'tab-btn'}
            onClick={() => setTab('docs')}
          >
            문서 <span className="tab-count">{rows.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-settings"
            tabIndex={tab === 'settings' ? 0 : -1}
            aria-selected={tab === 'settings'}
            aria-controls="panel-settings"
            className={tab === 'settings' ? 'tab-btn active' : 'tab-btn'}
            onClick={() => setTab('settings')}
          >
            설정
          </button>
        </div>
      )}

      {topError}

      {tab === 'docs' && (
        <div id="panel-docs" role={hasSettings ? 'tabpanel' : undefined} aria-labelledby={hasSettings ? 'tab-docs' : undefined}>
          {space.access.canWrite && newOpen && (
            <form onSubmit={addPage} id="new-page">
              <FormSection title="새 페이지" as="div">
                {errorAt('page')}
                <FormRows>
                  <FormRow id="pg-title" label="새 페이지 제목" required>
                    <input id="pg-title" className="w-l" ref={titleBox} placeholder="문서 제목을 입력한다" value={title} onChange={(e) => setTitle(e.target.value)} />
                  </FormRow>
                  <FormRow id="pg-parent" label="위치">
                    <select id="pg-parent" className="w-l" value={parentValue} onChange={(e) => setParentId(e.target.value)}>
                      <option value="">맨 위</option>
                      {rows.map((r) => (
                        <option key={r.id} value={r.id}>
                          {indentedTitle(r)} 아래
                        </option>
                      ))}
                    </select>
                  </FormRow>
                  {templates.length > 0 && (
                    <FormRow id="pg-template" label="템플릿">
                      <select id="pg-template" className="w-m" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                        <option value="">빈 문서로 시작</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.description ? ` — ${t.description}` : ''}
                          </option>
                        ))}
                      </select>
                    </FormRow>
                  )}
                </FormRows>
                <FormActions>
                  <button type="submit" className="primary">
                    만들기
                  </button>
                  <button type="button" className="ghost" onClick={() => setNewOpen(false)}>
                    닫기
                  </button>
                </FormActions>
              </FormSection>
            </form>
          )}

          <section className="space-docs-sheet" data-space-docs aria-label="문서 목록">
            {rows.length === 0 ? (
              <EmptyState
                title="아직 문서가 없다."
                description="첫 문서를 만들어 팀의 기준과 업무 지식을 정리해 본다."
                action={
                  space.access.canWrite && (
                    <button type="button" className="primary" onClick={openNewPage}>
                      <PlusIcon /> 새 페이지 만들기
                    </button>
                  )
                }
              />
            ) : (
              <>
                <div className="space-docs-toolbar">
                  <div className="quick-filter">
                    <SearchIcon />
                    <label htmlFor="space-doc-filter" className="sr-only">
                      이 스페이스에서 문서 찾기
                    </label>
                    <input
                      id="space-doc-filter"
                      type="search"
                      placeholder="이 스페이스에서 제목으로 빠르게 찾기…"
                      value={docFilter}
                      onChange={(e) => setDocFilter(e.target.value)}
                    />
                  </div>
                  <span className="muted small">
                    {docFilter.trim() ? `${visibleRows.length} / ${rows.length}개 문서` : `전체 ${rows.length}개 문서`}
                  </span>
                </div>
                {visibleRows.length === 0 ? (
                  <EmptyState title="일치하는 문서가 없다." description="다른 검색어로 다시 찾아 본다." />
                ) : (
                  <ul className="doc-directory" aria-label="스페이스 문서 목록">
                    {visibleRows.map((r) => (
                      <li key={r.id} className="doc-dir-item">
                        <Link className="doc-dir-link" to={`/pages/${r.id}`}>
                          <span className="doc-dir-main" style={{ paddingLeft: docFilter.trim() ? 0 : r.depth * 24 }}>
                            {!docFilter.trim() && r.depth > 0 && <span className="doc-branch" aria-hidden="true">└</span>}
                            <FileIcon />
                            <span className="doc-dir-title">{r.title}</span>
                          </span>
                          <span className="doc-dir-meta">
                            <span className="version-pill">v{r.currentVersionNo}</span>
                            <span className="muted small">{new Date(r.updatedAt).toLocaleDateString('ko-KR')}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'settings' && hasSettings && (
        <div id="panel-settings" role="tabpanel" aria-labelledby="tab-settings">
          {space.kind === 'team' && (
            <section className="card">
              <h2 id="crew-title">Crew</h2>
              {space.access.crewFrozen && (
                <Notice kind="warning">
                  {space.access.canChangeStatus
                    ? '관리자가 중지한 스페이스라 Crew를 바꾸지 못한다 — 아래 관리 칸의 다시 쓰기로 먼저 풀면 바꾼다.'
                    : '관리자가 중지한 스페이스라 Crew를 바꾸지 못한다 — 관리자에게 부탁한다. 다시 쓰게 되면 주인도 바꾼다.'}
                </Notice>
              )}
              {errorAt('crew')}
              <div className="table-scroll" tabIndex={0}>
                <table aria-labelledby="crew-title">
                  <thead>
                    <tr>
                      <th scope="col">이름</th>
                      <th scope="col">아이디</th>
                      <th scope="col">역할</th>
                      {canManageMembers && (
                        <th scope="col">
                          <span className="sr-only">조치</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {crew.map((m) => {
                      const editable = canManageMembers && m.role !== 'owner';
                      return (
                        <tr key={m.userId}>
                          <td className="cell-strong">{m.displayName}</td>
                          <td className="mono">{m.username}</td>
                          <td>
                            {editable ? (
                              <select
                                aria-label={`${m.username} 역할`}
                                className="w-s"
                                value={m.role}
                                onChange={(e) =>
                                  void act('crew', () => api(`/api/spaces/${id}/members/${m.userId}`, { method: 'PATCH', json: { role: e.target.value as MemberRole } }))
                                }
                              >
                                {ASSIGNABLE_MEMBER_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {ROLE_LABELS[r]}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              ROLE_LABELS[m.role]
                            )}
                          </td>
                          {canManageMembers && (
                            <td className="actions-cell">
                              {editable && (
                                <button type="button" className="subtle danger sm" onClick={() => void removeMember(m)}>
                                  제거
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {canManageMembers && (
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act('crew', async () => {
                      await api(`/api/spaces/${id}/members`, { method: 'POST', json: { username, role: addRole } });
                      setUsername('');
                    });
                  }}
                >
                  <Field id="crew-user" label="아이디로 Crew 추가" required>
                    <input id="crew-user" className="w-m" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </Field>
                  <Field id="crew-role" label="역할">
                    <select id="crew-role" className="w-s" value={addRole} onChange={(e) => setAddRole(e.target.value as MemberRole)}>
                      {ASSIGNABLE_MEMBER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button type="submit">추가</button>
                </form>
              )}
            </section>
          )}
          <SpaceManage space={space} meId={me?.id} onChanged={load} onDeleted={() => nav('/')} />
        </div>
      )}
      {dialog}
    </Page>
  );
}
