import { expect, test, type Page } from '@playwright/test';
import { CSRF_HEADER, CSRF_HEADER_VALUE, DOCUMENT_SCHEMA_VERSION } from '../packages/shared/src/constants';
import { cleanup, createMember, createTeamSpace, openDocMoreMenu, openSpaceSettings } from './fixtures';

/**
 * Phase 23 인수 기준 (P23_설계서_Restrict B절, F-028) — 보기 제한을 걸면 고르지 않은 Crew에게 하위까지 사라지고(FR-2600~2603), 제한된 상위 밖으로
 * 옮기기 전에 말하고(FR-2607), 자물쇠가 이름을 갖는다(FR-2609). 편집 제한에서는 읽고 댓글을 달지만 고치지 못한다(FR-2606).
 * 관리자는 제한을 지나가므로 셋 다 일반 사용자다
 */
const STAMP = Date.now();
const member = (tag: string, displayName: string) => ({ username: `e2e-restrict-${tag}-${STAMP}`, displayName, password: 'E2e-Mate-2026!' });
const owner = member('owner', 'E2E 제한주인');
const editor = member('editor', 'E2E 제한건이');
const mate = member('mate', 'E2E 제한동료');

test.beforeAll(async () => {
  for (const m of [owner, editor, mate]) await createMember(m);
});
test.afterAll(() => cleanup([owner.username, editor.username, mate.username]));

