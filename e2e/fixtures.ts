import { expect, type Page } from '@playwright/test';
import * as argon2 from 'argon2';
import { Client } from 'pg';

/**
 * 화면 안의 확인 대화(P17 설계서 J.5.10)에서 확정 단추를 누르고 대화의 글을 돌려준다. 예전의 브라우저 확인 창(`page.once('dialog')`)을 대신한다 —
 * 확정 단추의 이름은 부른 단추의 이름을 품지 않게 지었다(대화 **안에서만** 찾는다)
 */
export async function confirmInDialog(page: Page, confirmLabel: string): Promise<string> {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  await dialog.getByRole('button', { name: confirmLabel, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  return text;
}

/** 위 막대의 사용자 계정 메뉴를 연다 (F-030 시안 B) */
export async function openAccountMenu(page: Page) {
  await page.locator('.topbar button[aria-haspopup="menu"]').click();
  const menu = page.getByRole('menu', { name: '계정 메뉴' });
  await expect(menu).toBeVisible();
  return menu;
}

/** 계정 메뉴에서 로그아웃한다 */
export async function logoutFromMenu(page: Page) {
  const menu = await openAccountMenu(page);
  await menu.getByRole('menuitem', { name: '로그아웃' }).click();
}

/** 홈에서 팀 스페이스를 만들고 들어간다 (F-030 시안 B: 머리 단추로 폼 펼침) */
export async function createTeamSpace(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: /팀 스페이스 만들기/ }).first().click();
  await page.getByLabel('이름').fill(name);
  await page.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(page.getByRole('link', { name })).toBeVisible();
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

/** 스페이스 첫 화면에서 새 페이지 폼을 펼친다 (문서가 비었으면 빈 상태 단추, 있으면 머리 단추) */
export async function openNewPageForm(page: Page) {
  const titleInput = page.getByLabel('새 페이지 제목');
  if (await titleInput.isVisible()) return;
  await page.getByRole('button', { name: /새 페이지/ }).first().click();
  await expect(titleInput).toBeVisible();
}

/** 스페이스 첫 화면의 '설정' 탭(Crew·관리)으로 전환한다 (F-030 시안 B) */
export async function openSpaceSettings(page: Page) {
  await page.getByRole('tab', { name: '설정' }).click();
}

/** 페이지 보기의 '문서 더 보기' 메뉴를 연다 (F-030 시안 B) */
export async function openDocMoreMenu(page: Page) {
  await page.getByRole('button', { name: '문서 더 보기' }).click();
  const menu = page.getByRole('menu', { name: '문서 추가 조치' });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * E2E는 **자기가 필요한 상태를 직접 만든다** (P0_설계서 13절 인계, CLAUDE.md 3절).
 * 시드 계정의 비밀번호나 상태를 전제하지 않는다 — 사람이 화면에서 바꾸는 순간 테스트가 깨진다.
 */
/**
 * 이번 실행에서만 쓸 관리자.
 *
 * **스펙 파일마다 달라야 한다.** 모듈 상수 하나를 두 파일이 공유하면 두 번째 `createAdmin()`이
 * username 중복으로 죽는다 (파일 단독 실행에서는 안 드러난다).
 */
export function newAdmin(tag: string) {
  return { username: `e2e-admin-${tag}-${Date.now()}`, password: 'E2e-Admin-2026!' };
}

function url(): string {
  const raw = process.env.WF_DATABASE_URL;
  if (!raw) throw new Error('WF_DATABASE_URL이 없다 — E2E는 앱이 쓰는 것과 같은 DB에 계정을 만든다');
  return raw;
}

/**
 * 주어진 관리자 계정을 만든다. `root`는 시스템 관리자다 — LLM 등록처럼 root만 하는 일을 볼 때 쓴다(P10 A.1-1)
 */
export async function createAdmin(admin: { username: string; password: string }, role: 'admin' | 'root' = 'admin'): Promise<void> {
  const c = new Client(url());
  await c.connect();
  try {
    await c.query(
      `INSERT INTO users (username, display_name, password_hash, role, status, must_change_password, approved_at)
       VALUES ($1, $3, $2, $4, 'active', false, now())`,
      [admin.username, await argon2.hash(admin.password, { type: argon2.argon2id }), role === 'root' ? 'E2E 시스템 관리자' : 'E2E 관리자', role],
    );
  } finally {
    await c.end();
  }
}

/**
 * 활성 상태의 일반 사용자를 만든다.
 *
 * **가입 화면을 거치지 않는다.** 가입은 IP별 rate limit이 걸려 있어(7절, 10분에 5회)
 * 스펙이 늘어날수록 뒤에 도는 테스트가 먼저 막힌다. 가입 흐름 자체를 보는 것은
 * `auth.spec.ts`의 일이고, 다른 스펙은 "이미 있는 사용자"만 필요하다.
 */
export async function createMember(m: { username: string; password: string; displayName?: string; email?: string }): Promise<void> {
  const c = new Client(url());
  await c.connect();
  try {
    const display = m.displayName ?? m.username;
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO users (username, display_name, password_hash, role, status, must_change_password, approved_at, email)
       VALUES ($1, $3, $2, 'member', 'active', false, now(), $4)
       RETURNING id`,
      [m.username, await argon2.hash(m.password, { type: argon2.argon2id }), display, m.email ?? null],
    );
    // **승인이 만드는 상태를 그대로 만든다.** 개인 스페이스는 승인 시 생긴다(FR-309).
    // 여기서 빼면 "화면을 안 거쳤을 뿐"인데 계정 상태가 달라져, 그것을 전제한 테스트가 깨진다
    await c.query(
      `INSERT INTO spaces (key, name, kind, status, description, created_by)
       VALUES ($1, $2, 'personal', 'active', '', $3)`,
      [`E2E${Date.now().toString(36).slice(-5).toUpperCase()}${Math.floor(Math.random() * 900 + 100)}`, `${display}의 공간`, rows[0].id],
    );
  } finally {
    await c.end();
  }
}

/**
 * 이번 실행이 만든 계정과 그 계정이 만든 것을 지운다. 감사로그는 append-only라 남는다 (그래야 맞다).
 *
 * **사용자만 지울 수는 없다.** Phase 2에서 승인 시 개인 스페이스가 자동으로 생기고(FR-309)
 * `spaces.created_by`가 `users`를 참조한다. 자식부터 거꾸로 지운다.
 */
export async function cleanup(usernames: string[]): Promise<void> {
  if (!usernames.length) return;
  const c = new Client(url());
  await c.connect();
  try {
    const ids = (await c.query('SELECT id FROM users WHERE username = ANY($1)', [usernames])).rows.map((r: { id: string }) => r.id);
    if (!ids.length) return;
    // **먼저 정지하고 잠시 기다린 뒤 지운다** — 다른 파일의 시험이 동시에 돈다. 초기화 요청·email 확인 요청 알림은 "받을 수 있는 관리자·시스템 관리자
    // 모두"에게 한 번에 넣는데, 그 사이 이 계정을 지우면 넣기가 외래 키(23503)로 통째로 실패해 다른 시험의 관리자도 알림을 받지 못했다(T-095).
    // 받는 사람은 활성인 계정만이라, 정지가 커밋되면 새로 고르는 알림에서 빠진다
    await c.query(`UPDATE users SET status = 'suspended' WHERE id = ANY($1)`, [ids]);
    await new Promise((r) => setTimeout(r, 1000));
    // Phase 10의 LLM 표도 users를 참조한다. 대화를 지우면 메시지는 함께 지워진다(CASCADE). LLM을 지우면 남의 대화는
    // LLM 칸만 빈다(SET NULL) — 그래서 순서는 대화 · 지시문 · LLM이다
    await c.query('DELETE FROM llm_conversations WHERE user_id = ANY($1)', [ids]);
    await c.query('DELETE FROM llm_prompts WHERE user_id = ANY($1)', [ids]);
    await c.query('DELETE FROM llm_providers WHERE created_by = ANY($1)', [ids]);
    // Phase 3에서 첨부·댓글이 pages를 참조한다. 자식부터 거꾸로 지우는 순서를 지킨다
    const pagesOfMine = 'SELECT id FROM pages WHERE created_by = ANY($1) OR space_id IN (SELECT id FROM spaces WHERE created_by = ANY($1))';
    // 알림은 **댓글·페이지를 참조한다.** 그것들보다 먼저 지워야 한다. 내가 만든 알림뿐 아니라
    // 내가 만든 글을 가리키는 남의 알림도 함께 지운다 — 안 그러면 FK가 막는다
    await c.query(
      `DELETE FROM notifications
        WHERE user_id = ANY($1) OR actor_id = ANY($1)
           OR page_id IN (${pagesOfMine})
           OR comment_id IN (SELECT id FROM comments WHERE created_by = ANY($1) OR page_id IN (${pagesOfMine}))`,
      [ids],
    );
    await c.query(`DELETE FROM comments WHERE created_by = ANY($1) OR page_id IN (${pagesOfMine})`, [ids]);
    await c.query(`DELETE FROM attachments WHERE uploaded_by = ANY($1) OR page_id IN (${pagesOfMine})`, [ids]);
    // Phase 4의 라벨 연결도 pages를 참조한다
    await c.query(`DELETE FROM page_labels WHERE page_id IN (${pagesOfMine})`, [ids]);
    await c.query('DELETE FROM page_versions WHERE created_by = ANY($1) OR page_id IN (SELECT id FROM pages WHERE space_id IN (SELECT id FROM spaces WHERE created_by = ANY($1)))', [ids]);
    await c.query('DELETE FROM pages WHERE created_by = ANY($1) OR space_id IN (SELECT id FROM spaces WHERE created_by = ANY($1))', [ids]);
    await c.query('DELETE FROM space_members WHERE user_id = ANY($1) OR space_id IN (SELECT id FROM spaces WHERE created_by = ANY($1))', [ids]);
    await c.query('DELETE FROM spaces WHERE created_by = ANY($1)', [ids]);
    // Phase 14 — 분류도 users를 참조한다(만든 사람). 그 사람이 만든 분류 가운데 스페이스가 쓰지 않는 것을 지운다 — 쓰는 것은 FK가 막는다
    await c.query('DELETE FROM space_categories WHERE created_by = ANY($1) AND NOT EXISTS (SELECT 1 FROM spaces s WHERE s.category_id = space_categories.id)', [ids]);
    // Phase 4에서 users를 참조하는 것이 둘 늘었다. 알림은 지우고, 설정은 "누가 바꿨나"만 지운다 —
    // 정책값 자체는 이 실행이 만든 것이 아니므로 남긴다
    await c.query('UPDATE settings SET updated_by = NULL WHERE updated_by = ANY($1)', [ids]);
    await c.query('UPDATE users SET approved_by = NULL WHERE approved_by = ANY($1)', [ids]);
    await c.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    // 아무 페이지도 안 쓰게 된 라벨은 남기지 않는다. 안 그러면 개발 DB에 실행마다 쌓인다
    await c.query('DELETE FROM labels WHERE NOT EXISTS (SELECT 1 FROM page_labels pl WHERE pl.label_id = labels.id)');
  } finally {
    await c.end();
  }
}
