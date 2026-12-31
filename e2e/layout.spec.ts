import { CSRF_HEADER, CSRF_HEADER_VALUE, DOCUMENT_SCHEMA_VERSION } from '@workfluence/shared';
import { expect, test, type Page } from '@playwright/test';
import { cleanup, createAdmin, createMember, createTeamSpace, newAdmin } from './fixtures';

const ROOT = newAdmin('layout');
const LONG_STAMP = Date.now();
const LONG_USER = {
  username: `e2e-very-long-username-for-table-overflow-check-${LONG_STAMP}`,
  displayName: '긴계정사용자',
  email: `very.long.department.email.address.${LONG_STAMP}@subdomain.example.internal`,
  password: 'E2e-Long-2026!',
};

/**
 * Phase 17 화면 전면의 기계 판정 (P17 설계서 J.8, FR-1851·1856·1860) — 사용자의 2번("모바일처럼 굉장히 좁음")과 4번("입력하는 창이 구분되어야 함")을
 * 사람의 눈 대신 수치로 본다. 1280px(1920×1080에 배율 150%)과 1920px에서 주요 화면 12곳을 열어
 * - 가로 스크롤이 없다
 * - 1280px에서 본문(main)이 900px 이상이다(예전 `.shell`은 560px)
 * - 1920px에서 표 화면의 본문 폭은 1440px에서 멈춘다
 * - 편집 화면의 제목 칸·본문 칸 테두리가 바탕과 3:1 이상이다(WCAG 1.4.11 — 예전 테두리는 1.35:1)
 * 화면은 `.local/tmp/playwright/layout/`에 남긴다 — 사람이 모양을 볼 때 쓴다(저장소에 넣지 않는다)
 */

test.beforeAll(async () => {
  await createAdmin(ROOT, 'root');
  await createMember(LONG_USER);
});
test.afterAll(() => cleanup([ROOT.username, LONG_USER.username]));

