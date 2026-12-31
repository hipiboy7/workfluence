import {
  IMAGE_LIMITS, MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_NODES, TABLE_LIMITS, cutName, emptyDocument, imageSrcOf, stampSchemaVersion, validateDocument, type CalloutKind, type DocMark, type DocNode,
} from '@workfluence/shared';
import { childOf, findDeep, isElement, parseBody, textOf, type TreeFailure, type XmlElement, type XmlNode } from './body-tree';
import { Flow, paragraph, textNode, withMark } from './flow';
import { MAX_SAVED_BYTES } from './storage-format';
import { squareRows } from './table-grid';

/** `hidden` — 이 글을 보는 사람 가운데 그 대상을 볼 수 없는 사람이 있을 수 있다. 부르는 쪽이 모르면 참으로 준다 */
export type PageTarget = { kind: 'page'; id: string; title: string; hidden: boolean };
export type FileTarget = { kind: 'file'; id: string; name: string; image: boolean; hidden: boolean };
export type PageRef = { title: string; space: string | null; blogDay: string | null } | { contentId: string };
/** 이은 사람은 아이디로, 잇지 못한 사람은 이름으로 */
export type UserTarget = { username: string } | { name: string };

/** 본문이 가리키는 것을 새 위키의 것으로 — 변환은 DB도 파일도 모른다 (2절 DIP) */
export type BodyLookup = {
  page(ref: PageRef): PageTarget | null;
  /** `page`가 `null`이면 이 글이 달린 페이지의 첨부다 */
  file(name: string, page: PageRef | null): FileTarget | null;
  user(ref: { key: string | null; name: string | null }): UserTarget | null;
  /** 옛 위키의 주소면 그 페이지나 첨부. `/`로 시작하는 주소도 온다 */
  address(href: string): PageTarget | FileTarget | null;
};

export type Dropped = 'color' | 'background' | 'align' | 'font' | 'colWidth' | 'imageSize' | 'columns';
/** 옮기지 못한 것 — 보고서의 재료다. **대상의 제목과 파일 이름이 들어 있다**(A.2-6) */
export type BodyNotes = {
  macros: Map<string, number>;
  elements: Map<string, number>;
  dropped: Map<Dropped, number>;
  lostLinks: string[];
  lostFiles: string[];
  outsideImages: number;
  unlinkedUsers: number;
  removedChars: number;
};
export type BodyFailure = TreeFailure | 'old-format' | 'invalid';
export type Conversion = { ok: true; doc: DocNode; notes: BodyNotes } | { ok: false; reason: BodyFailure; doc: DocNode; notes: BodyNotes };

const WHY: Record<BodyFailure, string> = {
  broken: '본문의 XML이 깨져 있다',
  'old-format': '옛 위키 문법으로 적혀 있다',
  depth: `너무 깊게 겹쳐 있다(${MAX_DOCUMENT_DEPTH}단계까지)`,
  nodes: `본문의 요소가 너무 많다(${MAX_DOCUMENT_NODES}개까지)`,
  bytes: `본문이 너무 크다(${MAX_SAVED_BYTES / 1024 ** 2}MB까지)`,
  invalid: '바꾼 결과가 문서 규칙에 맞지 않는다',
};
/** 저장 요청에는 본문 말고 제목·기준 버전도 실린다 */
const ENVELOPE_BYTES = 8 * 1024;

/** 바꾸지 못한 글이 차지할 자리 — 빼면 하위가 물려받던 제한을 잃는다 (P26_설계서_Import A.2-2) */
export function failedBody(reason: BodyFailure): DocNode {
  return stampSchemaVersion({ type: 'doc', content: [callout('warning', [paragraph([textNode(`이 페이지의 본문을 옮기지 못했다 — ${WHY[reason]}`)])])] });
}

