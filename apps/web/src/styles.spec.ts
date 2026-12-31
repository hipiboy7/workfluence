import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND_COLORS } from './components/icons';
import { TONES } from './components/tones';

/**
 * 색의 기계 판정 (P24_설계서_Theme FR-2701·2702·2708, NFR-270). `styles.css`의 토큰을 읽어 대비를 계산하고, 토큰 구획 밖에 박힌 색이 없는지,
 * 어둡게의 두 묶음이 같은지 본다. 토큰을 고치면 이 시험이 먼저 안다
 */
const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8');
const END = '/* 토큰 구획 끝 */';
const bare = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = bare(css.slice(0, css.indexOf(END)));
const rest = bare(css.slice(css.indexOf(END)));

/** 선택자의 첫 묶음 안 선언들 */
function block(selector: string): Record<string, string> {
  const at = tokens.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`토큰 묶음이 없다: ${selector}`);
  const body = tokens.slice(tokens.indexOf('{', at) + 1, tokens.indexOf('}', at));
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}
const light = block(':root');
const dark = { ...light, ...block(':root[data-theme="dark"]') };
const THEMES = [
  ['밝게', light],
  ['어둡게', dark],
] as const;

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
/** `color-mix(in srgb, a p%, b)` — 둘 다 불투명할 때. 투명과 섞은 것을 바탕에 얹은 결과도 같은 식이다 */
const mix = (a: Rgb, p: number, b: Rgb): Rgb => a.map((v, i) => v * p + b[i]! * (1 - p)) as Rgb;
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** 바탕의 이름 → 색. `이름+hover`처럼 쓰면 글자색을 6%(올림)·7%(배지)·10%(눌림) 섞는다 */
const OVER: Record<string, number> = { hover: 0.06, badge: 0.07, press: 0.1 };
function surface(t: Record<string, string>, name: string): Rgb {
  const [base, over] = name.split('+') as [string, string | undefined];
  const c = hex(t[base]!);
  return over ? mix(hex(t['--text']!), OVER[over]!, c) : c;
}

/** 글자 짝 — 4.5:1 이상 */
const TEXT_PAIRS: [string, string[]][] = [
  ['--text', ['--bg', '--surface', '--side', '--raised', '--side+press', '--surface+press', '--user-bg', '--add-bg', '--del-bg', '--accent-weak', '--ok-bg', '--warn-bg', '--bad-bg', '--code-bg']],
  ['--muted', ['--bg', '--surface', '--side', '--raised', '--surface+hover', '--surface+badge']],
  ['--faint-text', ['--bg', '--surface', '--side']],
  ['--accent', ['--bg', '--surface', '--accent-weak', '--raised', '--user-bg', '--surface+hover', '--warn-bg', '--bad-bg', '--ok-bg']],
  ['--accent-text', ['--accent', '--bad']],
  ['--ok-on-bg', ['--ok-bg', '--surface']],
  ['--warn', ['--warn-bg', '--surface', '--raised']],
  ['--bad', ['--bad-bg', '--surface', '--bg', '--surface+hover']],
  ['--bg', ['--text']],
];
/** 부품의 경계 — 3:1 이상 (WCAG 1.4.11). 누르는 단추는 글자가 단추를 알려 `--border-strong`을 쓴다 */
const EDGE_PAIRS: [string, string[]][] = [
  // 거르기 줄(`--raised`) 위의 칸도 안쪽 바탕(`--bg`)과 견준다 — 어둡게의 `--raised` 쪽은 2.77이다
  ['--control-border', ['--bg', '--surface']],
  ['--add-mark', ['--add-bg']],
  ['--del-mark', ['--del-bg']],
  ['--warn', ['--raised']],
  ['--accent', ['--bg', '--surface', '--side', '--raised', '--surface+hover']],
];

