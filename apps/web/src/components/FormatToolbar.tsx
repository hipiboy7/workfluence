import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  BLOCK_CHOICES,
  CALLOUT_TOOLBAR,
  COMPACT_TOOLBAR,
  FORMAT_ACTIONS,
  FULL_TOOLBAR,
  IMAGE_TOOLBAR,
  TABLE_TOOLBAR,
  applyLink,
  currentBlock,
  linkHrefAt,
  removeLink,
  selectedImage,
  setBlock,
  setImageAlt,
  type BlockType,
  type FormatActionId,
} from './formatActions';
import {
  BulletListIcon,
  CalloutIcon,
  CloseIcon,
  CodeBlockIcon,
  CodeIcon,
  FormatGlyph,
  ImageIcon,
  LinkIcon,
  OrderedListIcon,
  QuoteIcon,
  RedoIcon,
  RuleIcon,
  TableIcon,
  TaskListIcon,
  TocIcon,
  UndoIcon,
} from './icons';
import { ImageAltDialog } from './ImageAltDialog';
import { clearUploadError, insertImages, uploadState, uploaderOf } from './imageUpload';
import { LinkDialog } from './LinkDialog';
import { calloutAt } from './richNodes';
import { useBarHeightVar } from './stickyBars';

/** 단추의 그림 — 표 안의 단추는 글로 보인다(그림으로는 "위에 행"과 "아래에 행"을 가리기 어렵다) */
const ICONS: Partial<Record<FormatActionId, ReactNode>> = {
  bold: <FormatGlyph kind="bold" />,
  italic: <FormatGlyph kind="italic" />,
  underline: <FormatGlyph kind="underline" />,
  strike: <FormatGlyph kind="strike" />,
  code: <CodeIcon />,
  bulletList: <BulletListIcon />,
  orderedList: <OrderedListIcon />,
  blockquote: <QuoteIcon />,
  codeBlock: <CodeBlockIcon />,
  horizontalRule: <RuleIcon />,
  link: <LinkIcon />,
  insertTable: <TableIcon />,
  taskList: <TaskListIcon />,
  callout: <CalloutIcon />,
  toc: <TocIcon />,
  image: <ImageIcon />,
  undo: <UndoIcon />,
  redo: <RedoIcon />,
};

type Snapshot = { active: Partial<Record<FormatActionId, boolean>>; can: Partial<Record<FormatActionId, boolean>>; block: BlockType; contexts: readonly Context[]; upload: { note: string | null; error: string | null } };
/** 자리에 따라 줄 끝에 붙는 무리 — 표 안(P19 FR-2024) · 안내 상자 안 · 고른 그림(P22) */
type Context = 'table' | 'callout' | 'image';
const CONTEXTS: Record<Context, { label: string; ids: readonly FormatActionId[] }> = {
  table: { label: '표', ids: TABLE_TOOLBAR },
  callout: { label: '안내 상자', ids: CALLOUT_TOOLBAR },
  image: { label: '그림', ids: IMAGE_TOOLBAR },
};
type Variant = 'full' | 'compact';

/** 그 줄에 있는 단추 — 자리에 따른 무리는 따로(그 자리일 때만 본다) */
const IDS: Record<Variant, readonly FormatActionId[]> = {
  full: FULL_TOOLBAR.flat().filter((id): id is FormatActionId => id !== 'block-type'),
  compact: COMPACT_TOOLBAR.flat().filter((id): id is FormatActionId => id !== 'block-type'),
};

/**
 * 편집기의 지금 상태 — 편집기가 바뀔 때마다 다시 뽑는다(`useEditorState`). **그 줄에 있는 단추만** 본다 — 실시간 편집에서는 남의 커서가 움직일 때마다
 * 돈다(병합 전 코드 리뷰 10 — 댓글의 짧은 줄도 스물한 개를 모두 보고 있었다)
 */
function snapshot(e: Editor | null, variant: Variant): Snapshot {
  const active: Snapshot['active'] = {};
  const can: Snapshot['can'] = {};
  if (!e) return { active, can, block: 'paragraph', contexts: [], upload: { note: null, error: null } };
  const contexts: Context[] = [];
  if (variant === 'full') {
    if (e.isActive('table')) contexts.push('table');
    if (calloutAt(e)) contexts.push('callout');
    if (selectedImage(e)) contexts.push('image');
  }
  for (const id of [...IDS[variant], ...contexts.flatMap((c) => CONTEXTS[c].ids)]) {
    const a = FORMAT_ACTIONS[id];
    active[id] = a.active?.(e) ?? false;
    can[id] = e.isEditable && a.can(e);
  }
  return { active, can, block: variant === 'full' ? currentBlock(e) : 'paragraph', contexts, upload: uploadNote(e) };
}

