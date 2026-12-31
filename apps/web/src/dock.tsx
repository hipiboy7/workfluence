import type { DockStatus } from '@workfluence/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api } from './api';
import { useAuth } from './auth';

type DockState = {
  /** 마지막으로 들은 상태. 아직 모르면 `null` — 화면은 도킹이 없는 것처럼 그린다(메뉴 글자·계정 메뉴) */
  status: DockStatus | null;
  /** 다시 묻는다. 묻지 못했으면 `null`이고 들고 있던 상태는 그대로다 */
  ask: () => Promise<DockStatus | null>;
};

/** 틀 밖(컴포넌트 시험)에서는 도킹이 없는 것과 같다 */
const DockContext = createContext<DockState>({ status: null, ask: () => Promise.resolve(null) });

/**
 * 도킹의 상태를 한 곳에 둔다 (P25_설계서_Dock FR-2806 · C.4). 메뉴·계정 메뉴·LLM 연결 관리가 같은 답을 쓰고, 화면을 옮길 때마다 다시 묻지 않는다 —
 * 로그인하면 한 번, 그리고 칸을 띄우는 화면(`DockPage`)이 열릴 때 다시 묻는다(모듈이 그 사이 내려갔거나 올라왔을 수 있다)
 */
export function DockProvider({ children }: { children: ReactNode }) {
  const { me, refresh } = useAuth();
  const [status, setStatus] = useState<DockStatus | null>(null);
  const inflight = useRef<Promise<DockStatus | null> | null>(null);

  const ask = useCallback(() => {
    inflight.current ??= api<DockStatus>('/api/dock/status')
      .then((s) => {
        setStatus(s);
        return s;
      })
      .catch(async (e: unknown) => {
        // 세션이 끝났다 — 다시 읽으면 `RequireAuth`가 로그인 화면으로 보낸다
        if (e instanceof ApiError && e.status === 401) await refresh();
        return null;
      })
      .finally(() => {
        inflight.current = null;
      });
    return inflight.current;
  }, [refresh]);

  // 비밀번호를 바꿔야 하는 동안은 묻지 않는다 — 서버가 그 화면 말고는 받지 않는다
  const user = me && !me.mustChangePassword ? me.id : null;
  useEffect(() => {
    if (user) void ask();
  }, [user, ask]);

  const value = useMemo(() => ({ status, ask }), [status, ask]);
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>;
}

export function useDock(): DockState {
  return useContext(DockContext);
}