/**
 * Confluence의 저장 형식(XHTML) 본문 하나 → 우리 문서 (A등급, P26_설계서_Import B.2·B.3, FR-2910).
 *
 * 1. **허용 목록에 있는 노드를 새로 만든다.** 원본의 요소·속성을 옮겨 담지 않고, 마지막에 정본 검증(`validateDocument`)을 지난다.
 * 2. **모르는 것은 껍데기를 벗기고 글을 남긴다.** 본문이 없는 모르는 매크로는 이름만 적는다 — 인자에는 접속 문자열·내부 주소가 있을 수 있다.
 * 3. **대상의 제목을 스스로 적을 때는 볼 수 없는 사람이 있는지 본다**(`hidden`). 쓴 사람이 링크에 적은 글은 그대로 둔다 — 원래도 이 글을 보는 사람이 보던 글이다.
 */
export function convertBody(body: string, lookup: BodyLookup): Conversion {
  const c = new Converter(lookup);
  const fail = (reason: BodyFailure): Conversion => ({ ok: false, reason, doc: failedBody(reason), notes: c.notes });
  const tree = parseBody(body);
  if (!tree.ok) return fail(tree.reason);
  c.notes.removedChars = tree.removedChars;
  const content = c.blocks(tree.root.children, []);
  const doc = content.length ? stampSchemaVersion({ type: 'doc', content }) : emptyDocument();
  const size = measure(doc);
  if (size.depth > MAX_DOCUMENT_DEPTH) return fail('depth');
  if (size.nodes > MAX_DOCUMENT_NODES) return fail('nodes');
  if (Buffer.byteLength(JSON.stringify(doc)) > MAX_SAVED_BYTES - ENVELOPE_BYTES) return fail('bytes');
  return validateDocument(doc).ok ? { ok: true, doc, notes: c.notes } : fail('invalid');
}

function measure(node: DocNode): { nodes: number; depth: number } {
  let nodes = 1;
  let depth = 0;
  for (const c of node.content ?? []) {
    const m = measure(c);
    nodes += m.nodes;
    depth = Math.max(depth, m.depth + 1);
  }
  return { nodes, depth };
}

type Marks = readonly DocMark[];
type Handler = (el: XmlElement, marks: Marks, flow: Flow) => void;

const callout = (kind: CalloutKind, content: DocNode[]): DocNode => ({ type: 'callout', attrs: { kind }, content });
const bold = (text: string): DocNode => paragraph([textNode(text, [{ type: 'bold' }])]);
const linkMark = (href: string): DocMark => ({ type: 'link', attrs: { href } });
const hrefOf = (t: PageTarget | FileTarget): string => (t.kind === 'page' ? `/pages/${t.id}` : `/api/attachments/${t.id}`);
const nameOf = (t: PageTarget | FileTarget): string => (t.kind === 'page' ? (t.hidden ? '제한된 페이지' : t.title) : t.hidden ? '제한된 페이지의 파일' : t.name);
const bump = <K>(m: Map<K, number>, k: K): void => void m.set(k, (m.get(k) ?? 0) + 1);

const WEB = /^https?:\/\//i;
/** 링크로 둘 수 없지만 사람이 쓸 수 있는 주소 — 글로 남긴다. 나머지(`javascript:`·`data:`…)는 남기지 않는다 */
const READABLE = /^(mailto:|tel:|file:|ftps?:|smb:|\\\\)/i;
const CODE_LANGUAGE = /^[a-z0-9_+.#-]{1,40}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/i;
const RESOURCES = ['ri:page', 'ri:blog-post', 'ri:content-entity', 'ri:attachment', 'ri:user', 'ri:space', 'ri:url', 'ri:shortcut'];

/** 그림말의 이름 — 제품이 정한 것들이다 */
const EMOTICONS = new Map(
  Object.entries({
    smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😀', wink: '😉', 'thumbs-up': '👍', 'thumbs-down': '👎', information: 'ℹ', tick: '✔', cross: '✖', warning: '⚠', plus: '➕', minus: '➖', question: '❓',
    'light-on': '💡', 'light-off': '🔅', 'yellow-star': '⭐', 'red-star': '★', 'green-star': '★', 'blue-star': '★', heart: '❤', 'broken-heart': '💔',
  }),
);

/** 저쪽의 `note`가 노란 주의, `warning`이 빨간 경고다 — 우리 이름과 엇갈린다 (B.3) */
const BOXES: readonly (readonly [string, CalloutKind])[] = [['info', 'info'], ['tip', 'tip'], ['note', 'warning'], ['warning', 'danger'], ['panel', 'info']];

const blank = (n: XmlNode): boolean => !isElement(n) && n.trim() === '';

/** 자르다가 글자 하나를 쪼개지 않는다 */
const cut = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, max).replace(/[\ud800-\udbff]$/, ''));

