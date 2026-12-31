import { expect, test, type Page } from '@playwright/test';
import { startDockModule, type DockModule } from '../apps/api/src/test/dock-module';
import { cleanup, createAdmin, createMember, newAdmin, openAccountMenu } from './fixtures';

/**
 * **Phase 25 인수 기준 — 도킹** (P25_설계서_Dock B절, F-032). "'LLM 질문' 자리에 바깥의 대화 모듈이 뜬다. 거기서 물으면 중계를 지나 모듈에 닿고, 밝게·어둡게가
 * 칸까지 이어지고, 로그인이 끊기면 로그인 화면으로 간다. 예전 대화는 읽기만 한다."
 *
 * **가짜 모듈을 이 시험이 띄운다**(`E2E_DOCK_PORT`). 앱은 그것을 가리킨 채 떠 있어야 한다 — `WF_DOCK_URL=http://127.0.0.1:<포트>` · `WF_DOCK_SECRET`.
 * 도킹을 켠 앱에서는 `llm.spec.ts`가 돌 수 없어 두 번에 나눠 돌린다(`scripts/e2e.ts` 머리). 그래서 포트를 주지 않은 실행에서는 **까닭을 말하며 건너뛴다** —
 * 포트를 주었는데 앱이 도킹을 켜지 않았으면 건너뛰지 않고 실패한다
 */
const PORT = Number(process.env.E2E_DOCK_PORT ?? 0);
const SECRET = process.env.E2E_DOCK_SECRET ?? 'e2e-dock-secret-0123456789abcdef0123';
const NAME = '시험 도우미';
const stamp = Date.now();
const MEMBER = { username: `e2e-dock-${stamp}`, displayName: `E2E 도킹${stamp}`, password: 'E2e-Dock-2026!' };
const ADMIN = newAdmin('dock');
let mod: DockModule;

test.skip(!PORT, 'E2E_DOCK_PORT가 없다 — 도킹을 켠 앱을 따로 띄우고 이 파일만 돌린다 (scripts/e2e.ts 머리)');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  mod = await startDockModule({ secret: SECRET, port: PORT, name: NAME });
  await createMember(MEMBER);
  await createAdmin(ADMIN);
});
test.afterAll(async () => {
  await cleanup([MEMBER.username, ADMIN.username]);
  await mod.close();
});

