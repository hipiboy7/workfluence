import { dockFrameSrc, type DockStatus } from '@workfluence/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { useAuth } from '../auth';
import { connectDockFrame } from '../components/dockFrame';
import { EmptyState, Loading, Page, useDocumentTitle } from '../components/ui';
import { useDock } from '../dock';
import { SideSlot, useFillScreen } from '../layout/AppLayout';
import { currentTheme } from '../theme';
import { LlmPage } from './LlmPage';

const FRAME_ID = 'dock-frame';

/** 칸 대신 보이는 안내 — 까닭마다 문장이 다르다 (FR-2806) */
const NOTICES = {
  unknown: { title: '도우미의 상태를 확인하지 못했습니다', description: '위키 서버가 답하지 않았습니다. 잠시 뒤 다시 시도해 주세요.' },
  down: { title: '도우미에 연결하지 못했습니다', description: '도우미가 꺼져 있거나 답하지 않습니다. 잠시 뒤 다시 시도해 주세요. 계속되면 관리자에게 알려 주세요.' },
  contract: { title: '도우미의 규격이 맞지 않습니다', description: '도우미와 위키의 버전이 서로 맞지 않아 화면을 열지 않았습니다. 관리자에게 알려 주세요.' },
  timeout: { title: '도우미 화면을 불러오지 못했습니다', description: '연결은 되었지만 화면이 준비되지 않았습니다. 다시 시도해 주세요.' },
  login: { title: '도우미가 로그인을 다시 확인해 달라고 했습니다', description: '위키의 로그인은 살아 있습니다. 다시 시도하면 도우미 화면을 새로 엽니다.' },
} as const;
type Notice = keyof typeof NOTICES;

/**
 * 주소 `/llm` — 'LLM 질문' 자리 (P25_설계서_Dock C.4, FR-2806·2807). 도킹이 꺼져 있으면 예전 LLM 질문을 그대로 그리고, 켜져 있으면 위 막대 아래를
 * 통째로 모듈의 칸에 준다.
 *
 * 도킹이 꺼졌다는 답은 다시 묻지 않는다 — 설정이라 앱이 다시 떠야 바뀐다. 그래서 도킹이 없는 설치에서는 이 화면이 더하는 요청이 없다.
 * 켜진 설치에서는 열 때마다 물어 닿는지 본 뒤에 칸을 넣는다
 */
export function DockPage() {
  const { id } = useParams();
  const { status, ask } = useDock();
  const [phase, setPhase] = useState<'asking' | 'failed' | 'done'>('asking');
  const [attempt, setAttempt] = useState(0);
  const off = status?.enabled === false;

  const check = useCallback(() => {
    setPhase('asking');
    setAttempt((n) => n + 1);
    void ask().then((s) => setPhase(s ? 'done' : 'failed'));
  }, [ask]);
  // 처음 한 번 — 꺼졌다고 이미 알면 묻지 않는다
  const known = useRef(off);
  useEffect(() => {
    if (!known.current) check();
  }, [check]);

  if (off) return <LlmPage />;
  // 예전 대화의 주소(즐겨찾기·지시문 화면의 목록)는 읽기만 하는 자리로 보낸다
  if (status && id) return <Navigate to={`/llm/basic/${id}`} replace />;
  if (!status && phase !== 'failed') {
    return (
      <Page width="read">
        {/* 도킹이 켜졌는지 모르는 동안 — 왼쪽 칸에 기본 문맥이 번쩍이지 않게 비워 둔다 */}
        <SideSlot>{null}</SideSlot>
        <Loading />
      </Page>
    );
  }
  return <DockScreen key={attempt} status={status} phase={phase} onRetry={check} />;
}

function DockScreen({ status, phase, onRetry }: { status: DockStatus | null; phase: 'asking' | 'failed' | 'done'; onRetry: () => void }) {
  const { refresh } = useAuth();
  const frame = useRef<HTMLIFrameElement>(null);
  // **처음 테마로 고정한다** — 주소를 바꾸면 칸이 다시 떠 쓰던 글이 사라진다. 그 뒤는 글로 알린다
  const [src] = useState(() => dockFrameSrc(currentTheme()));
  const [ready, setReady] = useState(false);
  const [title, setTitle] = useState('');
  const [broken, setBroken] = useState<Notice | null>(null);
  const name = status?.name ?? 'LLM 질문';
  const notice: Notice | null = phase === 'failed' ? 'unknown' : phase === 'asking' || !status ? null : status.ok ? broken : status.reason === 'contract' ? 'contract' : 'down';
  const framed = phase === 'done' && !notice;

  useDocumentTitle(title || name, name);
  useFillScreen(framed && ready ? FRAME_ID : 'main');

  // 칸을 넣는 바로 그때 듣기 시작한다 — 그린 뒤로 미루면 빠른 칸의 `ready`를 놓친다
  useLayoutEffect(() => {
    if (!framed) return;
    return connectDockFrame({
      host: window,
      frame: () => frame.current?.contentWindow,
      theme: currentTheme,
      onReady: () => setReady(true),
      onTitle: setTitle,
      // 세션이 끝났으면 `RequireAuth`가 로그인 화면으로 보낸다. **살아 있으면 보내지 않는다** — 로그인 화면은 로그인한 사람을 되돌려 보내므로, 글을
      // 되풀이하는 모듈이면 칸이 끝없이 다시 뜬다
      onLogin: () => void refresh().then(() => setBroken('login')),
      onTimeout: () => setBroken('timeout'),
    });
  }, [framed, refresh]);

  const retry = () => {
    // 누른 단추가 사라진다 — 초점을 본문에 둔다
    document.getElementById('main')?.focus();
    onRetry();
  };

  return (
    <>
      <h1 className="sr-only">{name}</h1>
      {notice ? (
        <div className="dock-notice" role="alert">
          <EmptyState
            title={NOTICES[notice].title}
            description={NOTICES[notice].description}
            action={
              <button type="button" onClick={retry}>
                다시 시도
              </button>
            }
          />
        </div>
      ) : (
        !(framed && ready) && (
          <div className="dock-notice" role="status">
            <Loading />
          </div>
        )
      )}
      {/* `sandbox`를 주지 않는다 — 모듈의 저장소와 주소 판정이 깨진다. 같은 출처라 우리 코드만큼 믿는 모듈만 붙인다(설계서 A.1-1) */}
      {framed && <iframe ref={frame} id={FRAME_ID} className={ready ? 'dock-frame' : 'dock-frame waiting'} src={src} title={name} allow="clipboard-write" />}
    </>
  );
}