async function login(page: Page, who: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('아이디').fill(who.username);
  await page.getByLabel('비밀번호').fill(who.password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** 주인이 팀 공간을 만들고 둘을 editor로 넣는다 */
async function openSpace(page: Page, name: string): Promise<{ url: string; id: string }> {
  await createTeamSpace(page, name);
  const url = page.url();
  await openSpaceSettings(page);
  for (const m of [editor, mate]) {
    await page.getByLabel('아이디로 Crew 추가').fill(m.username);
    await page.getByRole('button', { name: '추가', exact: true }).click();
    await expect(page.getByRole('cell', { name: m.username, exact: true })).toBeVisible();
  }
  return { url, id: /\/spaces\/([0-9a-f-]+)/.exec(url)![1]! };
}

/** 페이지는 API로 만든다 — 만드는 화면은 `tree.spec.ts`가 본다 */
async function newPage(page: Page, spaceId: string, title: string, parentId: string | null = null): Promise<string> {
  const res = await page.request.post('/api/pages', {
    headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
    data: { spaceId, parentId, title, content: { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: `${title}의 본문` }] }] } },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

const tree = (page: Page) => page.getByRole('list', { name: '페이지 트리' });
const inTree = (page: Page, title: string) => tree(page).getByRole('link', { name: title, exact: true });
const main = (page: Page) => page.getByRole('main');

async function openRestrict(page: Page) {
  await (await openDocMoreMenu(page)).getByRole('menuitem', { name: '제한', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '페이지 제한' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('공간의 주인과 관리자는 언제나 볼 수 있다.')).toBeVisible();
  return dialog;
}

test('보기 제한 — 고르지 않은 Crew에게 하위까지 사라지고, 밖으로 옮기기 전에 말한다', async ({ browser }) => {
  const [a, b, c] = await Promise.all([0, 1, 2].map(async () => (await browser.newContext()).newPage()));
  await login(a!, owner);
  const space = await openSpace(a!, `제한 공간 ${STAMP}`);
  const [parentTitle, childTitle, openTitle] = [`평가 기록 ${STAMP}`, `면담 메모 ${STAMP}`, `공개 안내 ${STAMP}`];
  const parent = await newPage(a!, space.id, parentTitle);
  const child = await newPage(a!, space.id, childTitle, parent);
  await newPage(a!, space.id, openTitle);

  // 걸기 전에는 동료에게 셋 다 보인다
  await login(c!, mate);
  await c!.goto(space.url);
  for (const t of [parentTitle, childTitle, openTitle]) await expect(inTree(c!, t)).toBeVisible();

  // 1) editor가 화면에서 보기 제한을 건다 — 동료는 고르지 않는다
  await login(b!, editor);
  await b!.goto(`/pages/${parent}`);
  const dialog = await openRestrict(b!);
  await expect(dialog.getByRole('radio', { name: '제한 없음', exact: true })).toBeChecked();
  await dialog.getByRole('radio', { name: '보기 제한', exact: true }).check();
  // 하위에는 먹지 않는다는 말이 고르는 자리에 있고, 공간의 주인은 목록에 없다
  await expect(dialog.getByText('따로 제한하지 않은 하위 페이지는 고치고 옮길 수 있다')).toBeVisible();
  await expect(dialog.getByLabel(`${mate.displayName}의 권한`, { exact: true }).locator('option:checked')).toHaveText('고르지 않음');
  await expect(dialog.getByLabel(`${owner.displayName}의 권한`, { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(b!.getByText('제한을 바꿨다.', { exact: true })).toBeVisible();

  // 자물쇠 — 제목 옆과 트리. 제목의 이름은 그대로다
  await expect(main(b!).getByRole('heading', { level: 1, name: parentTitle, exact: true })).toBeVisible();
  await expect(main(b!).getByRole('img', { name: '보기 제한', exact: true })).toBeVisible();
  await expect(tree(b!).getByRole('img', { name: '보기 제한', exact: true })).toHaveCount(1);
  await expect(tree(b!).getByRole('img', { name: `상위 페이지 ‘${parentTitle}’에서 물려받은 보기 제한`, exact: true })).toHaveCount(1);

  // 2) 동료에게는 트리에서 하위까지 사라지고, 주소로 열면 없는 페이지와 같다
  await c!.goto(space.url);
  await expect(inTree(c!, openTitle)).toBeVisible();
  await expect(inTree(c!, parentTitle)).toHaveCount(0);
  await expect(inTree(c!, childTitle)).toHaveCount(0);
  for (const id of [parent, child]) {
    await c!.goto(`/pages/${id}`);
    await expect(c!.getByText('페이지를 찾을 수 없다').first()).toBeVisible();
    await expect(c!.getByText(parentTitle)).toHaveCount(0);
  }
  // 공간의 주인은 고르지 않아도 본다
  await a!.goto(`/pages/${child}`);
  await expect(main(a!).getByText(`${childTitle}의 본문`)).toBeVisible();

  // 3) 하위를 제한된 상위 밖으로 옮기려 하면 옮기기 전에 말한다. 제자리로 되돌리면 말하지 않는다
  await b!.goto(`/pages/${child}`);
  await expect(main(b!).getByText(`상위 페이지 ‘${parentTitle}’의 제한을 물려받았다.`)).toBeVisible();
  await expect(main(b!).getByRole('img', { name: '물려받은 보기 제한', exact: true })).toBeVisible();
  await (await openDocMoreMenu(b!)).getByRole('menuitem', { name: '옮기기', exact: true }).click();
  const mover = b!.getByRole('region', { name: '페이지 옮기기' });
  const warning = mover.getByRole('status').filter({ hasText: `옮기면 공간의 모두가 볼 수 있게 된다 — 상위 페이지 ‘${parentTitle}’의 제한을 더 물려받지 않는다.` });
  await expect(mover.getByLabel('어디 아래로')).toBeVisible();
  await expect(warning).toHaveCount(0);
  await mover.getByLabel('어디 아래로').selectOption({ label: '맨 위' });
  await expect(warning).toBeVisible();
  await mover.getByLabel('어디 아래로').selectOption(parent);
  await expect(warning).toHaveCount(0);
  await mover.getByLabel('어디 아래로').selectOption({ label: '맨 위' });
  await expect(warning).toBeVisible();
  await mover.getByRole('button', { name: '옮기기', exact: true }).click();
  await expect(b!).toHaveURL(space.url);

  // 말한 대로 됐다 — 옮긴 것만 동료에게 보인다
  await c!.goto(space.url);
  await expect(inTree(c!, childTitle)).toBeVisible();
  await expect(inTree(c!, parentTitle)).toHaveCount(0);
});

test('편집 제한 — 모두 읽고 댓글을 달지만 고른 사람만 고친다. 풀면 돌아온다', async ({ browser }) => {
  const [a, b, c] = await Promise.all([0, 1, 2].map(async () => (await browser.newContext()).newPage()));
  await login(a!, owner);
  const space = await openSpace(a!, `편집 제한 공간 ${STAMP}`);
  const title = `운영 매뉴얼 ${STAMP}`;
  const id = await newPage(a!, space.id, title);

  await login(c!, mate);
  await c!.goto(`/pages/${id}`);
  await expect(main(c!).getByRole('link', { name: '편집', exact: true })).toBeVisible();

  await login(b!, editor);
  await b!.goto(`/pages/${id}`);
  let dialog = await openRestrict(b!);
  await dialog.getByRole('radio', { name: '편집 제한', exact: true }).check();
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 동료는 읽고 댓글을 단다. 편집도 제한도 없다
  await c!.goto(`/pages/${id}`);
  await expect(main(c!).getByText(`${title}의 본문`)).toBeVisible();
  await expect(main(c!).getByRole('img', { name: '편집 제한', exact: true })).toBeVisible();
  await expect(main(c!).getByRole('link', { name: '편집', exact: true })).toHaveCount(0);
  const menu = await openDocMoreMenu(c!);
  await expect(menu.getByRole('menuitem', { name: 'HTML로 내보내기' })).toBeVisible();
  for (const name of ['제한', '옮기기', '삭제']) await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
  await c!.keyboard.press('Escape');
  const comments = c!.getByRole('region', { name: '댓글', exact: true });
  await comments.getByRole('textbox', { name: '댓글 쓰기' }).click();
  await c!.keyboard.type('3절의 순서가 바뀌었다');
  await comments.getByRole('button', { name: '등록', exact: true }).click();
  await expect(comments.getByText('3절의 순서가 바뀌었다')).toBeVisible();

  // 주소로 편집을 열면 편집기 대신 까닭과 보기로 가는 길이 있다
  await c!.goto(`/pages/${id}/edit`);
  await expect(c!.getByText('이 페이지는 편집이 제한되어 있다 — 고칠 수 있는 사람으로 고르지 않았다.')).toBeVisible();
  await expect(c!.locator('.editor .ProseMirror')).toHaveCount(0);
  await main(c!).getByRole('link', { name: '보기로', exact: true }).click();
  await expect(c!).toHaveURL(new RegExp(`/pages/${id}$`));

  // 풀면 동료에게 편집이 돌아온다
  dialog = await openRestrict(b!);
  await expect(dialog.getByRole('radio', { name: '편집 제한', exact: true })).toBeChecked();
  await dialog.getByRole('radio', { name: '제한 없음', exact: true }).check();
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await c!.reload();
  await expect(main(c!).getByRole('link', { name: '편집', exact: true })).toBeVisible();
  await expect(main(c!).getByRole('img', { name: '편집 제한', exact: true })).toHaveCount(0);
});