async function login(page: Page, who: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('아이디').fill(who.username);
  await page.getByLabel('비밀번호').fill(who.password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** 메뉴로 도우미를 열고 칸이 준비될 때까지 기다린다 */
async function openDock(page: Page) {
  const status = (await (await page.request.get('/api/dock/status')).json()) as { enabled?: boolean; ok?: boolean };
  expect(status, `앱을 도킹을 켠 채 띄운다 — WF_DOCK_URL=http://127.0.0.1:${PORT}, WF_DOCK_SECRET=<E2E_DOCK_SECRET과 같은 값>`).toMatchObject({ enabled: true, ok: true });
  await page.getByRole('navigation', { name: '주 메뉴' }).getByRole('link', { name: NAME }).click();
  const box = page.locator('iframe#dock-frame');
  // `ready`를 받아야 보인다
  await expect(box).toBeVisible();
  return { box, inside: page.frameLocator('iframe#dock-frame') };
}

test('메뉴의 도우미가 위 막대 아래를 꽉 채우고, 물으면 중계를 지나고, 테마와 제목이 이어진다 (H-14 · H-15)', async ({ page }) => {
  await login(page, MEMBER);
  const { box, inside } = await openDock(page);
  await expect(page).toHaveURL(/\/llm$/);
  await expect(box).toHaveAttribute('title', NAME);
  await expect(inside.getByRole('heading', { name: '시험 도우미' })).toBeVisible();
  await expect(page).toHaveTitle(`${NAME} - workfluence`);

  // 위 막대 아래를 여백 없이 채우고, 문서는 스크롤하지 않는다
  const size = page.viewportSize()!;
  const bar = (await page.locator('.topbar').boundingBox())!;
  expect(await box.boundingBox()).toEqual({ x: 0, y: bar.height, width: size.width, height: size.height - bar.height });
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  await expect(page.getByRole('button', { name: /왼쪽 칸/ })).toHaveCount(0);

  // 묻는다 — 가짜 모듈의 기록에 남는다. 브라우저의 쿠키는 가지 않는다
  await inside.getByRole('button', { name: '질문 보내기' }).click();
  await expect(inside.locator('#result')).toHaveText('202');
  const asked = mod.requests.filter((r) => r.method === 'POST' && r.url === '/api/sessions/t1/prompt');
  expect(asked).toHaveLength(1);
  expect(asked[0].headers['x-dock-user']).toMatch(/^[0-9a-f-]{36}$/);
  expect(asked[0].headers.cookie).toBeUndefined();
  // 흘러오는 것도 모이지 않고 온다
  await expect.poll(async () => Number(await inside.locator('#ticks').textContent())).toBeGreaterThan(1);

  // 테마 — 처음 것으로 뜨고, 바꾸면 칸이 다시 뜨지 않고 따라온다
  const html = inside.locator('html');
  await expect(box).toHaveAttribute('src', '/dock/?theme=light');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: '어둡게 보기' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(box).toHaveAttribute('src', '/dock/?theme=light');
  await expect(inside.locator('#result')).toHaveText('202');

  await inside.getByRole('button', { name: '제목 보내기' }).click();
  await expect(page).toHaveTitle(`<b>시험 대화</b> - ${NAME} - workfluence`);
});

test('키보드 — 본문 바로가기가 칸으로 가고 초점이 칸을 드나들며, 칸을 누르면 열어 둔 메뉴가 닫힌다', async ({ page }) => {
  await login(page, MEMBER);
  const { inside } = await openDock(page);
  const skip = page.getByRole('link', { name: '본문 바로가기' });
  await skip.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(inside.getByRole('button', { name: '질문 보내기' })).toBeFocused();
  // 칸의 첫 단추에서 거꾸로 나오면 위 막대다
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.topbar :focus')).toHaveCount(1);

  await openAccountMenu(page);
  await inside.getByRole('heading', { name: '시험 도우미' }).click();
  await expect(page.getByRole('menu', { name: '계정 메뉴' })).toHaveCount(0);
});

test('예전 LLM 질문은 계정 메뉴에 있고 읽기만 한다. 도우미가 내려가면 까닭을 말하고 예전 화면으로 넘기지 않는다 (H-12)', async ({ page }) => {
  await login(page, MEMBER);
  await openDock(page);
  const menu = await openAccountMenu(page);
  await menu.getByRole('menuitem', { name: '예전 LLM 질문' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '예전 LLM 질문' })).toBeVisible();
  await expect(page.getByLabel('질문', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '새 대화' })).toHaveCount(0);

  // 살핌은 잠깐 기억된다(10초) — 그 뒤에 새 답이 보인다
  const reopen = async () => {
    await page.goto('/llm');
    return (await page.getByRole('alert').textContent({ timeout: 3_000 }).catch(() => '')) ?? '';
  };
  try {
    mod.options.contract = 2;
    await expect.poll(reopen, { timeout: 30_000 }).toContain('규격이 맞지 않습니다');
    await expect(page.locator('iframe')).toHaveCount(0);
    mod.options.contract = 1;
    mod.options.healthy = false;
    await expect.poll(reopen, { timeout: 30_000 }).toContain('도우미에 연결하지 못했습니다');
    await expect(page.locator('iframe')).toHaveCount(0);
  } finally {
    mod.options.contract = 1;
    mod.options.healthy = true;
  }
  await expect(async () => {
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect(page.locator('iframe#dock-frame')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
});

test('관리자가 세션을 끊으면 모듈에 멈춤이 가고, 칸에서 무엇을 하면 로그인 화면으로 간다 (H-13 · H-15)', async ({ page, browser }) => {
  await login(page, MEMBER);
  const { inside } = await openDock(page);
  await expect.poll(async () => Number(await inside.locator('#ticks').textContent())).toBeGreaterThan(0);

  const other = await browser.newContext();
  const admin = await other.newPage();
  await login(admin, ADMIN);
  await admin.goto('/admin/users');
  const row = admin.getByRole('row').filter({ hasText: MEMBER.username });
  await row.getByRole('button', { name: '세션 강제 종료' }).click();
  await expect(admin.getByRole('status')).toContainText('세션');
  await other.close();

  await expect.poll(() => mod.requests.filter((r) => /^\/_dock\/users\/[0-9a-f-]{36}\/stop$/.test(r.url)).length).toBe(1);
  await inside.getByRole('button', { name: '질문 보내기' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
});
