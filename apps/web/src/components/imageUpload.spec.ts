// @vitest-environment happy-dom
import { Editor, type JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateDocument, type DocNode } from '@workfluence/shared';
import { editorExtensions } from './extensions';
import { ONLY_IMAGES, canUploadImages, htmlWins, insertBlockAtCursor, insertImages, named, uploadState, type UploadImage } from './imageUpload';

/** 그림 올리기 (P22_설계서_RichBody D.3, FR-2511). 올리는 함수는 대역이다 — 서버의 검사는 `attachments.integration.spec.ts`가 본다 */
const src = (n: number) => `/api/attachments/${n}1111111-1111-4111-8111-111111111111`;
const png = (name = '화면.png') => new File(['x'], name, { type: 'image/png' });
const p = (text?: string): JSONContent => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
let editors: Editor[] = [];
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});
function open(content: JSONContent[], upload?: UploadImage) {
  const e = new Editor({ element: document.createElement('div'), extensions: editorExtensions(upload ? { upload } : {}), content: { type: 'doc', content } });
  editors.push(e);
  return e;
}
const json = (e: Editor) => e.getJSON() as DocNode;
const shape = (e: Editor) => (json(e).content ?? []).map((n) => (n.type === 'image' ? [n.attrs!.src, n.attrs!.alt] : (n.content?.[0]?.text ?? n.type)));
const at = (e: Editor, pos: number) => e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos)));
/** 여러 번 부르면 차례로 다른 주소를 준다 */
const uploader = () => {
  let n = 0;
  return vi.fn(async () => src(++n));
};

describe('넣을 자리', () => {
  it('글 줄 가운데면 그 줄 아래에, 여러 장은 고른 차례대로', async () => {
    const up = uploader();
    const e = open([p('첫 줄'), p('둘째 줄')], up);
    at(e, 2);
    await insertImages(e, [png('가.png'), png('나.png')], up);
    expect(shape(e)).toEqual(['첫 줄', [src(1), '가'], [src(2), '나'], '둘째 줄']);
    expect(uploadState(e.state)).toEqual({ jobs: [], error: null });
    expect(validateDocument(json(e))).toEqual({ ok: true });
  });

  it('빈 문단이면 그 문단 대신 들어간다', async () => {
    const up = uploader();
    const e = open([p('앞'), p(), p('뒤')], up);
    at(e, 4);
    await insertImages(e, [png()], up);
    expect(shape(e)).toEqual(['앞', [src(1), '화면'], '뒤']);
  });

  it('**목록 항목의 첫 줄은 갈아 끼우지 않는다** — 항목은 문단으로 시작해야 한다', async () => {
    const up = uploader();
    const e = open([{ type: 'bulletList', content: [{ type: 'listItem', content: [p()] }] }], up);
    at(e, 3);
    await insertImages(e, [png()], up);
    expect(json(e).content![0].content![0].content!.map((n) => n.type)).toEqual(['paragraph', 'image']);
    expect(validateDocument(json(e))).toEqual({ ok: true });
  });

  it('**올리는 동안 앞의 글이 늘어도** 그 줄 아래에 들어간다', async () => {
    let done!: (s: string) => void;
    const up = () => new Promise<string>((r) => (done = r));
    const e = open([p('앞'), p('여기'), p('뒤')], up);
    at(e, 5);
    const job = insertImages(e, [png()], up);
    expect(uploadState(e.state).jobs).toMatchObject([{ done: 0, total: 1 }]);
    e.commands.insertContentAt(1, '길게 늘어난 ');
    at(e, 1); // 커서는 다른 곳으로 갔다
    done(src(1));
    await job;
    expect(shape(e)).toEqual(['길게 늘어난 앞', '여기', [src(1), '화면'], '뒤']);
  });

  it('남의 변경이 문서를 통째로 갈아 끼워 자리를 잃으면 지금 커서 자리다', async () => {
    let done!: (s: string) => void;
    const up = () => new Promise<string>((r) => (done = r));
    const e = open([p('앞'), p('뒤')], up);
    at(e, 1);
    const job = insertImages(e, [png()], up);
    const { doc } = e.state;
    e.view.dispatch(e.state.tr.replaceWith(0, doc.content.size, doc.content));
    expect(uploadState(e.state).jobs[0].pos).toBeNull();
    at(e, 5);
    done(src(1));
    await job;
    expect(shape(e).slice(0, 3)).toEqual(['앞', '뒤', [src(1), '화면']]);
  });
});