/** 색 문자열(rgb/rgba) → 상대 휘도 (WCAG 2.x) */
function luminance(color: string): number {
  const [r, g, b] = (color.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('아이디').fill(ROOT.username);
  await page.getByLabel('비밀번호').fill(ROOT.password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * **데이터가 온 뒤에 잰다** (병합 전 검토 1) — 화면은 머리(h1)를 먼저 그리고 목록·표는 응답 뒤에 그린다. h1만 보고 재면 불러오는 중인 화면을 재고
 * 찍어, 표·거르기 줄이 들어온 뒤 넘쳐도 초록불이었다(T-066과 같은 모양). 요청이 멎고, 본문과 왼쪽 칸의 "불러오는 중…"이 모두 사라지고, 그 화면의
 * 내용(`ready` — 표·목록·빈 상태·본문)이 보일 때까지 기다린다
 */
async function settle(page: Page, ready?: string) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.app-body .loading')).toHaveCount(0);
  if (ready) await expect(page.locator(`#main :is(${ready})`).first()).toBeVisible();
}

/** 가로 스크롤과 본문 폭 */
async function measure(page: Page) {
  return page.evaluate(() => {
    const main = document.getElementById('main')!;
    const cs = getComputedStyle(main);
    const inner = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const pageEl = main.querySelector('.page');
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      mainInner: Math.round(inner),
      pageWidth: pageEl ? Math.round(pageEl.getBoundingClientRect().width) : null,
    };
  });
}

test('PC 폭에서 모든 주요 화면이 넓고 가로로 넘치지 않으며, 편집 칸의 테두리가 보인다 (FR-1851·1856·1860)', async ({ page }) => {
  test.setTimeout(180_000);
  await login(page);

  // 스페이스·페이지를 만든다 — 스페이스 안의 화면(트리·보기·편집·이력)을 열기 위해
  const spaceName = `E2E 레이아웃 ${Date.now()}`;
  await createTeamSpace(page, spaceName);
  const spaceId = /\/spaces\/([0-9a-f-]+)/.exec(page.url())?.[1] ?? '';
  expect(spaceId).not.toBe('');
  const body = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const heading = (level: number, text: string) => ({ type: 'heading', attrs: { level }, content: text ? [{ type: 'text', text }] : [] });
  const filler = (n: number) => Array.from({ length: n }, (_, i) => body(`절 본문 문단 ${i + 1} — 긴 문서 스크롤과 목차 동작을 확인하기 위한 합성 문장이다. `.repeat(4)));
  const created = await page.request.post('/api/pages', {
    headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
    data: {
      spaceId,
      title: '레이아웃 확인 문서',
      content: {
        type: 'doc',
        attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION },
        content: [
          heading(2, '1. 개요'),
          body('본문 한 줄은 읽기 폭에서 접힌다. '.repeat(12)),
          ...filler(12),
          heading(2, ''),
          heading(2, '2. 세부 절차'),
          ...filler(14),
          heading(2, '3. 마무리'),
          ...filler(14),
        ],
      },
    },
  });
  expect(created.ok()).toBe(true);
  const { id: pageId } = (await created.json()) as { id: string };

  // `ready` — 데이터가 왔다는 표시(표·목록·빈 상태·본문). 검색은 찾을 말이 없으면 칸만 있다
  const screens: { name: string; path: string; table?: boolean; ready?: string }[] = [
    { name: 'home', path: '/', table: true, ready: '.space-grid, .empty-state' },
    // 시안 B: 스페이스 첫 화면은 문서 목록이 기본 탭이다
    { name: 'space', path: `/spaces/${spaceId}`, table: true, ready: '[data-space-docs]' },
    { name: 'page-view', path: `/pages/${pageId}`, ready: '.doc-main .editor' },
    { name: 'page-edit', path: `/pages/${pageId}/edit`, ready: '.paper .editor' },
    { name: 'history', path: `/pages/${pageId}/history`, table: true, ready: '.row-list' },
    { name: 'search', path: '/search', table: true },
    { name: 'notifications', path: '/notifications', table: true, ready: '.row-list, .empty-state' },
    { name: 'trash', path: '/trash', table: true, ready: '.row-list, .empty-state' },
    { name: 'llm', path: '/llm', ready: '.empty-state' },
    { name: 'admin-users', path: '/admin/users', table: true, ready: 'tbody tr' },
    { name: 'admin-audit', path: '/admin/audit', ready: 'tbody tr' },
    { name: 'admin-llm', path: '/admin/llm', table: true, ready: 'table' },
  ];

  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 1080 });
    for (const s of screens) {
      await page.goto(s.path);
      await expect(page.locator('#main h1').first()).toBeVisible();
      await settle(page, s.ready);
      // 왼쪽 칸이 보인다 — 1280은 처음 접히는 폭(1280 미만)의 바로 위다
      await expect(page.locator('#side')).toBeVisible();
      const m = await measure(page);
      expect.soft(m.scrollWidth, `${s.name}@${width}: 가로 스크롤`).toBeLessThanOrEqual(m.innerWidth);
      if (width === 1280) expect.soft(m.mainInner, `${s.name}@1280: 본문 폭`).toBeGreaterThanOrEqual(900);
      if (width === 1920 && s.table && m.pageWidth !== null) expect.soft(m.pageWidth, `${s.name}@1920: 표 화면 상한`).toBeLessThanOrEqual(1440);
      await page.screenshot({ path: `.local/tmp/playwright/layout/${s.name}-${width}.png`, fullPage: false });
    }
  }

  // 편집 화면의 종이 한 장(F-030 시안 B): 제목 칸은 평소 아래 선(3:1 이상), 초점이 오면 네 변 테두리(3:1 이상)가 보인다
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/pages/${pageId}/edit`);
  await expect(page.getByRole('heading', { name: '페이지 편집' })).toBeVisible();
  const title = page.getByLabel('제목', { exact: true });
  const editor = page.getByRole('textbox', { name: '본문' });
  await expect(editor).toBeVisible();
  const restBorder = await title.evaluate((node) => {
    const paper = node.closest('.paper') ?? document.body;
    return { border: getComputedStyle(node).borderBottomColor, bg: getComputedStyle(paper).backgroundColor };
  });
  expect(contrast(restBorder.border, restBorder.bg), '제목 칸 아래 선 대비').toBeGreaterThanOrEqual(3);
  await title.focus();
  const focusBorder = await title.evaluate((node) => {
    const paper = node.closest('.paper') ?? document.body;
    return { border: getComputedStyle(node).borderTopColor, bg: getComputedStyle(paper).backgroundColor };
  });
  expect(contrast(focusBorder.border, focusBorder.bg), '제목 칸 초점 테두리 대비').toBeGreaterThanOrEqual(3);

  // 시안 B 고침 1.1·1.2: 1440px에서 자동 목차를 누르면 제목이 위 막대 아래에 보이고, 스크롤된 상태에서도 목차가 화면 안에 남는다
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/pages/${pageId}`);
  await settle(page, '.doc-main .editor');
  const toc = page.getByRole('navigation', { name: '이 문서의 목차' });
  await expect(toc).toBeVisible();
  await toc.getByRole('button', { name: '3. 마무리' }).click();
  const topbarBottom = (await page.locator('header.topbar').boundingBox())!.height;
  const thirdHeading = page.locator('.doc-main .editor.readonly .ProseMirror h2', { hasText: '3. 마무리' });
  await expect
    .poll(async () => {
      const box = await thirdHeading.boundingBox();
      return box ? box.y : -1;
    })
    .toBeGreaterThanOrEqual(topbarBottom);
  await expect
    .poll(async () => {
      const box = await thirdHeading.boundingBox();
      return box ? box.y : 9999;
    })
    .toBeLessThan(300);
  const tocBox = (await toc.boundingBox())!;
  expect(tocBox.y, '스크롤 뒤 목차 상단이 위 막대 아래에 있음').toBeGreaterThanOrEqual(topbarBottom);
  expect(tocBox.y + tocBox.height, '스크롤 뒤 목차가 화면 안에 있음').toBeLessThanOrEqual(900);

  // 시안 B 고침 2: 1280px·1440px 사용자 관리 표가 긴 아이디·email로도 넘치지 않는다
  for (const w of [1280, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto(`/admin/users?q=${encodeURIComponent(LONG_USER.username)}`);
    await settle(page, 'tbody tr');
    await expect(page.getByText(LONG_USER.username)).toBeVisible();
    const overflow = await page.locator('.table-scroll').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(overflow.sw, `사용자 관리 표@${w}: scrollWidth <= clientWidth`).toBeLessThanOrEqual(overflow.cw);
  }

  // 시안 B 고침 5.2: 홈 카드의 "열기 →" 자리를 눌러도 그 스페이스로 이동한다 (제목 링크 `::after`가 카드 전체를 덮으므로 좌표로 클릭)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await settle(page, '.space-grid');
  const card = page.locator('article.space-card', { hasText: spaceName });
  await expect(card).toBeVisible();
  const arrowBox = (await card.locator('.space-card-arrow').boundingBox())!;
  await page.mouse.click(arrowBox.x + arrowBox.width / 2, arrowBox.y + arrowBox.height / 2);
  await expect(page).toHaveURL(new RegExp(`/spaces/${spaceId}$`));

  // 06 #1: 제목 60개 문서에서 목차 아래 끝이 화면 안이고, 문서 가운데로 스크롤하면 강조 항목이 목차 칸 안에 보인다
  const sixtyContent = Array.from({ length: 60 }, (_, i) => [heading(2, `절 ${i + 1}`), body(`긴 문서 본문 문단 ${i + 1}. `.repeat(6))]).flat();
  const created60 = await page.request.post('/api/pages', {
    headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
    data: { spaceId, title: '제목 60개 목차 문서', content: { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: sixtyContent } },
  });
  expect(created60.ok()).toBe(true);
  const { id: page60Id } = (await created60.json()) as { id: string };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/pages/${page60Id}`);
  await settle(page, '.doc-main .editor');
  const toc60 = page.getByRole('navigation', { name: '이 문서의 목차' });
  await expect(toc60).toBeVisible();
  const toc60Box = (await toc60.boundingBox())!;
  expect(toc60Box.y + toc60Box.height, '제목 60개 목차 아래 끝이 화면 안').toBeLessThanOrEqual(900);
  // 문서 가운데로 스크롤(휠로 직접 스크롤한 것처럼 이동)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.55));
  await expect
    .poll(async () => {
      return toc60.evaluate((nav) => {
        const active = nav.querySelector('.toc-link.active');
        if (!active) return false;
        const nr = nav.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        return ar.top >= nr.top && ar.bottom <= nr.bottom;
      });
    })
    .toBe(true);
  // 목차 가로 잘림/스크롤 없음
  const tocOverflowX = await toc60.evaluate((nav) => ({ sw: nav.scrollWidth, cw: nav.clientWidth }));
  expect(tocOverflowX.sw, '목차 가로 넘침 없음').toBeLessThanOrEqual(tocOverflowX.cw);
});