class Converter {
  readonly notes: BodyNotes = { macros: new Map(), elements: new Map(), dropped: new Map(), lostLinks: [], lostFiles: [], outsideImages: 0, unlinkedUsers: 0, removedChars: 0 };
  /** 지금까지 보이는 글자를 내보낸 횟수 — 링크 안에 글이 있었는지를 이것의 앞뒤로 안다 */
  private said = 0;
  private inAnchor = false;
  private readonly elements: ReadonlyMap<string, Handler>;
  private readonly macros: ReadonlyMap<string, Handler>;

  constructor(private readonly lookup: BodyLookup) {
    this.elements = this.elementHandlers();
    this.macros = this.macroHandlers();
  }

  /** 자식들을 블록만의 줄로 */
  blocks(nodes: readonly XmlNode[], marks: Marks): DocNode[] {
    const flow = new Flow();
    this.walk(nodes, marks, flow);
    flow.flush();
    return flow.out;
  }

  private walk(nodes: readonly XmlNode[], marks: Marks, flow: Flow): void {
    for (const n of nodes) {
      if (!isElement(n)) {
        this.say(n, marks, flow);
        continue;
      }
      this.noteStyle(n);
      const handler = this.elements.get(n.name);
      if (handler) handler(n, marks, flow);
      else {
        bump(this.notes.elements, cutName(n.name));
        this.walk(n.children, marks, flow);
      }
    }
  }

  private say(text: string, marks: Marks, flow: Flow): void {
    if (flow.text(text, marks)) this.said++;
  }

  /** `walk`가 글자를 하나도 내지 않았으면 참 */
  private silent(walk: () => void): boolean {
    const before = this.said;
    walk();
    return this.said === before;
  }

  private noteStyle(el: XmlElement): void {
    const style = el.attrs.style ?? '';
    if (/(^|[;\s])color\s*:/i.test(style)) bump(this.notes.dropped, 'color');
    if (/background(-color)?\s*:/i.test(style) || el.attrs['data-highlight-colour']) bump(this.notes.dropped, 'background');
    if (/text-align\s*:/i.test(style) && el.name !== 'td' && el.name !== 'th') bump(this.notes.dropped, 'align');
    if (/font-(size|family)\s*:/i.test(style)) bump(this.notes.dropped, 'font');
  }

  // ---- 요소 (B.2) ----