/** 올리는 중이면 몇 장째인지, 실패했으면 그 까닭 (P22 FR-2511) */
function uploadNote(e: Editor): Snapshot['upload'] {
  const { jobs, error } = uploadState(e.state);
  const total = jobs.reduce((n, j) => n + j.total, 0);
  const done = jobs.reduce((n, j) => n + j.done, 0);
  return { note: total ? `그림을 올리는 중…${total > 1 ? ` (${done + 1}/${total})` : ''}` : null, error };
}

/**
 * **서식 단추 줄** (P19_설계서_Recovery D.1, FR-2020~2025). `variant` — 편집 화면의 **전체 줄**(`full`) · 댓글 칸의 **짧은 줄**(`compact`). 단추 목록과
 * 판정·실행은 `formatActions.ts`(React 밖)가 들고, 여기는 그린다.
 *
 * - `role="toolbar"` — Tab 한 번으로 들어가고 ←·→·Home·End로 옮긴다(한 번에 하나만 Tab 자리, A.1-18). 쓸 수 없는 단추는 비활성이라 건너뛴다
 * - 단추는 누를 때 본문의 선택을 빼앗지 않는다(`mousedown`을 막는다) — 명령이 본문으로 초점을 돌린다
 * - 켜진 서식은 `aria-pressed`, 이름은 한국어, 단축키는 `title`·`aria-keyshortcuts`
 * - 표 안이면 표 무리(행·열 더하기·지우기, 표 지우기), 안내 상자 안이면 종류와 상자 풀기, 그림을 고르면 그림 설명·지우기가 줄 끝에 붙는다
 * - 그림을 올리는 중임과 실패한 까닭도 이 줄에 보인다 — 줄은 창에 붙어 있어 긴 문서의 아래에서도 보인다(P22)
 * - **Ctrl+K** — 본문에서 누르면 링크 대화를 연다(편집기에는 그 단축키가 없다)
 */
