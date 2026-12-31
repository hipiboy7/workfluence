import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { insertPoint } from '@tiptap/pm/transform';
import { cleanAlt, hereOrigin, wikiImageSrc } from './richNodes';

/**
 * 그림 올리기 (P22_설계서_RichBody D.3, FR-2511). 단추·붙여 넣기·끌어 놓기가 모두 `insertImages`로 온다 — 파일을 하나씩 올리고(화면이 준 `upload`),
 * 올라간 것을 **넣기로 한 자리**에 넣는다. 올리는 동안 글이 바뀔 수 있어 자리를 변경마다 옮겨 따라간다.
 *
 * 상태(몇 장째인지·까닭)는 편집기 상태의 플러그인에 둔다 — 단추 줄이 다른 상태와 같은 길(`useEditorState`)로 읽는다
 */

/** 파일 하나를 올리고 본문에 담을 주소를 준다. 실패하면 까닭을 담은 오류를 던진다 */
export type UploadImage = (file: File) => Promise<string>;

export type UploadState = {
  /** 올리는 중인 묶음 — `pos`가 `null`이면 자리를 잃었다(남의 변경이 문서를 통째로 갈아 끼웠다) */
  jobs: readonly { id: number; pos: number | null; done: number; total: number }[];
  error: string | null;
};
type Meta =
  | { type: 'start'; id: number; pos: number; total: number }
  | { type: 'at'; id: number; pos: number }
  | { type: 'step'; id: number }
  | { type: 'end'; id: number }
  | { type: 'error'; message: string | null };

const key = new PluginKey<UploadState>('imageUpload');
const IDLE: UploadState = { jobs: [], error: null };
export const uploadState = (state: EditorState): UploadState => key.getState(state) ?? IDLE;
/** 이 편집기가 그림을 올릴 수 있는가 — 댓글 칸은 올리지 못한다 */
export const canUploadImages = (e: Editor): boolean => key.get(e.state) !== undefined;

export const ONLY_IMAGES = '그림 파일만 본문에 넣을 수 있다. 다른 파일은 보기 화면의 "파일 첨부"로 올린다';

function reduce(prev: UploadState, tr: Transaction): UploadState {
  let next = prev;
  if (tr.docChanged && prev.jobs.length) {
    next = {
      ...prev,
      jobs: prev.jobs.map((j) => {
        if (j.pos === null) return j;
        const at = tr.mapping.mapResult(j.pos, -1);
        return { ...j, pos: at.deleted ? null : at.pos };
      }),
    };
  }
  const m = tr.getMeta(key) as Meta | undefined;
  if (!m) return next;
  const edit = (f: (j: UploadState['jobs'][number]) => UploadState['jobs'][number]) => next.jobs.map((j) => ('id' in m && j.id === m.id ? f(j) : j));
  switch (m.type) {
    case 'start':
      return { error: null, jobs: [...next.jobs, { id: m.id, pos: m.pos, done: 0, total: m.total }] };
    case 'at':
      return { ...next, jobs: edit((j) => ({ ...j, pos: m.pos })) };
    case 'step':
      return { ...next, jobs: edit((j) => ({ ...j, done: j.done + 1 })) };
    case 'end':
      return { ...next, jobs: next.jobs.filter((j) => j.id !== m.id) };
    case 'error':
      return { ...next, error: m.message };
  }
}

/**
 * 블록 하나를 그 자리에 넣는다 — 글 줄 가운데면 그 줄 **아래**에(줄을 가르지 않는다), 빈 문단이면 그 문단 대신. 그 자리가 받지 않으면(목록 항목의 첫
 * 줄 등) 받는 바깥으로 나간다. 넣은 뒤의 바로 뒤 자리를 준다 — 여러 장이 차례로 들어간다. 넣을 곳이 없으면 `null`.
 *
 * 문서의 맨 끝이면 빈 문단을 하나 붙인다 — 없으면 이어 쓸 자리가 없어, 이어 친 글이 방금 넣은 블록을 **갈아 치웠다**. 커서가 있던 빈 문단을 대신했으면
 * 커서는 그 뒤의 글 줄로 간다
 */
export function placeBlock(tr: Transaction, pos: number, node: PMNode): number | null {
  const put = (from: number, to: number): number => {
    const caretInside = tr.selection.empty && tr.selection.from > from && tr.selection.from < to;
    tr.replaceWith(from, to, node);
    const end = from + node.nodeSize;
    if (end === tr.doc.content.size) tr.insert(end, node.type.schema.nodes.paragraph.create());
    if (caretInside) moveAfter(tr, end);
    return end;
  };
  const $pos = tr.doc.resolve(Math.min(Math.max(pos, 0), tr.doc.content.size));
  if ($pos.parent.isTextblock) {
    const d = $pos.depth;
    const at = $pos.index(d - 1);
    if ($pos.parent.type.name === 'paragraph' && $pos.parent.content.size === 0 && $pos.node(d - 1).canReplaceWith(at, at + 1, node.type)) {
      return put($pos.before(d), $pos.after(d));
    }
    for (let k = d; k > 0; k--) {
      const i = $pos.indexAfter(k - 1);
      if (!$pos.node(k - 1).canReplaceWith(i, i, node.type)) continue;
      return put($pos.after(k), $pos.after(k));
    }
    return null;
  }
  const from = insertPoint(tr.doc, $pos.pos, node.type);
  return from === null ? null : put(from, from);
}