  private elementHandlers(): Map<string, Handler> {
    const h = new Map<string, Handler>();
    const on = (names: string, handler: Handler): void => names.split(' ').forEach((n) => h.set(n, handler));
    const mark = (type: string): Handler => (el, marks, flow) => this.walk(el.children, withMark(marks, { type }), flow);
    const unwrap: Handler = (el, marks, flow) => this.walk(el.children, marks, flow);
    const section: Handler = (el, marks, flow) => {
      flow.flush();
      this.walk(el.children, marks, flow);
      flow.flush();
    };

    on('strong b', mark('bold'));
    on('em i', mark('italic'));
    on('u ins', mark('underline'));
    on('s del strike', mark('strike'));
    on('code tt', mark('code'));
    on('span', (el, marks, flow) => {
      const line = /text-decoration(?:-line)?\s*:([^;]*)/i.exec(el.attrs.style ?? '')?.[1] ?? '';
      let m = marks;
      if (line.includes('line-through')) m = withMark(m, { type: 'strike' });
      if (line.includes('underline')) m = withMark(m, { type: 'underline' });
      this.walk(el.children, m, flow);
    });
    on('sub sup small big font', (el, marks, flow) => {
      bump(this.notes.dropped, 'font');
      this.walk(el.children, marks, flow);
    });
    on('ac:inline-comment-marker ac:link-body', unwrap);
    on('div section article dl dt dd address center figure figcaption ac:layout ac:layout-cell ac:rich-text-body', section);
    on('ac:layout-section', (el, marks, flow) => {
      if (el.children.filter((c) => isElement(c) && c.name === 'ac:layout-cell').length > 1) bump(this.notes.dropped, 'columns');
      section(el, marks, flow);
    });
    // `ri:*`는 가리키는 쪽(링크·그림)이 읽는다. `ac:placeholder`는 틀의 안내 글, `ac:adf-mark`는 그림의 테두리다
    on(`style script ac:placeholder ac:parameter ac:default-parameter ac:task-id ac:task-uuid ac:adf-mark ${RESOURCES.join(' ')}`, () => {});

    on('p', (el, marks, flow) => {
      flow.flush();
      const before = flow.out.length;
      this.walk(el.children, marks, flow);
      flow.flush();
      // 사람이 띄운 빈 줄은 남긴다. 편집기가 커서를 둘 자리로 만든 것은 뺀다
      if (flow.out.length === before && el.attrs.class !== 'auto-cursor-target') flow.append([paragraph()]);
    });
    for (let level = 1; level <= 6; level++) {
      on(`h${level}`, (el, marks, flow) => {
        const inner = new Flow((content) => ({ type: 'heading', attrs: { level }, content }));
        this.walk(el.children, marks, inner);
        inner.flush();
        flow.append(inner.out.filter((n) => n.type !== 'paragraph' || n.content));
      });
    }
    on('br', (_el, _marks, flow) => flow.break());
    on('hr', (_el, _marks, flow) => flow.append([{ type: 'horizontalRule' }]));
    on('blockquote', (el, marks, flow) => {
      const content = this.blocks(el.children, marks);
      flow.append(content.length ? [{ type: 'blockquote', content }] : []);
    });
    on('pre ac:plain-text-body', (el, _marks, flow) => flow.append(codeBlock(textOf(el), null)));
    on('ul', (el, marks, flow) => this.list('bulletList', el, marks, flow));
    on('ol', (el, marks, flow) => this.list('orderedList', el, marks, flow));
    on('li', (el, marks, flow) => this.list('bulletList', { ...el, children: [el] }, marks, flow));
    on('ac:task-list', (el, marks, flow) => {
      const items = el.children.filter((c): c is XmlElement => isElement(c) && c.name === 'ac:task').map((task) => {
        const status = childOf(task, 'ac:task-status');
        const content = this.blocks(childOf(task, 'ac:task-body')?.children ?? [], marks);
        return { type: 'taskItem', attrs: { checked: !!status && textOf(status).trim() === 'complete' }, content: startWithParagraph(content) };
      });
      flow.append(items.length ? [{ type: 'taskList', content: items }] : []);
    });
    on('table', (el, marks, flow) => this.table(el, marks, flow));
    on('a', (el, marks, flow) => this.anchor(el, marks, flow));
    on('ac:link', (el, marks, flow) => this.link(el, marks, flow));
    on('ac:image img', (el, marks, flow) => this.image(el, marks, flow));
    on('ac:emoticon', (el, marks, flow) => {
      const { 'ac:emoji-fallback': glyph = '', 'ac:name': name = '' } = el.attrs;
      this.say(glyph && !/^:.*:$/.test(glyph) ? glyph : (EMOTICONS.get(name) ?? (glyph || (name && `(${name})`))), marks, flow);
    });
    on('time', (el, marks, flow) => this.say(el.attrs.datetime ?? textOf(el), marks, flow));
    on('ac:structured-macro ac:macro', (el, marks, flow) => {
      const macro = this.macros.get(el.attrs['ac:name'] ?? '');
      if (macro) macro(el, marks, flow);
      else this.unknownMacro(el, marks, flow);
    });
    return h;
  }

