import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { can, pageMarkdown, pageText, type DocNode, type PageSummary, type PageView, type SpaceView } from '@workfluence/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { writeClipboard } from '../components/clipboard';
import { TemplateFromPage } from '../components/TemplateFromPage';
import { Attachments } from '../components/Attachments';
import { Comments } from '../components/Comments';
import { Labels } from '../components/Labels';
import { MovePage } from '../components/MovePage';
import { Editor } from '../components/Editor';
import { CopyIcon, DownloadIcon, MoreIcon, PlusIcon, WideIcon } from '../components/icons';
import { Breadcrumbs, Loading, Notice, Page, PageHeader, useDocumentTitle, useReadWide, type Crumb } from '../components/ui';
import { SideSlot } from '../layout/AppLayout';
import { SpaceSideNav, announceTreeChanged } from '../layout/SpaceSideNav';

type Context = { space: SpaceView; pages: PageSummary[] | null };
type TocHeading = { index: number; level: number; text: string };

const LOAD_FAILED_TITLE = '페이지를 열 수 없다';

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

/** ProseMirror 문서 JSON에서 제목(H1~H3)을 뽑아 자동 목차를 만든다 — 서버 API·의존성 변경 없음 */
function plainText(node: DocNode): string {
  if (typeof node.text === 'string') return node.text;
  if (!Array.isArray(node.content)) return '';
  return node.content.map((c) => plainText(c)).join('');
}

function extractHeadings(doc: DocNode): TocHeading[] {
  const out: TocHeading[] = [];
  const walk = (n: DocNode) => {
    if (n.type === 'heading') {
      const level = Number((n.attrs as { level?: number } | undefined)?.level ?? 2);
      const text = plainText(n).trim();
      if (text && level >= 1 && level <= 3) {
        out.push({ index: out.length, level, text });
      }
      return;
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child);
    }
  };
  walk(doc);
  return out;
}

