// @vitest-environment happy-dom
import { Editor, generateJSON, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { IMAGE_LIMITS, validateDocument, type DocNode } from '@workfluence/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editorExtensions } from './extensions';
import { FORMAT_ACTIONS, selectedImage, setImageAlt } from './formatActions';
import { IMAGE_MISSING, TOC_EMPTY, TOC_SPARE, calloutAt, cleanAlt, wikiImageSrc } from './richNodes';

/** 본문의 새 노드 넷 (P22_설계서_RichBody FR-2512~2540). 편집기를 직접 만들어 그려진 것과 문서를 본다 */
const ID = '11111111-1111-4111-8111-111111111111';
const SRC = `/api/attachments/${ID}`;
let editors: Editor[] = [];
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
  document.body.replaceChildren();
});
function open(content: JSONContent[], editable = true) {
  const element = document.createElement('div');
  document.body.append(element);
  const e = new Editor({ element, extensions: editorExtensions(), content: { type: 'doc', content }, editable });
  editors.push(e);
  return e;
}
const p = (text?: string): JSONContent => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
const h = (level: number, text: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const image = (alt: string | null = null): JSONContent => ({ type: 'image', attrs: { src: SRC, alt } });
const task = (checked: boolean, text: string): JSONContent => ({ type: 'taskItem', attrs: { checked }, content: [p(text)] });
const json = (e: Editor) => e.getJSON() as DocNode;
const types = (e: Editor) => (e.getJSON().content ?? []).map((n) => n.type);
const valid = (e: Editor) => expect(validateDocument(json(e))).toEqual({ ok: true });
const caret = (e: Editor, text: string) => {
  let at = -1;
  e.state.doc.descendants((n, pos) => {
    if (n.isText && n.text!.includes(text)) at = pos + 1;
  });
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, at)));
};

describe('그림', () => {
  it('화면은 그림만 주는 길을 부르고, 본문은 첨부 주소를 담는다 (D.2)', () => {
    const e = open([image('구성도')]);
    const img = e.view.dom.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`${SRC}/image`);
    expect(img.alt).toBe('구성도');
    expect(json(e).content![0].attrs).toEqual({ src: SRC, alt: '구성도' });
    valid(e);
  });

  it('**볼 수 없으면 깨진 그림 대신 글로 말한다** (FR-2512) — 설명이 있으면 함께', () => {
    const e = open([image('구성도'), image()]);
    e.view.dom.querySelectorAll('img').forEach((i) => i.dispatchEvent(new Event('error')));
    expect([...e.view.dom.querySelectorAll('.wf-image')].map((x) => x.textContent)).toEqual([`${IMAGE_MISSING}: 구성도`, IMAGE_MISSING]);
    expect(e.view.dom.querySelector('img')).toBeNull();
  });

  it('고른 그림의 설명을 바꾸면 고른 채로 남고, 비우면 없어진다 (FR-2513)', () => {
    const e = open([image(), p('글')]);
    e.view.dispatch(e.state.tr.setSelection(NodeSelection.create(e.state.doc, 0)));
    setImageAlt(e, '  화면\n그림 ');
    expect(selectedImage(e)).toEqual({ pos: 0, alt: '화면 그림' });
    expect(e.view.dom.querySelector('img')!.alt).toBe('화면 그림');
    setImageAlt(e, ' ');
    expect(json(e).content![0].attrs!.alt).toBeNull();
    FORMAT_ACTIONS.imageDelete.run(e);
    expect(types(e)).toEqual(['paragraph']);
  });

  it('설명은 상한까지만 — 넘으면 서버가 그 저장을 받지 않는다', () => {
    expect(cleanAlt('가'.repeat(400))).toHaveLength(IMAGE_LIMITS.maxAltChars);
    expect(cleanAlt(`${'a'.repeat(IMAGE_LIMITS.maxAltChars - 1)}😀`)).toBe('a'.repeat(IMAGE_LIMITS.maxAltChars - 1));
    expect(cleanAlt('  ')).toBeNull();
  });
});