  private list(type: 'bulletList' | 'orderedList', el: XmlElement, marks: Marks, flow: Flow): void {
    const items: DocNode[][] = [];
    for (const c of el.children) {
      if (blank(c)) continue;
      if (isElement(c) && c.name === 'li') {
        items.push(this.blocks(c.children, marks));
        continue;
      }
      // `ul` 바로 아래에 놓인 목록이나 글 — 화면에서는 앞 항목에 이어져 보인다
      const loose = this.blocks([c], marks);
      const last = items.at(-1);
      if (last) for (const n of loose) last.push(n);
      else if (loose.length) items.push(loose);
    }
    if (items.length === 0) return;
    const start = type === 'orderedList' && /^\d{1,9}$/.test(el.attrs.start ?? '') ? Number(el.attrs.start) : 1;
    flow.append([{ type, ...(start === 1 ? {} : { attrs: { start } }), content: items.map((content) => ({ type: 'listItem', content: startWithParagraph(content) })) }]);
  }

  private table(el: XmlElement, marks: Marks, flow: Flow): void {
    const rows: DocNode[] = [];
    const before: DocNode[] = [];
    const after: DocNode[] = [];
    const put = (to: DocNode[], nodes: DocNode[]): void => nodes.forEach((n) => to.push(n));
    const visit = (nodes: readonly XmlNode[]): void => {
      for (const c of nodes) {
        if (!isElement(c)) put(after, this.blocks([c], marks));
        else if (['thead', 'tbody', 'tfoot'].includes(c.name)) visit(c.children);
        else if (c.name === 'caption') put(before, this.blocks(c.children, marks));
        else if (c.name === 'colgroup' || c.name === 'col') {
          if (findDeep({ ...el, children: [c] }, (x) => /width\s*:/i.test(x.attrs.style ?? ''))) bump(this.notes.dropped, 'colWidth');
        } else if (c.name === 'tr') {
          const cells: DocNode[] = [];
          for (const cell of c.children) {
            if (isElement(cell) && (cell.name === 'td' || cell.name === 'th')) cells.push(this.cell(cell, marks));
            else put(after, this.blocks([cell], marks));
          }
          rows.push({ type: 'tableRow', content: cells });
        } else put(after, this.blocks([c], marks));
      }
    };
    visit(el.children);
    flow.append(before);
    if (rows.some((r) => r.content!.length)) {
      squareRows(rows);
      flow.append([{ type: 'table', content: rows }]);
    }
    flow.append(after);
  }

  private cell(el: XmlElement, marks: Marks): DocNode {
    this.noteStyle(el);
    const content = this.blocks(el.children, marks);
    const attrs: Record<string, unknown> = {};
    for (const key of ['colspan', 'rowspan'] as const) {
      const v = Math.min(parseInt(el.attrs[key] ?? '1', 10), TABLE_LIMITS.maxSpan);
      if (v > 1) attrs[key] = v;
    }
    // 왼쪽은 기본값이라 적지 않는다
    const align = /text-align\s*:\s*(center|right)\b/i.exec(el.attrs.style ?? '')?.[1];
    if (align) attrs.align = align.toLowerCase();
    return { type: el.name === 'th' ? 'tableHeader' : 'tableCell', ...(Object.keys(attrs).length ? { attrs } : {}), content: content.length ? content : [paragraph()] };
  }

  // ---- 링크 (B.2) ----

  /** 링크 안의 링크는 HTML에 없다 — 바깥 것만 본다(겹친 만큼 안의 글을 다시 훑지 않는다) */
  private anchor(el: XmlElement, marks: Marks, flow: Flow): void {
    if (this.inAnchor) return this.walk(el.children, marks, flow);
    this.inAnchor = true;
    this.outerAnchor(el, marks, flow);
    this.inAnchor = false;
  }

  private outerAnchor(el: XmlElement, marks: Marks, flow: Flow): void {
    const href = cleanHref(el.attrs.href ?? '');
    const body = (m: Marks) => (): void => this.walk(el.children, m, flow);
    const target = href && this.lookup.address(href);
    if (target || WEB.test(href) || href.startsWith('#')) {
      const m = withMark(marks, linkMark(target ? hrefOf(target) : href));
      // 그림에는 링크를 걸 수 없다 — 그림만 든 링크는 주소를 뒤에 글로 둔다
      if (this.silent(body(m)) && findDeep(el, (x) => x.name === 'ac:image' || x.name === 'img')) this.say(target ? nameOf(target) : href, m, flow);
      return;
    }
    const silent = this.silent(body(marks));
    if (href === '') return;
    const address = href.replace(/^mailto:([^?]*).*$/i, '$1');
    if (!READABLE.test(href)) this.notes.lostLinks.push(href);
    else if (silent) this.say(address, marks, flow);
    else if (!textOf(el).includes(address)) this.say(` (${address})`, marks, flow);
  }

