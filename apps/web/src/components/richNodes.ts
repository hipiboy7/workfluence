import { Node, mergeAttributes, type AnyExtension, type Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { CALLOUT_LABELS, IMAGE_LIMITS, attachmentIdOf, imageSrcOf, inToc, isCalloutKind, type CalloutKind } from '@workfluence/shared';

/**
 * 본문의 새 노드 넷 — 그림 · 안내 상자 · 목차 · 할 일 (P22_설계서_RichBody D.1·D.3, FR-2500~2540). 이름·속성·자식·순서는 서버 허용 목록과 같다 — 대조 시험
 * (`extensions.spec.ts`)이 본다. 화면에 보이는 글은 모두 한국어이고, 종류를 색으로만 말하지 않는다
 */

export const IMAGE_MISSING = '그림을 볼 수 없다';
export const TOC_TITLE = '목차';
export const TOC_EMPTY = '목차에 실을 제목(1~3단계)이 없다';
export const TOC_SPARE = '목차는 문서 맨 앞의 것 하나만 보인다';

/** 그림 설명 — 한 줄로 펴고 상한까지 자른다. 비면 `null`(없음). 넘치면 서버가 받지 않는다(FR-2501) */
export function cleanAlt(raw: string | null | undefined): string | null {
  // 자른 자리가 이모지의 가운데면 반쪽을 버린다
  const alt = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, IMAGE_LIMITS.maxAltChars).replace(/[\uD800-\uDBFF]$/, '');
  return alt || null;
}

/**
 * 붙여 넣은 HTML의 그림 주소 → 본문에 담을 주소. **이 위키의 첨부 그림만** 받는다(FR-2514) — 읽는 화면에서 복사하면 브라우저가 `https://이-위키/…/image`로
 * 적는다. 바깥 주소·`data:`는 `null`이고 그 그림은 빠진다
 */
export function wikiImageSrc(raw: string | null, origin: string): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.search || url.hash) return null;
  const id = attachmentIdOf(url.pathname.replace(/\/image$/, '').toLowerCase());
  return id ? imageSrcOf(id) : null;
}
export const hereOrigin = (): string => window.location.origin;

/** 화면이 부르는 주소 — 본문의 주소와 다르다(D.2). 그림만 주고 다운로드로 감사하지 않는 길이다 */
export const imageViewUrl = (src: string): string => `${src}/image`;

/** 그림 — 제 줄을 차지하는 블록(A.1-1). 볼 수 없으면(권한 없음·지워짐) 깨진 그림 대신 글로 말한다(FR-2512) */
export const WikiImage = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      // 기본값이 없다 — 주소 없는 그림은 만들 수 없다(`REQUIRED_ATTRS`)
      src: { isRequired: true, parseHTML: (el: HTMLElement) => wikiImageSrc(el.getAttribute('src'), hereOrigin()), renderHTML: (a) => ({ src: imageViewUrl(String(a.src)) }) },
      alt: { default: null, parseHTML: (el: HTMLElement) => cleanAlt(el.getAttribute('alt')), renderHTML: (a) => ({ alt: a.alt ?? '' }) },
    };
  },
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: (el) => (wikiImageSrc((el as HTMLElement).getAttribute('src'), hereOrigin()) ? null : false) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', HTMLAttributes];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'wf-image';
      let shown: PMNode | null = null;
      const draw = (n: PMNode) => {
        const alt = (n.attrs.alt as string | null) ?? '';
        const was = shown;
        shown = n;
        const img = dom.querySelector('img');
        if (was && was.attrs.src === n.attrs.src && img) {
          img.alt = alt;
          return;
        }
        if (was && was.attrs.src === n.attrs.src) return missing(alt);
        const next = document.createElement('img');
        next.alt = alt;
        next.decoding = 'async';
        // 끌기는 편집기가 노드째 한다 — 그림 자체를 끌면 브라우저가 파일로 넘긴다
        next.draggable = false;
        next.addEventListener('error', () => {
          if (dom.contains(next)) missing((shown?.attrs.alt as string | null) ?? '');
        });
        next.src = imageViewUrl(String(n.attrs.src));
        dom.replaceChildren(next);
      };
      const missing = (alt: string) => {
        const p = document.createElement('span');
        p.className = 'wf-image-missing';
        p.textContent = alt ? `${IMAGE_MISSING}: ${alt}` : IMAGE_MISSING;
        dom.replaceChildren(p);
      };
      draw(node);
      return {
        dom,
        update: (n) => {
          if (n.type !== node.type) return false;
          draw(n);
          return true;
        },
      };
    };
  },
});

/** 안내 상자 (FR-2520) — 종류의 이름은 `data-label`로 두고 모양(`styles.css`)이 글로 그린다. 본문의 글이 아니라 복사·검색에 섞이지 않는다 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'info' satisfies CalloutKind,
        parseHTML: (el: HTMLElement) => {
          const kind = el.getAttribute('data-callout');
          return isCalloutKind(kind) ? kind : 'info';
        },
        renderHTML: (a) => {
          const kind = isCalloutKind(a.kind) ? a.kind : 'info';
          return { 'data-callout': kind, 'data-label': CALLOUT_LABELS[kind], 'aria-label': CALLOUT_LABELS[kind] };
        },
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ class: 'wf-callout', role: 'note' }, HTMLAttributes), 0];
  },
});

export type TocEntry = { pos: number; level: number; text: string };

/** 목차에 실을 제목들 — 오른쪽 자동 목차와 같은 판정(`inToc`)이다(A.1-5) */
export function tocEntries(doc: PMNode): TocEntry[] {
  const out: TocEntry[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name !== 'heading') return !n.isTextblock;
    const text = n.textContent.trim();
    if (inToc(n.attrs.level as number, text)) out.push({ pos, level: n.attrs.level as number, text });
    return false;
  });
  return out;
}