export function FormatToolbar({ editor, variant }: { editor: Editor | null; variant: Variant }) {
  // 고르는 함수를 그리는 때마다 새로 만들지 않는다 — 부모가 다시 그릴 때마다 판정이 다시 돈다(병합 전 코드 리뷰 추가 14)
  const selector = useCallback(({ editor: e }: { editor: Editor | null }) => snapshot(e, variant), [variant]);
  const state = useEditorState({ editor, selector }) ?? snapshot(null, variant);
  const [linkOpen, setLinkOpen] = useState(false);
  const [altOpen, setAltOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [focusAt, setFocusAt] = useState(0);
  const barRef = useRef<HTMLDivElement | null>(null);
  // 전체 줄은 창 위에 붙는다 — 그 높이를 편집 화면의 여백이 쓴다(표 안이면 두 줄로 접힌다, `stickyBars.ts`)
  // 줄이 커지면(표 안 — 두 줄) 커서를 다시 보이게 한다 — 편집기는 줄이 커지기 **전의** 높이로 스크롤했다(병합 전 코드 리뷰 추가 11)
  const measure = useBarHeightVar('--format-bar-h', variant === 'full', () => {
    if (editor?.isFocused) editor.commands.scrollIntoView();
  });
  const setBar = useCallback(
    (el: HTMLDivElement | null) => {
      barRef.current = el;
      measure(el);
    },
    [measure],
  );
  // 문단 형식 칸을 **키보드로** 바꾸는 중인가 — 그때는 초점을 본문으로 옮기지 않는다(아래 `blockSelect`)
  const selectByKey = useRef(false);
  const groups = variant === 'full' ? FULL_TOOLBAR : COMPACT_TOOLBAR;

  const openLink = useCallback(() => {
    if (editor?.isEditable && (FORMAT_ACTIONS.link.can(editor) || editor.isActive('link'))) setLinkOpen(true);
  }, [editor]);

  // 본문의 Ctrl+K — 링크 대화
  useEffect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // 글쇠 자리(`code`)로도 본다 — 한글 입력 상태에서는 글자(`key`)가 'k'가 아닐 수 있다(병합 전 코드 리뷰 추가 13)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
        e.preventDefault();
        openLink();
      }
    };
    dom.addEventListener('keydown', onKey);
    return () => dom.removeEventListener('keydown', onKey);
  }, [editor, openLink]);

  /** 줄 안의 옮겨 갈 수 있는 것 — 쓸 수 있는 단추와 고르는 칸 */
  const items = () => [...(barRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)') ?? [])];

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null;
    // 고르는 칸 안의 ←·→는 칸의 것이 아니다 — 브라우저는 위·아래로 고른다
    if (to === null) return;
    e.preventDefault();
    const next = list[(to + list.length) % list.length];
    next.focus();
    setFocusAt(list.indexOf(next));
  };

  // 한 번에 하나만 Tab 자리 — 지금 자리(없어졌으면 첫 것)
  useEffect(() => {
    const list = items();
    list.forEach((el, i) => (el.tabIndex = i === Math.min(focusAt, list.length - 1) ? 0 : -1));
  });

  const button = (id: FormatActionId, withIcon: boolean) => {
    const a = FORMAT_ACTIONS[id];
    const icon = withIcon ? ICONS[id] : undefined;
    return (
      <button
        key={id}
        type="button"
        className={icon ? 'fmt-btn icon' : 'fmt-btn'}
        aria-label={a.label}
        title={a.shortcut ? `${a.label} (${a.shortcut})` : a.label}
        aria-keyshortcuts={a.keys}
        aria-pressed={a.toggle ? state.active[id] === true : undefined}
        disabled={!state.can[id]}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!editor) return;
          if (id === 'link') openLink();
          else if (id === 'image') fileRef.current?.click();
          else if (id === 'imageAlt') setAltOpen(true);
          else a.run(editor);
        }}
      >
        {icon ?? a.label}
      </button>
    );
  };

  const blockSelect = () => {
    const choices = [...BLOCK_CHOICES];
    // 4~6단계는 지금 그 단계일 때만 — `####`로 친 제목도 보인다(D.1)
    if (/^h[4-6]$/.test(state.block)) choices.push({ value: state.block, label: `제목 ${state.block.slice(1)}` });
    return (
      <select
        key="block-type"
        className="fmt-select"
        aria-label="문단 형식"
        title="문단 형식 (본문 Ctrl+Alt+0 · 제목 Ctrl+Alt+1~3)"
        value={state.block}
        disabled={!editor?.isEditable || state.block === 'other'}
        // **키보드로 고를 때는 초점을 옮기지 않는다**(병합 전 자체 점검 10) — Windows의 Chrome·Edge는 닫힌 칸에서 ↑↓가 곧바로 값을 바꾼다. 바뀔 때마다
        // 본문으로 가면 제목 2·3까지 내려갈 수 없다(WCAG 3.2.2). 마우스로 고르면 본문으로 돌아간다(A.1-18)
        onKeyDown={() => (selectByKey.current = true)}
        onPointerDown={() => (selectByKey.current = false)}
        onChange={(e) => editor && setBlock(editor, e.target.value as BlockType, { focus: !selectByKey.current })}
      >
        {state.block === 'other' && <option value="other">—</option>}
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    );
  };

  return (
    <>
      <div ref={setBar} className={`format-bar ${variant}`} role="toolbar" aria-label="서식" aria-orientation="horizontal" onKeyDown={onKeyDown}>
        {groups.map((g, i) => (
          <Fragment key={i}>
            {i > 0 && <span className="fmt-sep" aria-hidden="true" />}
            <span className="fmt-group">{g.map((id) => (id === 'block-type' ? blockSelect() : button(id, true)))}</span>
          </Fragment>
        ))}
        {state.contexts.map((c) => (
          <Fragment key={c}>
            <span className="fmt-sep" aria-hidden="true" />
            <span className="fmt-group context" role="group" aria-label={CONTEXTS[c].label}>
              {CONTEXTS[c].ids.map((id) => button(id, false))}
            </span>
          </Fragment>
        ))}
        {variant === 'full' && (
          <span className="fmt-note" role="status">
            {state.upload.note}
          </span>
        )}
        {state.upload.error && editor && (
          <span className="fmt-note error" role="alert">
            {state.upload.error}
            <button type="button" className="fmt-btn icon" aria-label="그림 오류 닫기" title="닫기" onClick={() => clearUploadError(editor)}>
              <CloseIcon />
            </button>
          </span>
        )}
        {variant === 'full' && (
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            hidden
            aria-label="본문에 넣을 그림 파일"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ''; // 같은 파일을 다시 골라도 알린다
              const upload = editor && uploaderOf(editor);
              if (editor && upload && files.length) void insertImages(editor, files, upload);
              editor?.commands.focus();
            }}
          />
        )}
      </div>
      {altOpen && editor && (
        <ImageAltDialog
          initial={selectedImage(editor)?.alt ?? ''}
          onSubmit={(alt) => setImageAlt(editor, alt)}
          onClose={() => {
            setAltOpen(false);
            editor.commands.focus();
          }}
        />
      )}
      {linkOpen && editor && (
        <LinkDialog
          initial={linkHrefAt(editor) ?? ''}
          canRemove={editor.isActive('link')}
          onSubmit={(href) => applyLink(editor, href)}
          onRemove={() => removeLink(editor)}
          onClose={() => {
            setLinkOpen(false);
            editor.commands.focus();
          }}
        />
      )}
    </>
  );
}
