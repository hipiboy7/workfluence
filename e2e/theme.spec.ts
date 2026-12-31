import { expect, test, type Page } from '@playwright/test';
import { cleanup, createMember, logoutFromMenu, openAccountMenu } from './fixtures';

/**
 * 밝게·어둡게 (P24_설계서_Theme FR-2703·2704·2707) — 고른 값이 새로 고침과 로그아웃을 넘고, 로그인 화면이 따르고, 시스템 설정과 다른 탭을 따라가고,
 * 인쇄는 늘 밝게다. 바탕색은 토큰(`--bg`)의 값으로 본다
 */
const USER = { username: `e2e-theme-${Date.now()}`, password: 'E2e-Theme-2026!', displayName: '테마 시험' };
const LIGHT = 'rgb(250, 249, 246)';
const DARK = 'rgb(27, 26, 24)';

test.beforeAll(() => createMember(USER));
test.afterAll(() => cleanup([USER.username]));

const body = (page: Page) => page.locator('body');

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('아이디').fill(USER.username);
  await page.getByLabel('비밀번호').fill(USER.password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test('**어둡게로 바꾸면 새로 고쳐도, 로그아웃한 로그인 화면에서도 어둡게다** — 인쇄만 밝게다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await login(page);
  await expect(body(page)).toHaveCSS('background-color', LIGHT);

  await page.getByRole('button', { name: '어둡게 보기' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(body(page)).toHaveCSS('background-color', DARK);
  await page.reload();
  await expect(page.getByRole('button', { name: '밝게 보기' })).toBeVisible();
  await expect(body(page)).toHaveCSS('background-color', DARK);

  await page.emulateMedia({ media: 'print', colorScheme: 'light' });
  await expect(body(page)).toHaveCSS('background-color', LIGHT);
  await page.emulateMedia({ media: 'screen', colorScheme: 'light' });

  await logoutFromMenu(page);
  await expect(page).toHaveURL(/\/login/);
  await page.reload();
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
  await expect(page.locator('.auth-split-form')).toHaveCSS('background-color', DARK);
  // 로그인 화면은 따르기만 한다 — 고르는 단추가 없다
  await expect(page.getByRole('button', { name: /게 보기$/ })).toHaveCount(0);
});

test('**시스템 따라는 시스템 설정을, 다른 탭은 고른 값을 따라간다** — 계정 메뉴에서 키보드로 고른다', async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await login(page);
  await expect(body(page)).toHaveCSS('background-color', DARK);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(body(page)).toHaveCSS('background-color', LIGHT);

  const other = await context.newPage();
  await other.emulateMedia({ colorScheme: 'light' });
  await other.goto('/');
  await expect(body(other)).toHaveCSS('background-color', LIGHT);

  const menu = await openAccountMenu(page);
  await menu.getByRole('menuitemradio', { name: '밝게' }).focus();
  // 초점 고리가 보인다
  await page.keyboard.press('ArrowRight');
  const dark = menu.getByRole('menuitemradio', { name: '어둡게' });
  await expect(dark).toBeFocused();
  expect(await dark.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect(dark).toHaveAttribute('aria-checked', 'true');
  await expect(body(page)).toHaveCSS('background-color', DARK);
  await expect(body(other)).toHaveCSS('background-color', DARK);
});
