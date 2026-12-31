import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cleanup, createAdmin, createMember, createTeamSpace, newAdmin, openDocMoreMenu, openNewPageForm, openSpaceSettings } from './fixtures';

const STAMP = Date.now();
const ADMIN = newAdmin('rich');
const mate = { username: `e2e-rich-mate-${STAMP}`, displayName: 'E2E 그림동료', password: 'E2e-Mate-2026!' };
/** 1×1 투명 png — 합성 데이터 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/**
 * **Phase 22 인수 기준** (P22_설계서_RichBody B, F-027) — 본문에 그림·안내 상자·목차·할 일을 넣으면 실시간 편집의 관문을 지나 동료에게 보이고, 저장되고, 내보낸
 * 파일에 담긴다. 그림을 다른 페이지에 복사해도 **원래 페이지를 볼 수 없는 사람에게는 보이지 않는다**(쟁점 1)
 */
test.beforeAll(async () => {
  await createAdmin(ADMIN);
  await createMember(mate);
});
test.afterAll(() => cleanup([ADMIN.username, mate.username]));

async function login(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('아이디').fill(username);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
async function newPage(page: Page, title: string): Promise<string> {
  await openNewPageForm(page);
  await page.getByLabel('새 페이지 제목').fill(title);
  await page.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '페이지 편집' })).toBeVisible();
  await expect(page.getByText(/같이 보는 사람/)).toBeVisible({ timeout: 15_000 });
  return /\/pages\/([0-9a-f-]+)/.exec(page.url())?.[1] ?? '';
}
const bar = (page: Page) => page.getByRole('toolbar', { name: '서식' });
const body = (page: Page) => page.locator('.ProseMirror').first();
const drawn = (page: Page) => body(page).locator('.wf-image img');
const natural = (page: Page) => drawn(page).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth);
const save = async (page: Page) => {
  await page.getByRole('button', { name: '저장하고 보기로' }).click();
  await expect(page).toHaveURL(/\/pages\/[0-9a-f-]+$/);
};

