import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { can, headingsOf, pageMarkdown, pageText, type PageSummary, type PageView, type SpaceView } from '@workfluence/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { writeClipboard } from '../components/clipboard';
import { DropdownMenu } from '../components/DropdownMenu';
import { TemplateFromPage } from '../components/TemplateFromPage';
import { Attachments } from '../components/Attachments';
import { Comments } from '../components/Comments';
import { Labels } from '../components/Labels';
import { MovePage } from '../components/MovePage';
import { Editor } from '../components/Editor';
import { RestrictDialog } from '../components/RestrictDialog';
import { inheritedText, pageLockName } from '../components/restrictionText';
import { CopyIcon, DownloadIcon, LockMark, MoreIcon, PlusIcon, WideIcon } from '../components/icons';
import { Breadcrumbs, Loading, Notice, Page, PageHeader, useDocumentTitle, useFade, useReadWide, type Crumb } from '../components/ui';
import { SideSlot } from '../layout/AppLayout';
import { SpaceSideNav, announceTreeChanged } from '../layout/SpaceSideNav';

/** 스페이스와 그 트리 — 빵부스러기와 왼쪽 칸이 같이 쓴다. 트리를 읽지 못하면 `null`이다(빵부스러기는 스페이스 / 페이지만) */
type Context = { space: SpaceView; pages: PageSummary[] | null };

const LOAD_FAILED_TITLE = '페이지를 열 수 없다';
/** 스크롤 강조 기준선 — 위 막대(54px) + 여유(42px) 위로 올라간 마지막 제목을 현재 절로 본다 */
const TOC_TOP_OFFSET = 96;