type TocState = { at: number | null; entries: TocEntry[] };

/** 맨 앞 목차의 자리와 실을 제목들. 목차가 없으면 제목을 찾지 않는다 */
function tocState(doc: PMNode): TocState {
  let at: number | null = null;
  doc.descendants((n, pos) => {
    if (at === null && n.type.name === 'toc') at = pos;
    return at === null && !n.isTextblock;
  });
  return { at, entries: at === null ? [] : tocEntries(doc) };
}

const line = (className: string, text: string): HTMLElement => {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
};
const drawSpare = (dom: HTMLElement) => dom.replaceChildren(line('wf-toc-title', TOC_TITLE), line('wf-toc-empty', TOC_SPARE));

function drawToc(dom: HTMLElement, entries: readonly TocEntry[], view: EditorView) {
  const title = line('wf-toc-title', TOC_TITLE);
  if (!entries.length) return dom.replaceChildren(title, line('wf-toc-empty', TOC_EMPTY));
  const list = document.createElement('ol');
  entries.forEach((entry, i) => {
    const li = document.createElement('li');
    li.dataset.level = String(entry.level);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = entry.text;
    // 자리는 누를 때 다시 찾는다 — 그린 뒤에 앞의 글이 늘었을 수 있다
    b.addEventListener('click', () => {
      const at = tocEntries(view.state.doc)[i];
      const el = at && view.nodeDOM(at.pos);
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    li.append(b);
    list.append(li);
  });
  dom.replaceChildren(title, list);
}

/**
 * **맨 앞의 목차 하나만 그린다** (A.1-9). 목차마다 제목을 다 그리면 목차 수 × 제목 수로 불어나, 수천 개를 넣은 문서 하나가 여는 사람의 브라우저를 멈춘다(병합 전
 * 보안 검토). 그래서 목차 노드가 저마다 듣지 않고 편집기에 하나인 이 플러그인이 문서를 한 번 읽는다
 */
const followHeadings = () =>
  new Plugin({
    view: (view) => {
      let shown: HTMLElement | null = null;
      let drawn = '';
      const sync = () => {
        const { at, entries } = tocState(view.state.doc);
        const found = at === null ? null : view.nodeDOM(at);
        const dom = found instanceof HTMLElement ? found : null;
        const key = JSON.stringify(entries.map((e) => [e.level, e.text]));
        if (dom === shown && key === drawn) return; // 글을 칠 때마다 다시 그리지 않는다
        if (shown && shown !== dom) drawSpare(shown);
        shown = dom;
        drawn = key;
        if (dom) drawToc(dom, entries, view);
      };
      sync();
      return {
        update: (_, prev) => {
          if (prev.doc !== view.state.doc || (shown && !view.dom.contains(shown))) sync();
        },
      };
    },
  });

/** 목차 (FR-2530) — 본문에는 "여기에 목차"만 담고, 화면이 제목을 읽어 그린다. 제목이 바뀌면 곧바로 따라간다 */
export const Toc = Node.create({
  name: 'toc',
  group: 'block',
  atom: true,

  parseHTML() {
    return [{ tag: 'div[data-toc]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-toc': '' }, HTMLAttributes)];
  },
  addProseMirrorPlugins() {
    return [followHeadings()];
  },

  addNodeView() {
    return () => {
      const dom = document.createElement('nav');
      dom.className = 'wf-toc';
      dom.setAttribute('aria-label', '본문 목차');
      drawSpare(dom); // 맨 앞의 것이면 `followHeadings`가 곧바로 제목을 그린다
      return {
        dom,
        // 항목을 누르는 것은 목차의 일이다 — 편집기가 받으면 노드를 고르느라 누름이 사라진다. 그 밖의 자리를 누르면 목차를 고른다(지울 수 있게)
        stopEvent: (e) => e.target instanceof HTMLElement && e.target.closest('button') !== null,
      };
    };
  },
});

/** 할 일 항목 — 읽는 화면에서는 네모가 눌리지 않는다(착수 쟁점 2). TipTap은 눌린 뒤 되돌리기만 해서 눌리는 것처럼 보였다 */
const WikiTaskItem = TaskItem.extend({
  addNodeView() {
    const make = this.parent?.();
    if (!make) return null;
    return (props) => {
      const view = make(props);
      const box = (view.dom as HTMLElement).querySelector<HTMLInputElement>('input[type="checkbox"]');
      // 만드는 순간에는 편집기의 뷰가 아직 없을 수 있어 `isEditable`이 아니라 설정을 본다
      const sync = () => {
        if (box) box.disabled = props.editor.options.editable === false;
      };
      sync();
      props.editor.on('update', sync); // `setEditable`이 알린다
      return {
        ...view,
        destroy: () => {
          props.editor.off('update', sync);
          view.destroy?.();
        },
      };
    };
  },
});

export const richNodes = (): AnyExtension[] => [
  WikiImage,
  Callout,
  Toc,
  TaskList,
  WikiTaskItem.configure({
    nested: true,
    a11y: { checkboxLabel: (node) => `할 일: ${node.firstChild?.textContent.trim() || '빈 항목'}` },
  }),
];

/** 커서를 감싼 가장 안쪽 안내 상자 — 없으면 `null` */
export function calloutAt(e: Editor): { pos: number; node: PMNode; depth: number } | null {
  const { $from } = e.state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'callout') return { pos: $from.before(d), node: $from.node(d), depth: d };
  return null;
}