describe('문서의 끝', () => {
  it('**빈 문서에 넣고 이어 쓴 글이 넣은 것을 갈아 치우지 않는다** — 뒤에 빈 줄이 있고 커서가 거기 있다', async () => {
    const up = uploader();
    const e = open([p()], up);
    at(e, 1);
    await insertImages(e, [png('가.png'), png('나.png')], up);
    e.commands.insertContent('이어 쓴 글');
    expect(shape(e)).toEqual([[src(1), '가'], [src(2), '나'], '이어 쓴 글']);

    const t = open([p()]);
    at(t, 1);
    expect(insertBlockAtCursor(t, t.schema.nodes.toc.create())).toBe(true);
    t.commands.insertContent('이어 쓴 글');
    expect(shape(t)).toEqual(['toc', '이어 쓴 글']);
  });
});

describe('실패와 그림이 아닌 것', () => {
  it('**하나가 실패해도 나머지는 들어가고** 까닭이 남는다', async () => {
    const up = vi.fn(async (f: File) => {
      if (f.name === '큰.png') throw new Error('파일이 너무 크다');
      return src(1);
    });
    const e = open([p('글')], up);
    await insertImages(e, [png('큰.png'), png('작은.png')], up);
    expect(shape(e)).toContainEqual([src(1), '작은']);
    expect(uploadState(e.state).error).toBe('그림을 넣지 못했다 — 큰.png: 파일이 너무 크다');
  });

  it('그림이 아닌 파일은 올리지 않고 어디로 올리는지 말한다', async () => {
    const up = uploader();
    const e = open([p('글')], up);
    await insertImages(e, [new File(['x'], 'a.pdf', { type: 'application/pdf' })], up);
    expect(up).not.toHaveBeenCalled();
    expect(uploadState(e.state).error).toBe(ONLY_IMAGES);
  });

  it('올리는 사이 화면을 떠나면(편집기가 없어지면) 조용히 끝난다', async () => {
    let done!: (s: string) => void;
    const up = () => new Promise<string>((r) => (done = r));
    const e = open([p('글')], up);
    const job = insertImages(e, [png()], up);
    e.destroy();
    done(src(1));
    await expect(job).resolves.toBeUndefined();
  });

  it('올리는 함수를 주지 않은 편집기(댓글)는 올릴 수 없다', () => {
    expect(canUploadImages(open([p('글')]))).toBe(false);
    expect(canUploadImages(open([p('글')], uploader()))).toBe(true);
  });
});

describe('클립보드', () => {
  const HERE = 'https://wiki.example.internal';
  it('글이 함께 있거나 이 위키의 그림이면 지금의 붙여 넣기에 맡긴다', () => {
    expect(htmlWins('<p>글</p><img src="file:///a.png">', HERE)).toBe(true);
    expect(htmlWins(`<img src="${HERE}${src(1)}/image">`, HERE)).toBe(true);
  });
  it('바깥 그림 하나를 복사한 것·HTML이 없는 것은 파일로 올린다', () => {
    expect(htmlWins('<style>p{}</style><img src="https://other.example.internal/a.png">', HERE)).toBe(false);
    expect(htmlWins('', HERE)).toBe(false);
  });
  it('이름 없는 캡처는 시각으로 이름을 짓고 설명은 비운다 — 고른 파일은 이름이 설명이 된다', () => {
    const now = new Date(2027, 0, 5, 9, 3, 7);
    const shot = named(png('image.png'), now);
    expect([shot.file.name, shot.file.type, shot.alt]).toEqual(['그림-20270105-090307.png', 'image/png', null]);
    expect(named(png('로그인 화면.png'), now)).toMatchObject({ alt: '로그인 화면' });
  });

  it('그림 파일을 붙여 넣으면 올려 넣고, 글이 든 HTML이 있으면 올리지 않는다', async () => {
    const up = uploader();
    const e = open([p('글')], up);
    const paste = (html: string) => {
      const event = { clipboardData: { files: [png('image.png')], getData: (t: string) => (t === 'text/html' ? html : '') } } as unknown as ClipboardEvent;
      return e.view.someProp('handlePaste', (f) => f(e.view, event, e.state.doc.slice(0, 0))) ?? false;
    };
    expect(paste('<table><tr><td>엑셀</td></tr></table>')).toBe(false);
    expect(up).not.toHaveBeenCalled();
    expect(paste('')).toBe(true);
    await vi.waitFor(() => expect(shape(e)).toContainEqual([src(1), null]));
  });

  it('끌어 놓은 파일은 브라우저가 열지 못하게 막는다 — 그림이 아니어도', async () => {
    const e = open([p('글')], uploader());
    const event = { clientX: 0, clientY: 0, preventDefault: vi.fn(), dataTransfer: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })], getData: () => '' } };
    e.view.posAtCoords = () => null;
    const taken = e.view.someProp('handleDrop', (f) => f(e.view, event as unknown as DragEvent, e.state.doc.slice(0, 0), false));
    expect(taken).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(uploadState(e.state).error).toBe(ONLY_IMAGES);
  });
});
