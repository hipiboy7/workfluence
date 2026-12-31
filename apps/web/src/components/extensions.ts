import { Extension, type AnyExtension } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { ALLOWED_LINK_HREF, TABLE_LIMITS, nodeAttrProblems } from '@workfluence/shared';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Transaction } from '@tiptap/pm/state';
import { ImageUpload, type UploadImage } from './imageUpload';
import { richNodes } from './richNodes';
import { AttrStep, ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform';

/**
 * **링크가 되어도 되는 주소인가** — 서버 검증과 같은 식이다(7절: http(s)·내부 경로·앵커만, P9_설계서_Gate FR-1008).
 *
 * 편집기(TipTap Link)의 기본은 `mailto:`·`tel:` 등도 링크로 만들고, 이메일 주소를 치면 `mailto:` 링크가 자동으로 생겼다.
 * 서버는 그것을 받지 않아 **그 문서의 저장이 멈췄다**(Phase 6부터, P9 B.2). 편집기가 서버와 다른 규칙을 들면 같은 일이
 * 또 생긴다 — 그래서 식을 공유 패키지에서 가져온다. 스킴 없이 친 주소(`www.example.internal`)도 링크가 되지 않는다:
 * 자동 링크가 검사하는 값은 친 글자 그대로라, 그것을 받아 주면 붙여 넣은 HTML의 상대 주소도 함께 받게 된다.
 */
export function linkAllowed(url: string): boolean {
  return ALLOWED_LINK_HREF.test(url.trim());
}

/**
 * **링크 `rel`에서 `opener` 낱말을 뺀다** — 남는 것이 없으면 `null` (P9 세 번째 묶음 "스스로 찾은 것", FR-1007).
 *
 * TipTap의 링크는 붙여 넣은 `<a rel="…">`의 `rel`을 그대로 둔다. 서버(정본 검증·관문)는 `opener` 낱말을 받지 않으므로 — 새 창이 이
 * 위키 창을 다른 곳으로 옮길 수 있다 — 그대로 두면 **편집기가 만든 것 때문에 정상 사용자가 끊긴다.** 다른 낱말은 서버가 받는다.
 */
export function relWithoutOpener(rel: string | null): string | null {
  if (rel === null) return null;
  const kept = rel.split(/\s+/).filter((w) => w && w.toLowerCase() !== 'opener');
  return kept.length ? kept.join(' ') : null;
}

function withoutOpener(fragment: Fragment): Fragment {
  const nodes: PMNode[] = [];
  fragment.forEach((node) => {
    if (!node.isText) {
      nodes.push(node.copy(withoutOpener(node.content)));
      return;
    }
    const marks = node.marks.map((m) =>
      m.type.name === 'link' && typeof m.attrs.rel === 'string' && relWithoutOpener(m.attrs.rel) !== m.attrs.rel
        ? m.type.create({ ...m.attrs, rel: relWithoutOpener(m.attrs.rel) })
        : m,
    );
    nodes.push(node.mark(marks));
  });
  return Fragment.fromArray(nodes);
}

/** 붙여 넣거나 끌어 놓는 조각의 링크마다 `relWithoutOpener`를 적용한다 */
export function sliceWithoutOpener(slice: Slice): Slice {
  return new Slice(withoutOpener(slice.content), slice.openStart, slice.openEnd);
}

/**
 * 붙여 넣기·끌어 놓기의 **조각**을 고친다. HTML 문자열(`transformPastedHTML`)이 아니라 스키마로 읽힌 조각을 본다 — 다시 파싱하지
 * 않고, 스키마가 바뀌지 않아 대조 시험(`extensions.spec.ts`)이 그대로다. ProseMirror는 끌어 놓기에도 `transformPasted`를 부른다
 */
const PastedLinkRel = Extension.create({
  name: 'pastedLinkRel',
  addProseMirrorPlugins() {
    return [new Plugin({ props: { transformPasted: sliceWithoutOpener } })];
  },
});

/**
 * 붙여 넣은 HTML의 **합치는 수**를 서버가 받는 범위로 (P12_설계서_Limits D.4, FR-1323). TipTap은 `colspan`·`rowspan`을 그대로 읽는다 —
 * 숫자가 아니면 글자로, 큰 값은 그대로 남아 관문이 그 사람을 끊었다. 정수가 아니거나 1보다 작으면 1, 넘으면 상한(브라우저가 그리는 것과 같다)
 */
export function clampSpan(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(typeof raw === 'string' ? raw : '', 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(Math.trunc(n), TABLE_LIMITS.maxSpan);
}

/**
 * 붙여 넣은 **열 너비** — TipTap은 `parseInt`로 읽어 숫자가 아닌 칸이 `NaN`이 된다. 그 칸은 비우고(null), 넘는 너비는 상한으로, 칸 수도
 * 상한까지 (FR-1323). 0은 둔다 — 표 편집(prosemirror-tables)이 "너비 없음"으로 쓰는 값이다. 모두 비면 너비가 없는 것(null)이다
 */
export function clampColwidth(raw: unknown): (number | null)[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw
    .slice(0, TABLE_LIMITS.maxSpan)
    .map((w: unknown) => (typeof w === 'number' && Number.isFinite(w) && w >= 0 ? Math.min(Math.trunc(w), TABLE_LIMITS.maxColWidthPx) : null));
  return out.some((w) => w !== null) ? out : null;
}

type AttrSpec = { default?: unknown; parseHTML?: (el: HTMLElement) => unknown };

/** 표 칸·표 머리 — 붙여 넣은 값을 범위로 줄인다. 이름과 속성 키는 그대로다(대조 시험) */
function boundedCell<T extends typeof TableCell | typeof TableHeader>(cell: T): T {
  return cell.extend({
    addAttributes() {
      const parent = (this.parent?.() ?? {}) as Record<string, AttrSpec>;
      return {
        ...parent,
        colspan: { ...parent.colspan, parseHTML: (el: HTMLElement) => clampSpan(el.getAttribute('colspan')) },
        rowspan: { ...parent.rowspan, parseHTML: (el: HTMLElement) => clampSpan(el.getAttribute('rowspan')) },
        colwidth: { ...parent.colwidth, parseHTML: (el: HTMLElement) => clampColwidth(parent.colwidth?.parseHTML?.(el)) },
      };
    },
  }) as T;
}

/** 표 칸의 값이 서버가 받는 범위 밖인가 — 서버의 정본 검증·관문과 **같은 함수**다(`nodeAttrProblems`) */
function badCell(node: PMNode): boolean {
  return (node.type.name === 'tableCell' || node.type.name === 'tableHeader') && nodeAttrProblems(node.type.name, node.attrs).length > 0;
}

/** 이 트랜잭션이 범위 밖의 표 칸 값을 **만드는가** — 들어오는 조각과 속성 바꾸기만 본다(문서 전체를 훑지 않는다) */
export function makesBadCell(tr: Transaction): boolean {
  for (const step of tr.steps) {
    if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) {
      let bad = false;
      step.slice.content.descendants((n) => {
        if (badCell(n)) bad = true;
        return !bad;
      });
      if (bad) return true;
    } else if (step instanceof AttrStep && ['colspan', 'rowspan', 'colwidth'].includes(step.attr)) {
      const node = tr.docs[tr.steps.indexOf(step)]?.nodeAt(step.pos);
      if (node && badCell(node.type.create({ ...node.attrs, [step.attr]: step.value }))) return true;
    }
  }
  return false;
}

/**
 * **표 명령이 범위 밖의 값을 만들면 그 편집을 하지 않는다** (P12 보안 검토 2 · 코드 리뷰 2). 붙여 넣기는 줄이지만(`boundedCell`), 칸 합치기·
 * 열 넣기는 있는 값을 더한다 — 누가 `colspan` 999를 심어 두면 옆 칸과 합친 동료의 편집기가 1001을 만들어 관문에 끊겼다. 서버와 같은 판정으로
 * 편집기가 먼저 거른다. **남에게서 온 변경(실시간 동기화)은 거르지 않는다** — 거르면 화면과 공유 문서가 어긋난다
 */
const BoundedTableValues = Extension.create({
  name: 'boundedTableValues',
  addProseMirrorPlugins() {
    return [new Plugin({ filterTransaction: (tr) => !tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined || !makesBadCell(tr) })];
  },
});

/**
 * **두 편집기가 쓰는 확장 목록** (P9 D.7, FR-1007). 보기·편집용(`Editor.tsx`)과 실시간(`CollabEditor.tsx`)이 이것 하나를 쓴다 —
 * 따로 들면 한쪽만 바뀐다. 이 목록에서 뽑은 스키마가 서버 허용 목록과 같은지를 `extensions.spec.ts`가 본다.
 *
 * `collab`이면 실행 취소를 끈다 — Yjs가 자기 실행 취소를 들고 있어 둘을 같이 두면 내 취소가 남의 편집까지 되돌린다.
 * `upload`를 주면 그림 파일을 붙여 넣고 끌어 놓을 수 있다(P22 FR-2511) — 스키마는 바뀌지 않는다.
 */
export function editorExtensions(opts: { collab?: boolean; upload?: UploadImage } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      ...(opts.collab ? { undoRedo: false as const } : {}),
      link: {
        // 붙여 넣은 HTML의 `href`, 링크 명령, 자동 링크의 후보가 모두 이것을 지난다. TipTap의 기본 검사(XSS 방어)도 그대로 둔다
        isAllowedUri: (url, ctx) => ctx.defaultValidate(url) && linkAllowed(url),
        // 붙여 넣기는 위의 검사를 거치지 않고 이것만 본다 — 이메일을 붙여 넣으면 `mailto:`가 되던 길
        shouldAutoLink: linkAllowed,
      },
    }),
    Table.configure({ resizable: false }),
    TableRow,
    boundedCell(TableHeader),
    boundedCell(TableCell),
    BoundedTableValues,
    PastedLinkRel,
    // 그림·안내 상자·목차·할 일 (P22)
    ...richNodes(),
    ...(opts.upload ? [ImageUpload.configure({ upload: opts.upload })] : []),
  ];
}
