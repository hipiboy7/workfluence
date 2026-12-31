import { sql } from 'drizzle-orm';
import type { Session, SessionData } from 'express-session';
import { setRequestUser } from '../common/request-context';
import type { Db } from '../db/db.module';
import type { UserRow } from '../db/schema';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';

/**
 * 세션 하나가 지금 쓸 수 있는가 — **가드(`AuthGuard`)와 도킹의 중계가 같은 판정을 쓴다** (P25 FR-2803). 중계는 Nest의 가드 앞에서 끝나는 미들웨어라 가드를
 * 거치지 않는다. 두 벌이면 한쪽만 바뀐다
 */
export type SessionRefusal = 'none' | 'expired' | 'inactive';
export type SessionCheck = { ok: true; user: UserRow } | { ok: false; reason: SessionRefusal };

export async function checkSession(
  session: (Session & Partial<SessionData>) | undefined,
  users: Pick<UsersService, 'findById'>,
  settings: Pick<SettingsService, 'get'>,
): Promise<SessionCheck> {
  if (!session?.userId) return { ok: false, reason: 'none' };

  // 절대 타임아웃은 쿠키 maxAge로 못 지킨다 — rolling이 갱신해 버린다 (FR-223)
  // **운영이 조절한 값을 쓴다** (FR-521). 기동 시점 값이 아니라 지금 값이다
  const policy = await settings.get();
  // 유휴 시간은 쿠키 maxAge다. 기동 시점에 한 번 정해지므로 **요청마다 다시 얹는다** —
  // 안 그러면 관리 화면에서 바꿔도 이미 뜬 서버에서는 영영 안 먹는다
  if (session.cookie) session.cookie.maxAge = policy.sessionIdleMinutes * 60_000;
  const absoluteMs = policy.sessionAbsoluteHours * 3600_000;
  if (!session.createdAt || Date.now() - session.createdAt > absoluteMs) {
    await new Promise<void>((resolve) => session.destroy(() => resolve()));
    return { ok: false, reason: 'expired' };
  }

  const user = await users.findById(session.userId);
  if (!user || user.status !== 'active') {
    await new Promise<void>((resolve) => session.destroy(() => resolve()));
    return { ok: false, reason: 'inactive' };
  }
  // 그 뒤의 로그 줄에 사용자가 실린다 (P11 FR-1211)
  setRequestUser(user.id);
  return { ok: true, user };
}

/** 저장소의 세션 행이 지금도 살아 있는가 — 유휴 만료(`expire`)와 절대 만료를 함께 본다. 요청이 아니라 **열려 있는 연결**을 다시 볼 때 쓴다 */
export async function liveSession(db: Db, settings: Pick<SettingsService, 'get'>, sid: string): Promise<{ userId: string } | null> {
  const found = await db.execute<{ sess: { userId?: string; createdAt?: number } }>(sql`SELECT sess FROM sessions WHERE sid = ${sid} AND expire > now()`);
  const sess = found.rows[0]?.sess;
  if (!sess?.userId) return null;
  const policy = await settings.get();
  if (!sess.createdAt || Date.now() - sess.createdAt > policy.sessionAbsoluteHours * 3_600_000) return null;
  return { userId: sess.userId };
}
