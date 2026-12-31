import { SaxesParser } from 'saxes';

/** 내보내기 파일이 우리가 아는 모양이 아니다. **문장에 파일의 내용을 싣지 않는다** — 자리(줄:칸)만 말한다 (CLAUDE.md 7절) */
export class ExportFormatError extends Error {
  constructor(
    readonly code: 'truncated' | 'malformed' | 'root' | 'doctype' | 'text-limit' | 'zip',
    message: string,
  ) {
    super(message);
    this.name = 'ExportFormatError';
  }
}

export type EntityRef = { class: string; id: string };
export type EntityObject = {
  class: string;
  id: string;
  /** 글로 적힌 칸. `keepText`가 거절한 칸은 여기 없고 `fields`에만 있다 */
  props: Map<string, string>;
  /** 다른 객체를 가리키는 칸 */
  refs: Map<string, EntityRef>;
  /** 다른 객체들을 가리키는 칸 */
  lists: Map<string, EntityRef[]>;
  /** 나온 칸의 이름 — 적힌 차례 */
  fields: Set<string>;
};

export type EntitiesReaderOptions = {
  onObject: (o: EntityObject) => void;
  /** 이 글을 남길까 — 본문은 수백 MB라 세는 동안 쌓지 않는다 */
  keepText: (cls: string, field: string) => boolean;
  /** 태그 없이 이어지는 글의 상한(글자) */
  maxTextChars?: number;
};

/** 태그 하나 없이 이만큼 이어지면 정상 문서가 아니다 — 문자열 하나로 메모리를 채우는 것을 막는다 */
export const MAX_TEXT_CHARS = 64 * 1024 * 1024;

/** 이어 읽어도 되는 오류 — 글자 하나의 문제다. 나머지는 구조가 깨진 것이라 멈춘다 */
const SOFT = /(disallowed character\.|undefined entity\.|malformed character entity\.|disallowed character in entity name\.)$/;

/** `<줄>:<칸>` — 문장의 나머지에는 요소 이름(내용)이 들어 있다 */
const at = (message: string): string => /^\d+:\d+/.exec(message)?.[0] ?? '?';

/**
 * `entities.xml`을 흘려 읽어 객체마다 부른다 (P26_설계서_Import B.1). 전체를 메모리에 올리지 않는다.
 *
 * 모양: `hibernate-generic > object > (id | property | collection)`. `property`는 글이거나 `<id>`로 다른 객체를 가리키고, `collection`은 `element > id`의 줄이다.
 * 이름표(`ac:`)는 여기에 나오지 않는다 — 본문은 CDATA 안의 글이다
 */
export class EntitiesReader {
  softErrors = 0;
  private readonly parser = new SaxesParser({ xmlns: false, position: true });
  private readonly path: string[] = [];
  private object: EntityObject | null = null;
  private field = '';
  private fieldClass = '';
  private elementClass = '';
  /** 지금 모으는 글. null이면 버린다 */
  private text: string | null = null;
  private sinceEvent = 0;
  private closing = false;
  private readonly maxText: number;

  constructor(private readonly opts: EntitiesReaderOptions) {
    this.maxText = opts.maxTextChars ?? MAX_TEXT_CHARS;
    const p = this.parser;
    p.on('error', (e) => {
      if (SOFT.test(e.message)) {
        this.softErrors++;
        return;
      }
      if (this.closing) throw new ExportFormatError('truncated', 'entities.xml이 끝까지 있지 않다 — 내보내기나 복사가 도중에 끊겼다. 다시 내보낸다');
      throw new ExportFormatError('malformed', `entities.xml을 읽을 수 없다 — ${at(e.message)} 자리에서 XML이 깨졌다`);
    });
    p.on('doctype', (d) => {
      this.sinceEvent = 0;
      // 안쪽 선언은 개체 폭탄과 바깥 파일을 부르는 자리다 (E.3). saxes는 어느 쪽도 하지 않지만 읽을 까닭이 없다
      if (d.includes('[')) throw new ExportFormatError('doctype', 'entities.xml에 개체 선언이 있다 — Confluence가 만든 파일이 아니다. 읽지 않는다');
    });
    p.on('opentag', (t) => this.open(t.name, t.attributes));
    p.on('closetag', (t) => this.close(t.name));
    const add = (s: string): void => {
      this.sinceEvent = 0;
      if (this.text !== null) this.text += s;
    };
    p.on('text', add);
    p.on('cdata', add);
  }

  write(chunk: string): void {
    this.sinceEvent += chunk.length;
    this.parser.write(chunk);
    if (this.sinceEvent > this.maxText + chunk.length) throw new ExportFormatError('text-limit', `한 덩어리의 글이 ${this.maxText}자를 넘는다 — 정상 내보내기로 보지 않는다`);
  }

  end(): void {
    this.closing = true;
    this.parser.close();
  }

  private open(name: string, attrs: Record<string, string>): void {
    this.sinceEvent = 0;
    this.path.push(name);
    const depth = this.path.length;
    if (depth === 1) {
      if (name !== 'hibernate-generic') throw new ExportFormatError('root', 'entities.xml의 모양이 다르다 — Confluence의 XML 내보내기가 맞는지 본다(HTML·PDF 내보내기가 아니다)');
      return;
    }
    if (depth === 2) {
      this.object = name === 'object' ? { class: attrs.class ?? '', id: '', props: new Map(), refs: new Map(), lists: new Map(), fields: new Set() } : null;
      return;
    }
    const o = this.object;
    if (!o) return;
    if (depth === 3) {
      this.field = attrs.name ?? '';
      this.fieldClass = attrs.class ?? '';
      if (name === 'id') this.text = '';
      if (name === 'property') {
        o.fields.add(this.field);
        this.text = this.opts.keepText(o.class, this.field) ? '' : null;
      }
      if (name === 'collection') {
        o.fields.add(this.field);
        o.lists.set(this.field, []);
      }
      return;
    }
    const kind = this.path[2];
    if (depth === 4 && kind === 'collection') this.elementClass = attrs.class ?? '';
    // 가리킴의 id는 글을 남기지 않는 칸에서도 읽는다 — 관계는 언제나 필요하다
    if (name === 'id' && ((depth === 4 && kind === 'property') || (depth === 5 && kind === 'collection'))) this.text = '';
  }

  private close(name: string): void {
    this.sinceEvent = 0;
    const depth = this.path.length;
    const kind = this.path[2];
    this.path.pop();
    const o = this.object;
    if (!o) return;
    if (depth === 2) {
      this.object = null;
      this.opts.onObject(o);
      return;
    }
    const text = this.text;
    if (depth === 3) {
      this.text = null;
      if (text === null) return;
      if (name === 'id') o.id = text.trim();
      else if (name === 'property' && !o.refs.has(this.field)) o.props.set(this.field, text);
      return;
    }
    if (name !== 'id' || text === null) return;
    if (depth === 4 && kind === 'property') {
      o.refs.set(this.field, { class: this.fieldClass, id: text.trim() });
      this.text = null;
    } else if (depth === 5 && kind === 'collection') {
      o.lists.get(this.field)?.push({ class: this.elementClass, id: text.trim() });
      this.text = null;
    }
  }
}