  private link(el: XmlElement, marks: Marks, flow: Flow): void {
    const to = childOf(el, ...RESOURCES);
    const body = childOf(el, 'ac:link-body', 'ac:plain-text-link-body');
    const words = (m: Marks): boolean => this.silent(() => this.walk(body?.children ?? [], m, flow));
    const linked = (target: PageTarget | FileTarget): void => {
      const m = withMark(marks, linkMark(hrefOf(target)));
      if (words(m)) this.say(nameOf(target), m, flow);
    };
    /** 링크를 걸 수 없으면 글만 */
    const unlinked = (fallback: string): void => {
      if (words(marks)) this.say(fallback, marks, flow);
    };
    if (!to) return unlinked(el.attrs['ac:anchor'] ?? ''); // 이 페이지 안의 자리
    switch (to.name) {
      case 'ri:user':
        return this.user(to, marks, flow);
      case 'ri:attachment': {
        const file = this.file(to);
        if (file) return linked(file);
        const name = to.attrs['ri:filename'] ?? '';
        if (words(marks)) this.say(lostFile(name), marks, flow);
        else this.say(` (${lostFile(name)})`, marks, flow);
        return;
      }
      case 'ri:url':
        return this.anchor({ name: 'a', attrs: { href: to.attrs['ri:value'] ?? '' }, children: body?.children ?? [] }, marks, flow);
      case 'ri:space':
        return unlinked(to.attrs['ri:space-key'] ?? '');
      case 'ri:shortcut':
        return unlinked(to.attrs['ri:parameter'] ?? '');
      default: {
        const page = this.page(pageRef(to));
        return page ? linked(page) : unlinked(to.attrs['ri:content-title'] ?? '');
      }
    }
  }

  private page(ref: PageRef): PageTarget | null {
    const page = this.lookup.page(ref);
    if (!page) this.notes.lostLinks.push('contentId' in ref ? `#${ref.contentId}` : `${ref.space ? `${ref.space}:` : ''}${ref.title}`);
    return page;
  }

  private file(el: XmlElement): FileTarget | null {
    const owner = childOf(el, 'ri:page', 'ri:blog-post', 'ri:content-entity');
    return this.fileNamed(el.attrs['ri:filename'] ?? '', owner ? pageRef(owner) : null);
  }

  private fileNamed(name: string, page: PageRef | null): FileTarget | null {
    const file = this.lookup.file(name, page);
    if (!file) this.notes.lostFiles.push(name);
    return file;
  }

  private user(el: XmlElement, marks: Marks, flow: Flow): void {
    const user = this.lookup.user({ key: el.attrs['ri:userkey'] ?? el.attrs['ri:account-id'] ?? null, name: el.attrs['ri:username'] ?? null });
    this.said++;
    if (user && 'username' in user) return flow.mention(user.username, marks);
    this.notes.unlinkedUsers++;
    flow.personName(user?.name ?? '알 수 없는 사용자', marks);
  }

  // ---- 그림 (B.2) ----

  private image(el: XmlElement, marks: Marks, flow: Flow): void {
    const { attrs } = el;
    const emoticon = /\bemoticon-([\w-]+)/.exec(attrs['ac:class'] ?? attrs.class ?? '')?.[1];
    if (emoticon) return this.say(EMOTICONS.get(emoticon) ?? `(${emoticon})`, marks, flow);
    if (attrs['ac:width'] || attrs['ac:height'] || attrs.width || attrs.height) bump(this.notes.dropped, 'imageSize');

    const attachment = childOf(el, 'ri:attachment');
    const url = cleanHref(childOf(el, 'ri:url')?.attrs['ri:value'] ?? attrs.src ?? '');
    const target = attachment ? this.file(attachment) : url ? this.lookup.address(url) : null;
    if (target?.kind === 'file' && target.image) flow.append([imageNode(target, attrs['ac:alt'] ?? attrs.alt ?? attrs['ac:title'] ?? '')]);
    else if (target) this.say(nameOf(target), withMark(marks, linkMark(hrefOf(target))), flow);
    else if (attachment) this.say(lostFile(attachment.attrs['ri:filename'] ?? ''), marks, flow);
    else {
      this.notes.outsideImages++;
      if (WEB.test(url)) this.say(`[그림: ${url}]`, withMark(marks, linkMark(url)), flow);
      else this.say('[그림]', marks, flow);
    }
    const caption = childOf(el, 'ac:caption');
    if (caption) flow.append(this.blocks(caption.children, marks));
  }