/**
 * B안 페이지 보기 (문제 4 구조 재설계 + 위키 혁신 '자동 문서 목차'):
 * - 빵부스러기·제목·메타·본문이 한 왼쪽 선(760px 중앙)에 맞는다.
 * - 자주 쓰는 조치(편집 · 하위 페이지 · 넓게 보기)만 남기고 옮기기·내보내기·복사·삭제는 '더 보기' 메뉴로 정리한다.
 * - 제목이 2개 이상인 문서에는 오른쪽 여백에 붙는 자동 '목차'를 띄워 긴 매뉴얼에서 덜 헤매게 한다(1440px 이상).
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
  const [moving, setMoving] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [activeToc, setActiveToc] = useState(0);
  const [wide, toggleWide] = useReadWide();
  const moreRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLDivElement>(null);

  const current = page && page.id === id ? page : null;
  useDocumentTitle(current?.title ?? (loadError ? LOAD_FAILED_TITLE : null));

  useEffect(() => {
    let alive = true;
    setMoving(false);
    setMoreOpen(false);
    setActionError(null);
    setCopyStatus(null);
    setActiveToc(0);
    api<PageView>(`/api/pages/${id}`)
      .then(async (p) => {
        if (!alive) return;
        setPage(p);
        setLoadError(null);
        const [space, pages] = await Promise.all([
          api<SpaceView>(`/api/spaces/${p.spaceId}`),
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

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        moreBtnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const here = page && ctx && ctx.space.id === page.spaceId ? ctx : null;
  const crumbs = useMemo<Crumb[]>(() => {
    if (!page || !here) return [];
    const parents = here.pages ? ancestorsOf(page, here.pages) : [];
    return [{ label: here.space.name, to: `/spaces/${page.spaceId}` }, ...parents.map((p) => ({ label: p.title, to: `/pages/${p.id}` })), { label: page.title }];
  }, [page, here]);

  const headings = useMemo(() => (current ? extractHeadings(current.content) : []), [current]);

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

  const canWrite = here?.space.access.canWrite ?? false;
  const remove = () =>
    void api(`/api/pages/${current.id}`, { method: 'DELETE' })
      .then(() => {
        announceTreeChanged(current.spaceId);
        nav(`/spaces/${current.spaceId}`);
      })
      .catch((e: unknown) => setActionError(e instanceof Error ? e.message : String(e)));

  const copyAs = async (kind: 'text' | 'markdown') => {
    setMoreOpen(false);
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
    const els = articleRef.current?.querySelectorAll('.editor.readonly .ProseMirror h1, .editor.readonly .ProseMirror h2, .editor.readonly .ProseMirror h3');
    const target = els?.[idx] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveToc(idx);
    }
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = [...(moreMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const cur = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(cur + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(cur - 1 + list.length) % list.length]?.focus();
    }
  };

  const showToc = !wide && headings.length >= 2;

  return (
    <Page width="full">
      {side}
      <div key={id} className={wide ? 'doc-shell wide' : 'doc-shell'}>
        <div className="doc-gutter" aria-hidden="true" />
        <article ref={articleRef} className={wide ? 'doc doc-main wide' : 'doc doc-main'}>
          <div className="doc-head">
            <Breadcrumbs items={crumbs} />
            <div className="actions doc-primary-actions">
              {canWrite && (
                <>
                  <Link className="btn primary sm" to={`/pages/${id}/edit`}>
                    편집
                  </Link>
                  <Link className="btn ghost sm" to={`/spaces/${page.spaceId}?parent=${encodeURIComponent(id)}#new-page`}>
                    <PlusIcon /> 하위 페이지
                  </Link>
                </>
              )}
              <button type="button" className="quiet sm" aria-pressed={wide} onClick={toggleWide}>
                <WideIcon /> 넓게 보기
              </button>
              <div className="more-menu" ref={moreRef}>
                <button
                  ref={moreBtnRef}
                  type="button"
                  className="ghost sm more-trigger"
                  aria-label="문서 더 보기"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  aria-controls="doc-more-menu"
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  <MoreIcon />
                </button>
                {moreOpen && (
                  <div id="doc-more-menu" ref={moreMenuRef} className="menu-popover" role="menu" aria-label="문서 추가 조치" onKeyDown={onMenuKey}>
                    <a role="menuitem" className="menu-item" href={`/api/pages/${id}/export`} download onClick={() => setMoreOpen(false)}>
                      <DownloadIcon /> HTML로 내보내기
                    </a>
                    <button role="menuitem" type="button" className="menu-item" onClick={() => void copyAs('text')}>
                      <CopyIcon /> 텍스트 복사
                    </button>
                    <button role="menuitem" type="button" className="menu-item" onClick={() => void copyAs('markdown')}>
                      <CopyIcon /> 마크다운 복사
                    </button>
                    {canWrite && (
                      <>
                        <div className="menu-divider" role="separator" />
                        <button
                          role="menuitem"
                          type="button"
                          className="menu-item"
                          onClick={() => {
                            setMoreOpen(false);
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
                            setMoreOpen(false);
                            remove();
                          }}
                        >
                          삭제
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {actionError && <Notice kind="error">{actionError}</Notice>}
          {copyStatus && (
            <p className="muted small copy-toast" role="status">
              {copyStatus}
            </p>
          )}
          {moving && canWrite && (
            <MovePage
              page={page}
              onMoved={() => {
                announceTreeChanged(page.spaceId);
                nav(`/spaces/${page.spaceId}`);
              }}
              onCancel={() => setMoving(false)}
            />
          )}

          <h1>{page.title}</h1>
          <p className="doc-meta doc-meta-b">
            버전 {page.currentVersionNo} · <time dateTime={page.updatedAt}>{new Date(page.updatedAt).toLocaleString('ko-KR')}</time> ·{' '}
            <Link to={`/pages/${id}/history`}>이력 보기</Link>
          </p>

          <Editor value={page.content} editable={false} />
          <Labels pageId={id} canWrite={canWrite} />
          <Attachments pageId={id} canWrite={canWrite} />
          <Comments pageId={id} canWrite={canWrite} />
          {isAdmin && <TemplateFromPage page={page} />}
        </article>

        {/* B안 위키 혁신: 긴 문서에서 덜 헤매게 하는 자동 목차(1440px 이상, API 변경 없음) */}
        <aside className="doc-rail" aria-label="문서 목차">
          {showToc && (
            <nav className="doc-toc" aria-label="이 문서의 목차">
              <p className="toc-title">이 문서의 목차</p>
              <ol>
                {headings.map((hd) => (
                  <li key={hd.index} className={`toc-lv-${hd.level}`}>
                    <button
                      type="button"
                      className={activeToc === hd.index ? 'toc-link active' : 'toc-link'}
                      onClick={() => jumpToHeading(hd.index)}
                    >
                      {hd.text}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
        </aside>
      </div>
    </Page>
  );
}