/** 커서를 그 자리 뒤의 첫 글 줄로 — 없으면 그대로 둔다 */
function moveAfter(tr: Transaction, end: number): void {
  const next = Selection.findFrom(tr.doc.resolve(end), 1, true);
  if (next) tr.setSelection(next);
}

/** 블록을 지금 커서 자리에 넣는다 (목차 단추) */
export function insertBlockAtCursor(e: Editor, node: PMNode): boolean {
  const { tr, selection } = e.state;
  const end = placeBlock(tr, selection.to, node);
  if (end === null) return false;
  moveAfter(tr, end);
  e.view.dispatch(tr.scrollIntoView());
  return true;
}

/** 클립보드의 그림은 이름이 늘 `image.png`다 — 첨부 목록에서 가릴 수 있게 시각으로 이름을 짓는다 */
export function named(file: File, now: Date): { file: File; alt: string | null } {
  const generic = /^image\.(\w+)$/i.exec(file.name);
  if (!generic) return { file, alt: cleanAlt(file.name.replace(/\.[^.]+$/, '')) };
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return { file: new File([file], `그림-${stamp}.${generic[1].toLowerCase()}`, { type: file.type }), alt: null };
}

const imagesIn = (files: Iterable<File>): File[] => [...files].filter((f) => f.type.startsWith('image/'));

/**
 * 같이 온 HTML이 있으면 **지금의 붙여 넣기에 맡길 것인가** — 글이 있으면(Word·Excel은 글과 그 모습의 그림을 같이 준다) 글을, 이 위키의 그림이면 그
 * 주소를 넣는다(같은 그림을 다시 올리지 않는다). 바깥 그림 하나를 복사한 것이면 맡기지 않는다 — 맡기면 바깥 주소라 빠진다
 */
export function htmlWins(html: string, origin: string): boolean {
  if (!html) return false;
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  body.querySelectorAll('style, script').forEach((el) => el.remove());
  if (body.textContent?.trim()) return true;
  return [...body.querySelectorAll('img')].some((img) => wikiImageSrc(img.getAttribute('src'), origin) !== null);
}

let seq = 0;

/** 그림들을 올려 넣는다. 하나가 실패해도 나머지는 계속한다 — 까닭은 단추 줄에 남는다 */
export async function insertImages(e: Editor, files: Iterable<File>, upload: UploadImage, at?: number): Promise<void> {
  const send = (m: Meta) => {
    if (!e.isDestroyed) e.view.dispatch(e.state.tr.setMeta(key, m));
  };
  const images = imagesIn(files);
  if (!images.length) return send({ type: 'error', message: ONLY_IMAGES });
  const id = ++seq;
  send({ type: 'start', id, pos: at ?? e.state.selection.to, total: images.length });
  const failed: string[] = [];
  for (const raw of images) {
    const { file, alt } = named(raw, new Date());
    try {
      const src = await upload(file);
      if (e.isDestroyed) return;
      const { tr, schema, selection } = e.state;
      const job = uploadState(e.state).jobs.find((j) => j.id === id);
      const end = placeBlock(tr, job?.pos ?? selection.to, schema.nodes.image.create({ src, alt }));
      if (end === null) failed.push(`${file.name}: 넣을 자리가 없다`);
      else e.view.dispatch(tr.setMeta(key, { type: 'at', id, pos: end } satisfies Meta));
    } catch (err) {
      failed.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    send({ type: 'step', id });
  }
  send({ type: 'end', id });
  if (failed.length) send({ type: 'error', message: `그림을 넣지 못했다 — ${failed.join(' · ')}` });
}

export const clearUploadError = (e: Editor): void => e.view.dispatch(e.state.tr.setMeta(key, { type: 'error', message: null } satisfies Meta));

/** 붙여 넣기·끌어 놓기로 온 그림 파일을 받는다 — 화면이 `upload`를 줄 때만 목록에 든다 */
export const ImageUpload = Extension.create<{ upload: UploadImage | null }>({
  name: 'imageUpload',
  addOptions: () => ({ upload: null }),
  addProseMirrorPlugins() {
    const { upload } = this.options;
    const { editor } = this;
    if (!upload) return [];
    return [
      new Plugin<UploadState>({
        key,
        state: { init: () => IDLE, apply: (tr, prev) => reduce(prev, tr) },
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (!view.editable || !data || !imagesIn(data.files).length || htmlWins(data.getData('text/html'), hereOrigin())) return false;
            void insertImages(editor, data.files, upload);
            return true;
          },
          handleDrop: (view, event) => {
            const data = event.dataTransfer;
            // 편집기 안에서 끄는 것(그림 옮기기 포함)은 편집기의 일이다
            if (!view.editable || !data || view.dragging || !data.files.length || htmlWins(data.getData('text/html'), hereOrigin())) return false;
            event.preventDefault(); // 막지 않으면 브라우저가 그 파일을 열어 쓰던 화면을 떠난다
            void insertImages(editor, data.files, upload, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
            return true;
          },
        },
      }),
    ];
  },
});

/** 이 편집기의 올리기 함수 — 단추 줄이 파일 고르기 뒤에 쓴다 */
export function uploaderOf(e: Editor): UploadImage | null {
  const ext = e.extensionManager.extensions.find((x) => x.name === 'imageUpload');
  return (ext?.options as { upload: UploadImage | null } | undefined)?.upload ?? null;
}