describe.each(THEMES)('대비 — %s (FR-2702)', (_name, t) => {
  it.each(TEXT_PAIRS.flatMap(([fg, bgs]) => bgs.map((bg) => [fg, bg] as const)))('글 %s on %s ≥ 4.5', (fg, bg) => {
    expect(contrast(hex(t[fg]!), surface(t, bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(EDGE_PAIRS.flatMap(([fg, bgs]) => bgs.map((bg) => [fg, bg] as const)))('경계 %s on %s ≥ 3', (fg, bg) => {
    expect(contrast(hex(t[fg]!), surface(t, bg))).toBeGreaterThanOrEqual(3);
  });

  it('**사람별 색을 섞은 말풍선** — 본문은 10:1, 말풍선 안의 작은 글과 강조는 4.5:1을 넘고 열 색이 서로 다르다 (FR-2708)', () => {
    const p = parseFloat(t['--tone-mix']!) / 100;
    const bubbles = TONES.map((tone) => mix(hex(tone), p, hex(t['--surface']!)));
    for (const b of bubbles) {
      expect(contrast(hex(t['--text']!), b)).toBeGreaterThanOrEqual(10);
      expect(contrast(hex(t['--muted']!), b)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(t['--accent']!), b)).toBeGreaterThanOrEqual(4.5);
    }
    expect(new Set(bubbles.map((b) => b.map(Math.round).join())).size).toBe(TONES.length);
  });
});

describe('두 테마에서 같은 색', () => {
  it('**사람별 색은 CSS와 TS가 같고**, 그 위의 흰 이름표 글이 4.5:1을 넘는다 (FR-2708)', () => {
    expect(TONES.map((_, i) => light[`--tone-${i}`])).toEqual([...TONES]);
    for (const c of TONES) expect(contrast(hex(light['--on-fixed']!), hex(c))).toBeGreaterThanOrEqual(4.5);
    for (let i = 0; i < TONES.length; i += 1) expect(rest).toContain(`.chat-msg.tone-${i} { background: color-mix(in srgb, var(--tone-${i}) var(--tone-mix), var(--surface)); }`);
  });

  it('상표 면과 표지의 색이 같고 흰 글이 읽힌다 (FR-2709)', () => {
    expect([light['--brand-from'], light['--brand-to']]).toEqual([BRAND_COLORS.from, BRAND_COLORS.to]);
    // 왼쪽 면의 가장 옅은 글은 흰색 86%다
    for (const c of [BRAND_COLORS.from, BRAND_COLORS.to]) expect(contrast(mix(hex('#ffffff'), 0.86, hex(c)), hex(c))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('토큰의 짜임 (FR-2700·2701·2707)', () => {
  it('**테마를 붙이기 전의 어둡게 묶음은 붙인 뒤의 것과 같다**', () => {
    expect(block(':root:not([data-theme])')).toEqual(block(':root[data-theme="dark"]'));
  });

  it('어둡게 묶음의 이름은 모두 밝게 묶음에 있다', () => {
    expect(Object.keys(block(':root[data-theme="dark"]')).filter((k) => !(k in light))).toEqual([]);
  });

  it('**어둡게는 화면(screen)에서만이다** — 인쇄는 늘 밝게 (FR-2707)', () => {
    expect(tokens.match(/@media[^{]*/g)?.map((m) => m.trim())).toEqual(['@media screen', '@media screen and (prefers-color-scheme: dark)']);
    for (const sel of [':root[data-theme="dark"]', ':root:not([data-theme])']) expect(tokens.lastIndexOf('@media screen', tokens.indexOf(sel))).toBeGreaterThan(0);
  });

  it('**토큰 구획 밖에 박힌 색이 없다** (FR-2701)', () => {
    expect(rest.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []).toEqual([]);
  });

  it('쓰는 토큰은 모두 있다 — 없는 이름은 조용히 물려받은 색이 된다', () => {
    // 화면이 재서 넣는 치수(`stickyBars.ts`)는 대신 쓸 값과 함께 쓴다
    const used = [...bare(css).matchAll(/var\((--[\w-]+)(,)?/g)].filter((m) => !m[2]).map((m) => m[1]!);
    expect([...new Set(used)].filter((k) => !(k in light))).toEqual([]);
  });

  it('**TS·TSX에 박힌 색은 토큰을 못 쓰는 두 곳뿐이다** — 상표 표지(SVG)와 커서로 보내는 사람별 색', () => {
    const src = import.meta.dirname;
    const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/\.spec\.tsx?$/.test(f))
      .filter((f) => /['"`]#[0-9a-f]{3,8}['"`]|rgba?\(\d|hsla?\(\d/i.test(readFileSync(join(src, f), 'utf8')));
    expect(found.sort()).toEqual(['components/icons.tsx', 'components/tones.ts']);
  });
});