  // ---- 매크로 (B.3) ----

  private macroHandlers(): Map<string, Handler> {
    const h = new Map<string, Handler>();
    const on = (names: string, handler: Handler): void => names.split(' ').forEach((n) => h.set(n, handler));
    const inside = (el: XmlElement, marks: Marks): DocNode[] => this.blocks(childOf(el, 'ac:rich-text-body')?.children ?? [], marks);
    const titled = (el: XmlElement, content: DocNode[]): DocNode[] => {
      const title = paramText(el, 'title');
      return title ? [bold(title), ...content] : content;
    };
    const sentence = (text: string): Handler => (_el, _marks, flow) => flow.append([paragraph([textNode(text)])]);

    for (const [name, kind] of BOXES) {
      on(name, (el, marks, flow) => {
        const content = titled(el, inside(el, marks));
        flow.append(content.length ? [callout(kind, content)] : []);
      });
    }
    on('code noformat', (el, _marks, flow) => {
      const body = childOf(el, 'ac:plain-text-body');
      const code = codeBlock(body ? textOf(body) : '', paramText(el, 'language') || paramText(el, ''));
      flow.append(titled(el, code));
    });
    on('toc', (_el, _marks, flow) => flow.append([{ type: 'toc' }]));
    on('toc-zone', (el, marks, flow) => flow.append([{ type: 'toc' }, ...inside(el, marks)]));
    on('expand', (el, marks, flow) => flow.append(titled(el, inside(el, marks))));
    on('section column excerpt', (el, marks, flow) => flow.append(inside(el, marks)));
    on('status', (el, marks, flow) => {
      const text = paramText(el, 'title') || paramText(el, 'colour');
      if (text) this.say(`[${text}]`, withMark(marks, { type: 'bold' }), flow);
    });
    on('view-file viewpdf viewdoc viewxls viewppt multimedia', (el, marks, flow) => this.viewFile(el, marks, flow));
    on('attachments gallery', sentence('첨부 파일은 이 페이지의 첨부 목록에서 본다.'));
    // 목록을 글로 굳히지 않는다 — 제한된 하위의 제목이 샌다
    on('children pagetree', sentence('하위 페이지는 왼쪽 트리에서 본다.'));
    // 내용을 복사하지 않는다 — 제한된 페이지의 글이 밖으로 나간다
    on('include excerpt-include', (el, _marks, flow) => this.include(el, flow));
    on('jira', (el, marks, flow) => {
      const key = paramText(el, 'key');
      if (ISSUE_KEY.test(key)) this.say(key, marks, flow);
      else this.unknownMacro(el, marks, flow);
    });
    on('drawio drawio-sketch gliffy', (el, marks, flow) => {
      const name = paramText(el, 'diagramName') || paramText(el, 'name');
      const file = name && this.fileNamed(`${name}.png`, null);
      if (file && file.image) flow.append([imageNode(file, '')]);
      else this.unknownMacro(el, marks, flow);
    });
    on('anchor', () => {});
    return h;
  }

  private viewFile(el: XmlElement, marks: Marks, flow: Flow): void {
    const name = param(el, 'name');
    const attachment = name && findDeep(name, (x) => x.name === 'ri:attachment');
    const text = paramText(el, 'name');
    if (!attachment && !text) return this.unknownMacro(el, marks, flow);
    const owner = param(el, 'page');
    const file = attachment && attachment.children.some(isElement) ? this.file(attachment) : this.fileNamed(attachment?.attrs['ri:filename'] ?? text, owner ? this.pageIn(owner) : null);
    if (file) this.say(nameOf(file), withMark(marks, linkMark(hrefOf(file))), flow);
    else this.say(lostFile(attachment?.attrs['ri:filename'] ?? text), marks, flow);
  }