describe('붙여 넣은 그림의 주소 (FR-2514)', () => {
  const HERE = 'https://wiki.example.internal';
  it.each([SRC, `${SRC}/image`, `${HERE}${SRC}/image`, SRC.toUpperCase().replace('/API/ATTACHMENTS', '/api/attachments')])('%s → 이 위키의 그림', (raw) => {
    expect(wikiImageSrc(raw, HERE)).toBe(SRC);
  });
  it.each([null, '', `https://other.example.internal${SRC}`, 'data:image/png;base64,AAAA', `${SRC}?x=1`, `${SRC}/image#a`, '/api/auth/logout', `/x/..${SRC}/../../auth`, 'https://['])('%s → 빠진다', (raw) => {
    expect(wikiImageSrc(raw, HERE)).toBeNull();
  });

  it('HTML을 읽으면 바깥 그림은 빠지고 글과 이 위키의 그림은 남는다 — 읽은 문서를 서버가 받는다', () => {
    const html = `<p>앞</p><img src="https://other.example.internal/a.png" alt="바깥"><p>글<img src="${window.location.origin}${SRC}/image" alt="안">뒤</p>`;
    const json = generateJSON(html, editorExtensions()) as DocNode;
    expect(json.content!.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'image', 'paragraph']);
    expect(json.content![2].attrs).toEqual({ src: SRC, alt: '안' });
    expect(validateDocument(json)).toEqual({ ok: true });
  });
});

describe('안내 상자 (FR-2520)', () => {
  it('감싸고, 종류를 바꾸고, 푼다 — 종류 이름이 상자에 보인다', () => {
    const e = open([p('앞'), p('안내할 글')]);
    caret(e, '안내할');
    FORMAT_ACTIONS.callout.run(e);
    expect(types(e)).toEqual(['paragraph', 'callout', 'paragraph']);
    const box = () => e.view.dom.querySelector<HTMLElement>('.wf-callout')!;
    expect(box().dataset.label).toBe('정보');
    FORMAT_ACTIONS['callout-danger'].run(e);
    expect(FORMAT_ACTIONS['callout-danger'].active!(e)).toBe(true);
    expect([box().dataset.callout, box().dataset.label, box().getAttribute('role')]).toEqual(['danger', '경고', 'note']);
    valid(e);
    FORMAT_ACTIONS.calloutLift.run(e);
    expect(json(e).content!.slice(0, 2)).toEqual([p('앞'), p('안내할 글')]);
  });

  it('**상자 안의 목록에 커서가 있어도 상자가 풀린다** — 목록은 그대로다', () => {
    const list: JSONContent = { type: 'bulletList', content: [{ type: 'listItem', content: [p('항목')] }] };
    const e = open([{ type: 'callout', attrs: { kind: 'tip' }, content: [p('머리'), list] }, p('끝')]);
    caret(e, '항목');
    FORMAT_ACTIONS.calloutLift.run(e);
    expect(json(e).content).toEqual([p('머리'), list, p('끝')]);
  });

  it('겹친 상자는 안쪽 하나만 바뀐다', () => {
    const e = open([{ type: 'callout', attrs: { kind: 'info' }, content: [{ type: 'callout', attrs: { kind: 'tip' }, content: [p('안쪽')] }] }]);
    caret(e, '안쪽');
    FORMAT_ACTIONS['callout-warning'].run(e);
    const outer = json(e).content![0];
    expect([outer.attrs!.kind, outer.content![0].attrs!.kind]).toEqual(['info', 'warning']);
    expect(calloutAt(e)!.pos).toBe(1);
  });

  it('붙여 넣은 상자의 모르는 종류는 정보로 읽는다', () => {
    const json = generateJSON('<div data-callout="evil"><p>글</p></div>', editorExtensions()) as DocNode;
    expect(json.content![0].attrs).toEqual({ kind: 'info' });
  });
});