/** 트리에서 부모를 따라 올라간 조상들 — 맨 위가 먼저. 부모를 잃었거나(휴지통) 돌아오는 고리가 있으면 거기서 멈춘다 */
function ancestorsOf(page: PageSummary, pages: readonly PageSummary[]): PageSummary[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const seen = new Set<string>([page.id]);
  const chain: PageSummary[] = [];
  let cur = page.parentId ? byId.get(page.parentId) : undefined;
  while (cur && !seen.has(cur.id)) {
    chain.unshift(cur);
    seen.add(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain;
}

/**
 * 페이지 보기 (P14 FR-1500·1501·1505 · P17 설계서 J.3.5·J.6 · F-030 시안 B). 쓸 수 있으면 **하위 페이지**(→ 스페이스 화면의 새 페이지 칸,
 * 부모를 골라 둔 채)와 더 보기 메뉴의 **옮기기**·**삭제**가 보인다 — 보이는 조건은 **페이지 응답의 `access`** 다(P23 E절 — 공간에 쓸 수 있어도 편집을 제한한
 * 페이지는 고치지 못하고 댓글만 단다). 하위 페이지만 공간의 `access`를 본다 — 편집을 제한한 페이지 아래에도 만든다(P23 A.1-7).
 *
 * - 왼쪽 칸은 스페이스 문맥(페이지 트리), 본문(.doc-main, 760px 중앙 단일 왼쪽 선, 넓게 보기면 1200px) 안에 빵부스러기·자주 쓰는 조치(편집 · 하위 페이지 ·
 *   넓게 보기 · 문서 더 보기 메뉴) → h1 → 메타 "버전 N · 시각 · 이력 보기" → 본문 → 라벨 → 첨부 → 댓글 → 템플릿(관리자)이 놓인다.
 * - **h1은 글 칸 안에 있어 머리(PageHeader)를 쓰지 않는다** — 탭 제목은 따로 붙인다(FR-1854).
 * - **텍스트 복사 · 마크다운 복사** (P10 FR-1140~1143) — 위키 내용을 LLM에 넣는 길은 이것뿐이다(서버가 보내지 않는다). 변환은 공유 순수 함수(`pageText`·
 *   `pageMarkdown`)이고 복사는 감사하지 않는다.
 * - 페이지 삭제는 묻지 않는다 — 휴지통에서 되살린다(J.5.10).
 * - 제목(H1~H3)이 2개 이상이고 넓게 보기가 꺼져 있으면 오른쪽 여백에 자동 목차("이 문서의 목차")를 띄운다(1400px 이상, API 변경 없음).
 */
export function PageViewPage() {
  const { me } = useAuth();
  const { id = '' } = useParams();
  const isAdmin = me ? can({ id: me.id, role: me.role }, 'space.manage') : false;
  const nav = useNavigate();
  const [page, setPage] = useState<PageView | null>(null);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  useFade(copyStatus, setCopyStatus);
  const [moving, setMoving] = useState(false);
  const [restricting, setRestricting] = useState(false);
  // 지금 주소의 페이지 — 늦게 끝난 저장이 어느 화면에서 시작했는지 견준다
  const shownRef = useRef(id);
  shownRef.current = id;
  const [activeToc, setActiveToc] = useState(0);
  const [wide, toggleWide] = useReadWide();
  // 본문 영역만 가리킨다 — 댓글 안의 `.editor.readonly` 제목이 목차 번호에 섞이지 않게 한다
  const bodyRef = useRef<HTMLDivElement>(null);
  const moveBoxRef = useRef<HTMLDivElement>(null);
  const tocRef = useRef<HTMLElement>(null);
  // 목차 항목을 눌러 이동했을 때 부드러운 스크롤 이벤트가 강조를 덮지 않도록 사용자가 직접 스크롤할 때까지 잠근다
  const lockedTocRef = useRef<number | null>(null);

  // **주소의 페이지를 읽은 뒤에만 그 페이지다** (P17 병합 전 검토 14). 트리에서 다른 페이지로 가면 응답이 오기 전까지 앞 페이지를 들고 있다 — 그
  // 사이 앞 페이지의 제목·조치를 그리면 "삭제"가 옛 제목을 보인 채 새 페이지(주소의 id)를 지운다. 그동안은 불러오는 중이다
  const current = page && page.id === id ? page : null;
  useDocumentTitle(current?.title ?? (loadError ? LOAD_FAILED_TITLE : null));

  useEffect(() => {
    // 트리에서 다른 페이지로 가면 이 화면은 그대로 있고 주소만 바뀐다 — 앞 페이지의 칸·오류를 닫고, 늦게 온 앞 페이지의 응답은 버린다
    let alive = true;
    setMoving(false);
    setRestricting(false);
    setActionError(null);
    setCopyStatus(null);
    setActiveToc(0);
    lockedTocRef.current = null;
    api<PageView>(`/api/pages/${id}`)
      .then(async (p) => {
        if (!alive) return;
        setPage(p);
        setLoadError(null);
        const [space, pages] = await Promise.all([
          api<SpaceView>(`/api/spaces/${p.spaceId}`),
          // 트리는 빵부스러기와 왼쪽 칸에만 쓴다 — 읽지 못해도 페이지는 보인다
          api<PageSummary[]>(`/api/pages?spaceId=${encodeURIComponent(p.spaceId)}`).catch(() => null),
        ]);
        if (alive) setCtx({ space, pages });
      })
      .catch((e: unknown) => {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [id]);

  // 앞 페이지의 스페이스가 남아 있으면 쓰지 않는다 — 다른 스페이스의 페이지로 옮긴 사이 그 이름·권한·트리가 섞이지 않게
  const here = page && ctx && ctx.space.id === page.spaceId ? ctx : null;
  const crumbs = useMemo<Crumb[]>(() => {
    if (!page || !here) return [];
    const parents = here.pages ? ancestorsOf(page, here.pages) : [];
    return [{ label: here.space.name, to: `/spaces/${page.spaceId}` }, ...parents.map((p) => ({ label: p.title, to: `/pages/${p.id}` })), { label: page.title }];
  }, [page, here]);

  const headings = useMemo(() => (current ? headingsOf(current.content) : []), [current]);
  const showToc = !wide && headings.length >= 2;

  /** 본문 DOM 안의 비어 있지 않은 H1~H3만 뽑는다 — `headingsOf`와 번호가 1:1로 맞고 댓글 안의 제목은 빠진다 */
  const docHeadingEls = useCallback(
    () =>
      [...(bodyRef.current?.querySelectorAll<HTMLElement>('.ProseMirror h1, .ProseMirror h2, .ProseMirror h3') ?? [])].filter(
        (el) => (el.textContent ?? '').trim().length > 0,
      ),
    [],
  );

  // 스크롤 위치에 맞춰 자동 목차의 현재 절 강조를 갱신한다 — 누른 항목의 강조는 사용자가 직접 스크롤할 때까지 유지한다
  useEffect(() => {
    if (!showToc) return;
    const syncActive = () => {
      if (lockedTocRef.current !== null) return;
      const els = docHeadingEls();
      if (els.length === 0) return;
      // 배치가 없는 환경(초기 미렌더·DOM 시험 기본값)에서는 모든 rect가 0이라 마지막 절로 튀지 않게 건너뛴다
      if (
        els.every((el) => {
          const r = el.getBoundingClientRect();
          return r.top === 0 && r.height === 0;
        })
      ) {
        return;
      }
      // 문서 맨 끝에 닿으면 기준선(96px)까지 올라오지 못한 마지막 절을 강조한다
      const scrollY = window.scrollY ?? document.documentElement.scrollTop;
      const innerH = window.innerHeight || document.documentElement.clientHeight;
      const scrollH = document.documentElement.scrollHeight;
      if (scrollH > innerH && scrollY + innerH >= scrollH - 2) {
        setActiveToc(els.length - 1);
        return;
      }
      let idx = 0;
      for (let i = 0; i < els.length; i++) {
        if (els[i]!.getBoundingClientRect().top <= TOC_TOP_OFFSET) idx = i;
        else break;
      }
      setActiveToc(idx);
    };
    const unlock = () => {
      lockedTocRef.current = null;
    };
    const onKeyScroll = (e: KeyboardEvent) => {
      if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) return;
      if (e.key === ' ' && e.target instanceof HTMLElement && tocRef.current?.contains(e.target)) return;
      unlock();
    };
    const onPointerDown = (e: PointerEvent) => {
      // 오른쪽 스크롤 막대를 잡아 끄는 경우도 직접 스크롤로 본다
      if (e.clientX >= document.documentElement.clientWidth || e.target === document.documentElement) unlock();
    };
    syncActive();
    window.addEventListener('wheel', unlock, { passive: true });
    window.addEventListener('touchmove', unlock, { passive: true });
    window.addEventListener('keydown', onKeyScroll);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', syncActive, { passive: true });
    return () => {
      window.removeEventListener('wheel', unlock);
      window.removeEventListener('touchmove', unlock);
      window.removeEventListener('keydown', onKeyScroll);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', syncActive);
    };
  }, [showToc, current?.id, headings, docHeadingEls]);

  // 강조된 목차 항목이 화면 밖으로 밀리지 않게 **목차 칸만** 스크롤한다(`scrollIntoView`는 본문 창까지 움직일 수 있다)
  useEffect(() => {
    const navEl = tocRef.current;
    if (!navEl || !showToc) return;
    const activeBtn = navEl.querySelector<HTMLElement>('.toc-link.active');
    if (!activeBtn) return;
    const navRect = navEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (navRect.height === 0 && btnRect.height === 0) return;
    const pad = 12;
    if (btnRect.top < navRect.top + pad) {
      navEl.scrollTop -= navRect.top + pad - btnRect.top;
    } else if (btnRect.bottom > navRect.bottom - pad) {
      navEl.scrollTop += btnRect.bottom - (navRect.bottom - pad);
    }
  }, [activeToc, showToc]);

  // 더 보기 메뉴에서 '옮기기'를 고르면 초점을 옮기기 칸으로 보낸다 (트리를 읽은 뒤 `MovePage`도 첫 select로 초점을 보낸다)
  useEffect(() => {
    if (!moving) return;
    const target = moveBoxRef.current?.querySelector<HTMLElement>('select, input, button, [tabindex]') ?? moveBoxRef.current;
    target?.focus();
  }, [moving]);

  if (loadError) {
    return (
      <Page width="read">
        <PageHeader title={LOAD_FAILED_TITLE} />
        <Notice kind="error">{loadError}</Notice>
      </Page>
    );
  }
  if (!page) {
    return (
      <>
        <SideSlot>
          <Loading />
        </SideSlot>
        <Loading />
      </>
    );
  }

  // 왼쪽 칸은 **앞 페이지를 들고 있는 동안에도 같은 자리에** 그린다 — 트리의 펼침·접음이 페이지를 옮겨 다녀도 남는다(아래 본문과 같은 모양)
  const side = (
    <SideSlot>
      <SpaceSideNav spaceId={page.spaceId} currentPageId={id} space={here?.space ?? null} pages={here?.pages ?? null} />
    </SideSlot>
  );
  if (!current) {
    return (
      <Page width="full">
        {side}
        <Loading />
      </Page>
    );
  }

  const { canWrite, canComment, canRestrict } = current.access;
  const canAddChild = here?.space.access.canWrite ?? false;
  const lock = pageLockName(current);
  const inherited = inheritedText(current.inheritedFrom);
  // 지우는 것은 **그린 페이지**다 — 주소의 id가 아니라 화면에 제목이 보이는 그 페이지
  const remove = () =>
    void api(`/api/pages/${current.id}`, { method: 'DELETE' })
      .then(() => {
        announceTreeChanged(current.spaceId);
        nav(`/spaces/${current.spaceId}`);
      })
      .catch((e: unknown) => setActionError(e instanceof Error ? e.message : String(e)));

  // 제한을 바꾼 뒤 — 자물쇠와 할 수 있는 일이 바뀌었으니 페이지와 트리를 다시 받는다. **그 사이 다른 페이지로 갔으면** 알림도 오류도 그 화면의 것이
  // 아니다 — 트리만 새로 그린다(왼쪽 칸은 이 화면이 넘긴 트리를 쓴다)
  const restricted = () => {
    const here = () => shownRef.current === current.id;
    if (here()) {
      setActionError(null);
      setCopyStatus('제한을 바꿨다.');
    }
    announceTreeChanged(current.spaceId);
    void Promise.all([api<PageView>(`/api/pages/${current.id}`), api<PageSummary[]>(`/api/pages?spaceId=${encodeURIComponent(current.spaceId)}`)])
      .then(([p, pages]) => {
        setPage((prev) => (prev?.id === p.id ? p : prev));
        setCtx((prev) => (prev?.space.id === p.spaceId ? { ...prev, pages } : prev));
      })
      .catch((e: unknown) => {
        if (here()) setActionError(e instanceof Error ? e.message : String(e));
      });
  };

  const copyAs = async (kind: 'text' | 'markdown') => {
    setCopyStatus(null);
    setActionError(null);
    try {
      await writeClipboard(kind === 'markdown' ? pageMarkdown(current.title, current.content) : pageText(current.title, current.content));
      setCopyStatus(kind === 'markdown' ? '마크다운을 복사했다.' : '텍스트를 복사했다.');
    } catch {
      setActionError('복사하지 못했다 — 브라우저가 클립보드를 막았다');
    }
  };

  const jumpToHeading = (idx: number) => {
    const target = docHeadingEls()[idx];
    if (target) {
      lockedTocRef.current = idx;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveToc(idx);
    }
  };

  return (
    <Page width="full">
      {side}
      <div key={id} className={wide ? 'doc-shell wide' : 'doc-shell'}>
        <div className="doc-gutter" aria-hidden="true" />
        <article className={wide ? 'doc doc-main wide' : 'doc doc-main'}>
          <div className="doc-head">
            <Breadcrumbs items={crumbs} />
            <div className="actions doc-primary-actions">
              {canWrite && (
                <Link className="btn primary sm" to={`/pages/${id}/edit`}>
                  편집
                </Link>
              )}
              {canAddChild && (
                <Link className="btn ghost sm" to={`/spaces/${page.spaceId}?parent=${encodeURIComponent(id)}#new-page`}>
                  <PlusIcon /> 하위 페이지
                </Link>
              )}
              <button type="button" className="quiet sm" aria-pressed={wide} onClick={toggleWide}>
                <WideIcon /> 넓게 보기
              </button>
              <DropdownMenu
                className="more-menu"
                triggerClassName="ghost sm more-trigger"
                triggerLabel="문서 더 보기"
                triggerContent={<MoreIcon />}
                menuId="doc-more-menu"
                menuLabel="문서 추가 조치"
                resetKey={id}
              >
                {(close) => (
                  <>
                    <a role="menuitem" className="menu-item" href={`/api/pages/${id}/export`} download onClick={() => close()}>
                      <DownloadIcon /> HTML로 내보내기
                    </a>
                    <button
                      role="menuitem"
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        close();
                        void copyAs('text');
                      }}
                    >
                      <CopyIcon /> 텍스트 복사
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        close();
                        void copyAs('markdown');
                      }}
                    >
                      <CopyIcon /> 마크다운 복사
                    </button>
                    {canWrite && (
                      <>
                        <div className="menu-divider" role="separator" />
                        {canRestrict && (
                          <button
                            role="menuitem"
                            type="button"
                            className="menu-item"
                            onClick={() => {
                              close();
                              setRestricting(true);
                            }}
                          >
                            제한
                          </button>
                        )}
                        <button
                          role="menuitem"
                          type="button"
                          className="menu-item"
                          onClick={() => {
                            close({ restoreFocus: moving });
                            setMoving((v) => !v);
                          }}
                        >
                          옮기기
                        </button>
                        <button
                          role="menuitem"
                          type="button"
                          className="menu-item danger"
                          onClick={() => {
                            close({ restoreFocus: false });
                            remove();
                          }}
                        >
                          삭제
                        </button>
                      </>
                    )}
                  </>
                )}
              </DropdownMenu>
            </div>
          </div>

          {actionError && <Notice kind="error">{actionError}</Notice>}
          {copyStatus && (
            <p className="copy-toast" role="status">
              {copyStatus}
            </p>
          )}
          {moving && canWrite && (
            <div ref={moveBoxRef}>
              <MovePage
                page={page}
                onMoved={() => {
                  announceTreeChanged(page.spaceId);
                  nav(`/spaces/${page.spaceId}`);
                }}
                onCancel={() => setMoving(false)}
              />
            </div>
          )}

          {restricting && canRestrict && me && <RestrictDialog pageId={current.id} spaceId={current.spaceId} meId={me.id} onSaved={restricted} onClose={() => setRestricting(false)} />}

          <div className="doc-title">
            <h1>{page.title}</h1>
            {lock && <LockMark name={lock} size={18} />}
          </div>
          {inherited && <p className="doc-inherited">{inherited}</p>}
          <p className="doc-meta doc-meta-b">
            버전 {page.currentVersionNo} · <time dateTime={page.updatedAt}>{new Date(page.updatedAt).toLocaleString('ko-KR')}</time> ·{' '}
            <Link to={`/pages/${id}/history`}>이력 보기</Link>
          </p>

          <div ref={bodyRef} className="doc-body">
            <Editor value={page.content} editable={false} />
          </div>
          <Labels pageId={id} canWrite={canWrite} />
          <Attachments pageId={id} canWrite={canWrite} />
          <Comments pageId={id} canWrite={canComment} />
          {isAdmin && <TemplateFromPage page={page} />}
        </article>

        {/* 목차가 있을 때만 `aside`를 그린다 — 없어도 3열 그리드(`.doc-shell`)의 가운데 열이라 본문 왼쪽 선은 움직이지 않는다 */}
        {showToc && (
          <aside className="doc-rail" aria-label="문서 목차">
            <nav ref={tocRef} className="doc-toc" aria-label="이 문서의 목차">
              <p className="toc-title">이 문서의 목차</p>
              <ol>
                {headings.map((hd) => (
                  <li key={hd.index} className={`toc-lv-${hd.level}`}>
                    <button
                      type="button"
                      className={activeToc === hd.index ? 'toc-link active' : 'toc-link'}
                      aria-current={activeToc === hd.index ? 'location' : undefined}
                      onClick={() => jumpToHeading(hd.index)}
                    >
                      {hd.text}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>
        )}
      </div>
    </Page>
  );
}