  private include(el: XmlElement, flow: Flow): void {
    const from = param(el, '') ?? param(el, 'page');
    const ref = from && this.pageIn(from);
    if (!ref) return this.unknownMacro(el, [], flow);
    const page = this.page(ref);
    const line = new Flow();
    line.text('내용을 가져오던 페이지: ', []);
    if (page) line.text(nameOf(page), [linkMark(hrefOf(page))]);
    else line.text('title' in ref ? ref.title : '찾지 못함', []);
    line.flush();
    flow.append(line.out);
  }

  /** 인자가 가리키는 페이지 — 요소이거나, 옛 모양의 글(`공간:제목`)이다 */
  private pageIn(el: XmlElement): PageRef | null {
    const ri = findDeep(el, (x) => x.name === 'ri:page' || x.name === 'ri:blog-post' || x.name === 'ri:content-entity');
    if (ri) return pageRef(ri);
    const text = textOf(el).trim();
    if (!text) return null;
    const [, space, title] = /^([A-Za-z0-9~._-]+):(.+)$/s.exec(text) ?? [];
    // 제목에 쌍점이 든 것일 수도 있다
    const whole: PageRef = { title: text, space: null, blogDay: null };
    return space && title && !this.lookup.page(whole) ? { title: title.trim(), space, blogDay: null } : whole;
  }

  /** 안에 본문이 있으면 껍데기만 벗기고, 없으면 이름만 적는다 — **인자는 적지 않는다** */
  private unknownMacro(el: XmlElement, marks: Marks, flow: Flow): void {
    const name = cutName(el.attrs['ac:name'] || '이름 없음');
    bump(this.notes.macros, name);
    const body = childOf(el, 'ac:rich-text-body', 'ac:plain-text-body');
    if (body) this.walk([body], marks, flow);
    else flow.append([callout('warning', [paragraph([textNode(`옮기지 못한 매크로: ${name}`)])])]);
  }
}

const lostFile = (name: string): string => `옮기지 못한 파일: ${name}`;

/** 브라우저처럼 앞뒤 빈칸과 가운데의 줄바꿈·탭을 지운다 */
const cleanHref = (href: string): string => href.trim().replace(/[\t\r\n]/g, '');

const startWithParagraph = (content: DocNode[]): DocNode[] => (content[0]?.type === 'paragraph' ? content : [paragraph(), ...content]);

function codeBlock(raw: string, language: string | null): DocNode[] {
  const code = raw.replace(/\r\n?/g, '\n');
  if (code.trim() === '') return [];
  const lang = (language ?? '').trim().toLowerCase();
  return [{ type: 'codeBlock', ...(CODE_LANGUAGE.test(lang) ? { attrs: { language: lang } } : {}), content: [textNode(code)] }];
}

function imageNode(file: FileTarget, alt: string): DocNode {
  const text = cut(alt.trim(), IMAGE_LIMITS.maxAltChars);
  return { type: 'image', attrs: { src: imageSrcOf(file.id), ...(text ? { alt: text } : {}) } };
}

function pageRef(el: XmlElement): PageRef {
  const { 'ri:content-id': contentId, 'ri:content-title': title = '', 'ri:space-key': space = null, 'ri:posting-day': blogDay = null } = el.attrs;
  return contentId ? { contentId } : { title, space, blogDay };
}

/** 매크로의 인자. 이름이 빈 것은 이름 없이 적히거나 옛 모양(`ac:default-parameter`)으로 온다 */
function param(el: XmlElement, name: string): XmlElement | undefined {
  return el.children.find((c): c is XmlElement => isElement(c) && ((c.name === 'ac:parameter' && (c.attrs['ac:name'] ?? '') === name) || (name === '' && c.name === 'ac:default-parameter')));
}
function paramText(el: XmlElement, name: string): string {
  const p = param(el, name);
  return p ? textOf(p).trim() : '';
}