describe('목차 (FR-2530)', () => {
  const items = (e: Editor) => [...e.view.dom.querySelectorAll<HTMLElement>('.wf-toc li')].map((li) => [li.dataset.level, li.textContent]);

  it('제목 1~3단계를 싣고, 제목이 바뀌면 따라간다. 제목이 없으면 그렇다고 말한다', () => {
    const e = open([{ type: 'toc' }, h(1, '시작'), h(2, '설치'), h(4, '너무 깊은 제목'), p('글')]);
    expect(items(e)).toEqual([['1', '시작'], ['2', '설치']]);
    caret(e, '설치');
    e.commands.insertContent('새 ');
    expect(items(e)[1][1]).toContain('새 ');
    e.commands.setContent({ type: 'doc', content: [{ type: 'toc' }, p('글')] });
    expect(e.view.dom.querySelector('.wf-toc')!.textContent).toContain(TOC_EMPTY);
    valid(e);
  });

  it('**맨 앞의 목차만 제목을 그린다** — 수가 곱으로 불어나지 않는다. 앞의 것을 지우면 다음 것이 이어받는다', () => {
    const e = open([p('앞'), { type: 'toc' }, h(1, '하나'), { type: 'blockquote', content: [{ type: 'toc' }] }, { type: 'toc' }]);
    const tocs = () => [...e.view.dom.querySelectorAll('.wf-toc')].map((t) => t.querySelectorAll('li').length);
    expect(tocs()).toEqual([1, 0, 0]);
    expect(e.view.dom.querySelectorAll('.wf-toc')[2].textContent).toContain(TOC_SPARE);
    e.commands.insertContentAt(0, { type: 'toc' });
    expect(tocs()).toEqual([1, 0, 0, 0]);
    e.commands.deleteRange({ from: 0, to: 1 });
    expect(tocs()).toEqual([1, 0, 0]);
    valid(e);
  });

  it('목차 2,000개와 제목 2,000개도 멈추지 않는다', () => {
    const many = Array.from({ length: 2000 }, (_, i) => [{ type: 'toc' }, h(1, `제목 ${i}`)]).flat();
    const e = open(many);
    expect(e.view.dom.querySelectorAll('.wf-toc li')).toHaveLength(2000);
  });

  it('누르면 그 제목으로 간다 — 앞의 글이 늘어 자리가 밀려도', () => {
    const e = open([{ type: 'toc' }, p('앞'), h(1, '하나'), h(2, '둘')]);
    caret(e, '앞');
    e.commands.insertContent('길어진 글 ');
    const jump = vi.fn();
    (e.view.dom.querySelector('h2') as HTMLElement).scrollIntoView = jump;
    e.view.dom.querySelectorAll<HTMLButtonElement>('.wf-toc button')[1].click();
    expect(jump).toHaveBeenCalledOnce();
  });

  it('글 줄 가운데서 넣으면 그 줄 아래에 들어간다', () => {
    const e = open([p('첫 줄'), p('둘째 줄')]);
    caret(e, '첫');
    FORMAT_ACTIONS.toc.run(e);
    expect(types(e)).toEqual(['paragraph', 'toc', 'paragraph']);
  });
});

describe('할 일 (FR-2540)', () => {
  const box = (e: Editor) => e.view.dom.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

  it('단추로 만들고 네모를 누르면 문서에 남는다', () => {
    const e = open([p('할 일')]);
    caret(e, '할');
    FORMAT_ACTIONS.taskList.run(e);
    expect(types(e)[0]).toBe('taskList');
    expect(box(e).disabled).toBe(false);
    expect(box(e).getAttribute('aria-label')).toBe('할 일: 할 일');
    box(e).checked = true;
    box(e).dispatchEvent(new Event('change'));
    expect(json(e).content![0].content![0].attrs).toEqual({ checked: true });
    valid(e);
  });

  it('**읽는 화면에서는 눌리지 않는다** — 쓸 수 있게 바뀌면 눌린다', () => {
    const e = open([{ type: 'taskList', content: [task(true, '끝낸 일')] }], false);
    expect([box(e).disabled, box(e).checked]).toEqual([true, true]);
    e.setEditable(true);
    expect(box(e).disabled).toBe(false);
  });
});