test('그림·안내 상자·목차·할 일 — 동료에게 보이고 저장되고 내보낸 파일에 담긴다', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await login(a, ADMIN.username, ADMIN.password);
  await createTeamSpace(a, `그림 공간 ${STAMP}`);
  await openSpaceSettings(a);
  await a.getByLabel('아이디로 Crew 추가').fill(mate.username);
  await a.getByRole('button', { name: '추가' }).click();
  await a.getByRole('tab', { name: '문서' }).click();
  const id = await newPage(a, `그림 문서 ${STAMP}`);
  await login(b, mate.username, mate.password);
  await b.goto(`/pages/${id}/edit`);
  await expect(b.getByText(/같이 보는 사람/)).toBeVisible({ timeout: 15_000 });

  // 목차 — 제목이 생기면 곧바로 실린다
  await body(a).click();
  await bar(a).getByRole('button', { name: '목차 넣기' }).click();
  await expect(body(a)).toContainText('목차에 실을 제목');
  await a.keyboard.press('Control+End');
  await a.keyboard.type('# 설치 순서');
  await a.keyboard.press('Enter');
  await expect(body(a).locator('.wf-toc li')).toHaveText(['설치 순서']);

  // 안내 상자 — 종류를 바꾼다. 빈 줄에서 Enter를 치면 상자를 나온다
  await bar(a).getByRole('button', { name: '안내 상자' }).click();
  await a.keyboard.type('점검 시간에는 저장하지 않는다');
  await bar(a).getByRole('group', { name: '안내 상자' }).getByRole('button', { name: '주의' }).click();
  await expect(body(a).getByRole('note', { name: '주의' })).toContainText('점검 시간');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Enter');

  // 할 일 — 치는 것만으로 만들고 네모를 누른다
  await a.keyboard.type('[ ] 서버를 켠다');
  await a.keyboard.press('Enter');
  await a.keyboard.type('로그를 본다');
  await body(a).getByRole('checkbox', { name: '할 일: 서버를 켠다' }).click();
  await a.keyboard.press('Control+End');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Enter');

  // 그림 — 고른 파일이 이 페이지의 첨부로 올라가 본문에 보인다. 설명을 고친다
  await a.getByLabel('본문에 넣을 그림 파일').setInputFiles({ name: '구성도.png', mimeType: 'image/png', buffer: PNG });
  await expect(drawn(a)).toHaveCount(1);
  await expect.poll(() => natural(a)).toBe(1);
  await drawn(a).click();
  await bar(a).getByRole('button', { name: '그림 설명' }).click();
  await a.getByRole('dialog', { name: '그림 설명' }).getByLabel('설명').fill('서버 구성도');
  await a.getByRole('button', { name: '설명 저장' }).click();

  // **관문을 지나 동료에게 넷 다 보인다** — 끊기지 않았다
  await expect(b.getByRole('img', { name: '서버 구성도' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => natural(b)).toBe(1);
  await expect(body(b).getByRole('checkbox', { name: '할 일: 서버를 켠다' })).toBeChecked();
  await expect(body(b).getByRole('note', { name: '주의' })).toBeVisible();
  await expect(body(b).locator('.wf-toc li')).toHaveText(['설치 순서']);
  await expect(a.getByText('연결 끊김')).toHaveCount(0);

  // **새 판을 올리기 전에 열린 화면은 붙지 못한다** — 그 화면의 편집기는 모르는 노드를 모두의 문서에서 지운다 (설계서 H절)
  const opened = (query: string) =>
    b.evaluate(
      (url) => new Promise<boolean>((r) => { const ws = new WebSocket(url); ws.onopen = () => (ws.close(), r(true)); ws.onerror = () => r(false); }),
      `${b.url().replace(/^http/, 'ws').replace(/\/pages\/.*$/, '')}/api/ws/pages/${id}${query}`,
    );
  expect(await opened('')).toBe(false);
  expect(await opened('?schema=3')).toBe(true);

  // 보기 — 체크는 눌리지 않고 그림은 보이고 첨부에 있다
  await save(a);
  await expect.poll(() => natural(a)).toBe(1);
  await expect(body(a).getByRole('checkbox', { name: '할 일: 서버를 켠다' })).toBeDisabled();
  await expect(body(a).getByRole('checkbox', { name: '할 일: 서버를 켠다' })).toBeChecked();
  await expect(a.getByRole('region', { name: '첨부' }).getByRole('link', { name: '구성도.png' })).toBeVisible();
  await body(a).locator('.wf-toc').getByRole('button', { name: '설치 순서' }).click();

  // 내보낸 파일 — 그림이 파일 안에 있고 서버를 가리키지 않는다
  const menu = await openDocMoreMenu(a);
  const [file] = await Promise.all([a.waitForEvent('download'), menu.getByRole('menuitem', { name: 'HTML로 내보내기' }).click()]);
  const html = await readFile((await file.path())!, 'utf8');
  expect(html).toContain('src="data:image/png;base64,');
  expect(html).not.toContain('/api/attachments/');
  expect(html).toContain('☑');
});

test('**남의 페이지에 복사한 그림은 원래 페이지를 볼 수 있는 사람에게만 보인다** — 붙여 넣기로 올리고 복사한다', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  await login(a, ADMIN.username, ADMIN.password);
  // 동료가 볼 수 없는 공간의 페이지에 그림을 붙여 넣는다 — 캡처를 붙인 것처럼
  await createTeamSpace(a, `닫힌 공간 ${STAMP}`);
  await newPage(a, `닫힌 문서 ${STAMP}`);
  await body(a).click();
  await body(a).evaluate((el, b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG.toString('base64'));
  await expect(drawn(a)).toHaveCount(1);
  const src = (await drawn(a).getAttribute('src'))!;
  await save(a);
  await expect(a.getByRole('region', { name: '첨부' }).getByRole('link', { name: /^그림-\d{8}-\d{6}\.png$/ })).toBeVisible();

  // 동료와 같이 쓰는 공간의 페이지에 그 그림을 복사한다 — 다시 올리지 않고 주소를 가리킨다
  await createTeamSpace(a, `열린 공간 ${STAMP}`);
  await openSpaceSettings(a);
  await a.getByLabel('아이디로 Crew 추가').fill(mate.username);
  await a.getByRole('button', { name: '추가' }).click();
  await a.getByRole('tab', { name: '문서' }).click();
  const id = await newPage(a, `열린 문서 ${STAMP}`);
  await body(a).click();
  await body(a).evaluate((el, url) => {
    const data = new DataTransfer();
    data.setData('text/html', `<img src="${location.origin}${url}" alt="닫힌 그림"><p>바깥 그림<img src="https://example.internal/x.png"></p>`);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, src);
  await expect(drawn(a)).toHaveCount(1);
  await expect(drawn(a)).toHaveAttribute('src', src);
  await save(a);
  await expect.poll(() => natural(a)).toBe(1);

  const b = await (await browser.newContext()).newPage();
  await login(b, mate.username, mate.password);
  await b.goto(`/pages/${id}`);
  await expect(body(b)).toContainText('바깥 그림');
  await expect(body(b)).toContainText('그림을 볼 수 없다: 닫힌 그림');
  expect((await b.request.get(src)).status()).toBe(404);
});
