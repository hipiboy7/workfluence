import { CALLOUT_KINDS, DOCUMENT_SCHEMA_VERSION, IMAGE_LIMITS, MAX_NAME_IN_REASON, TABLE_LIMITS, type CalloutKind } from './constants';

/**
 * 페이지 본문(ProseMirror/TipTap JSON) 검증·텍스트 추출 (CLAUDE.md 6절·7절).
 *
 * 서버는 HTML을 받지 않고 이 JSON만 받는다. 허용 목록 밖의 노드·마크·속성은 거부한다.
 * **편집기(apps/web)의 스키마와 이 허용 목록은 같다** — `apps/web/src/components/extensions.spec.ts`가 양쪽으로 대조한다
 * (P9_설계서_Gate D.7). 어긋나면 편집기가 만든 문서가 거부되고(실시간 편집에서는 연결이 끊긴다), 허용 목록에만 있는 것은
 * 조작한 클라이언트만 넣는 "보이지 않는 속성"이 된다(보류 22).
 * 같은 규칙을 실시간 편집의 관문(`apps/api/src/pages/domain/gate.ts`)도 쓴다 — 그래서 속성·마크 판정을 함수로 내보낸다.
 * 검증은 순수 함수라 A등급(테스트 먼저).
 */

export type DocNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: DocMark[];
  text?: string;
};

export type DocMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

/**
 * 허용 노드와 각 노드에 허용되는 속성 키.
 * `doc`에 `schemaVersion`을 허용한다 — 저장된 문서가 어느 스키마로 만들어졌는지 스스로 말해야
 * 나중에 허용 목록이 바뀌었을 때 옛 문서를 어떻게 다룰지 판단할 수 있다 (`CLAUDE.md` 6절).
 */
export const ALLOWED_NODES: Record<string, readonly string[]> = {
  doc: ['schemaVersion'],
  // **`textAlign`을 뺐다** (P9 D.7). 편집기에 정렬 확장이 없어 만들 수 없는 속성이었다 — 조작한 클라이언트만 넣는다
  paragraph: [],
  heading: ['level'],
  text: [],
  bulletList: [],
  orderedList: ['start', 'type'],
  listItem: [],
  codeBlock: ['language'],
  blockquote: [],
  horizontalRule: [],
  hardBreak: [],
  table: [],
  tableRow: [],
  // `align`은 편집기가 붙여 넣은 HTML의 정렬에서 만든다 (P9 D.7 — 전에는 정렬된 표를 붙여 넣으면 저장이 멈췄다)
  tableCell: ['colspan', 'rowspan', 'colwidth', 'align'],
  tableHeader: ['colspan', 'rowspan', 'colwidth', 'align'],
  // 아래 다섯은 Phase 22 (P22_설계서_RichBody D.1)
  image: ['src', 'alt'],
  callout: ['kind'],
  toc: [],
  taskList: [],
  taskItem: ['checked'],
};

/**
 * **없으면 안 되는 속성** (P22 FR-2502) — 편집기 스키마에서 기본값이 없는 속성과 같다(대조 시험). 받는 편집기는 이것이 없는 요소를 노드로 만들지
 * 못해 지운다. 관문은 속성을 하나씩 보므로 없는 것을 볼 수 없다 — 정본 검증이 받지 않고, 실시간 상태의 변환이 편집기처럼 떨어뜨린다
 */
export const REQUIRED_ATTRS: Record<string, readonly string[]> = { image: ['src'] };

/** 그 노드에 없으면 안 되는데 없는 속성의 이름, 다 있으면 `null` */
export function missingRequiredAttr(type: string, attrs: Record<string, unknown> | undefined): string | null {
  const required = Object.hasOwn(REQUIRED_ATTRS, type) ? REQUIRED_ATTRS[type] : [];
  return required.find((k) => attrs?.[k] === undefined || attrs[k] === null) ?? null;
}

/** 허용 마크와 속성 키 */
export const ALLOWED_MARKS: Record<string, readonly string[]> = {
  bold: [],
  italic: [],
  strike: [],
  underline: [],
  code: [],
  // `title`은 붙여 넣은 링크의 `title`에서 온다 (P9 D.7)
  link: ['href', 'target', 'rel', 'class', 'title'],
};

const BLOCKS = ['blockquote', 'bulletList', 'callout', 'codeBlock', 'heading', 'horizontalRule', 'image', 'orderedList', 'paragraph', 'table', 'taskList', 'toc'] as const;

/**
 * **그 자리에 올 수 있는 자식** — 편집기 스키마의 내용 식에서 나올 수 있는 노드 종류다(P9_설계서_Gate D.2). `text`는 글자.
 * 순서와 개수는 여기서 보지 않고 아래 `NON_EMPTY_NODES`·`FIRST_CHILD`가 본다(P12 D.2). 편집기가 그리는 모양만 옮겼다 — 내용 식 전체는 서버에 ProseMirror가 든다.
 *
 * 조작한 클라이언트는 이것을 무시할 수 있고, 받은 편집기는 그런 문서를 그린 뒤 그 근처의 편집에서 깨진다(P9 B.1).
 */
export const ALLOWED_CHILDREN: Record<string, readonly string[]> = {
  doc: BLOCKS,
  paragraph: ['hardBreak', 'text'],
  heading: ['hardBreak', 'text'],
  text: [],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: BLOCKS,
  codeBlock: ['text'],
  blockquote: BLOCKS,
  horizontalRule: [],
  hardBreak: [],
  table: ['tableRow'],
  tableRow: ['tableCell', 'tableHeader'],
  tableCell: BLOCKS,
  tableHeader: BLOCKS,
  image: [],
  callout: BLOCKS,
  toc: [],
  taskList: ['taskItem'],
  taskItem: BLOCKS,
};

/**
 * **순서와 개수** (P12_설계서_Limits D.2, FR-1310, 보류 25) — 편집기 스키마의 내용 식에서 자식 **종류**(`ALLOWED_CHILDREN`) 밖에 남는 규칙이다.
 * `NON_EMPTY_NODES`는 `+`(하나 이상), `FIRST_CHILD`는 첫 자식의 종류(`listItem = paragraph block*`). 편집기의 내용 식이 정확히
 * "첫 자식 · 그 뒤 허용 자식의 되풀이 · 비어도 되는가"임은 대조 시험(`apps/web/src/components/extensions.spec.ts`)이 증명한다.
 *
 * 받는 편집기는 이것을 어긴 요소를 노드로 만들지 못해 **스스로 지우고 이웃은 남긴다**(설계서 C.2 실측) — 관문이 아니라 정본이 지킨다:
 * 정본 검증이 받지 않고, 실시간 상태의 변환(`docFromYDoc`)이 편집기처럼 떨어뜨린다
 */
export const NON_EMPTY_NODES: readonly string[] = ['doc', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'table', 'tableCell', 'tableHeader', 'callout', 'taskList', 'taskItem'];
export const FIRST_CHILD: Record<string, readonly string[]> = { listItem: ['paragraph'], taskItem: ['paragraph'] };

/**
 * 자식 종류의 차례가 규칙을 어기는가 — 어기면 그 까닭(정본 검증이 경로를 붙인다), 아니면 `null`. 변환이 같은 판정으로 떨어뜨린다.
 * 자식 **종류**가 그 자리에 맞는지는 여기서 보지 않는다(`ALLOWED_CHILDREN`) — 빈 것과 첫 자식만
 */
export function childOrderProblem(type: string, childTypes: readonly string[]): string | null {
  if (childTypes.length === 0) return NON_EMPTY_NODES.includes(type) ? `'${type}'는 비어 있을 수 없다` : null;
  const firsts = Object.hasOwn(FIRST_CHILD, type) ? FIRST_CHILD[type] : null;
  if (firsts && !firsts.includes(childTypes[0])) return `'${type}'의 첫 자식은 ${firsts.join('·')}여야 한다 — '${cutName(childTypes[0])}'`;
  return null;
}

/**
 * **글자를 담는 노드가 받는 마크** (P9 D.2). `codeBlock`은 아무 마크도 받지 않는다 — 코드 블록 안의 굵은 글자를 받은
 * 편집기는 **그 블록을 통째로 지웠다**(P9 B.1 실측).
 */
export const MARKS_IN: Record<string, readonly string[]> = {
  paragraph: ['bold', 'code', 'italic', 'link', 'strike', 'underline'],
  heading: ['bold', 'code', 'italic', 'link', 'strike', 'underline'],
  codeBlock: [],
};

/**
 * 링크는 http(s)·내부 경로·앵커만 (CLAUDE.md 7절). javascript:·data: 등은 거부.
 *
 * **내부 경로는 `/` 바로 뒤가 `/`·`\`·탭·줄바꿈이 아니다** (P19 병합 전 보안 검토 3). 브라우저는 주소의 `\`를 `/`로 읽고 탭·줄바꿈을 지운다 —
 * `/\evil.example`·`/<탭>/evil.example`은 `//evil.example`(바깥 주소)로 간다. 위키 안 주소처럼 보이는 바깥 링크를 막는다
 */
export const ALLOWED_LINK_HREF = /^(https?:\/\/|\/(?![/\\\t\n\r])|#)/i;

/**
 * **그림의 출처는 내부 첨부 주소뿐이다** (CLAUDE.md 7절, P22 FR-2501). 접두사만 보지 않고 전체를 맞춘다 — 뒤에 무엇이 더 붙으면(질의·다른 경로)
 * 받지 않는다. 식별자는 소문자만이다(경계에서 소문자로 맞춘 값과 문자열로 견준다)
 */
const IMAGE_SRC = /^\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function isImageSrc(v: unknown): v is string {
  // `$`는 끝의 줄바꿈 앞에도 맞는다 — 길이까지 본다
  return typeof v === 'string' && v.length === ATTACHMENT_PREFIX.length + 36 && IMAGE_SRC.test(v);
}

const ATTACHMENT_PREFIX = '/api/attachments/';
/** 첨부 id → 본문의 그림 주소 */
export const imageSrcOf = (attachmentId: string): string => `${ATTACHMENT_PREFIX}${attachmentId.toLowerCase()}`;
/** 본문의 그림 주소 → 첨부 id. 그림 주소가 아니면 `null` */
export const attachmentIdOf = (src: unknown): string | null => (isImageSrc(src) ? src.slice(ATTACHMENT_PREFIX.length) : null);

/** 안내 상자의 종류 — 없거나 모르는 값이면 `info`(편집기의 기본값) */
export function calloutKindOf(node: DocNode): CalloutKind {
  return isCalloutKind(node.attrs?.kind) ? node.attrs.kind : 'info';
}
export const isCalloutKind = (v: unknown): v is CalloutKind => (CALLOUT_KINDS as readonly unknown[]).includes(v);

export const MAX_DOCUMENT_NODES = 50_000;
export const MAX_DOCUMENT_DEPTH = 64;

export type DocumentValidation = { ok: true } | { ok: false; errors: string[] };

export function validateDocument(input: unknown): DocumentValidation {
  const errors: string[] = [];
  let nodeCount = 0;

  const visit = (node: unknown, path: string, depth: number): void => {
    if (errors.length >= 20) return;
    if (depth > MAX_DOCUMENT_DEPTH) {
      errors.push(`${path}: 중첩 깊이 ${MAX_DOCUMENT_DEPTH} 초과`);
      return;
    }
    // 넘은 뒤의 노드는 세기만 한다 — 같은 문장을 노드마다 더하면 "외 N건"이 같은 말의 되풀이가 된다(자동 저장 멈춤 알림, P9 D.9)
    if (++nodeCount > MAX_DOCUMENT_NODES) {
      if (nodeCount === MAX_DOCUMENT_NODES + 1) errors.push(`노드 수 ${MAX_DOCUMENT_NODES} 초과`);
      return;
    }
    if (!isRecord(node)) {
      errors.push(`${path}: 노드는 객체여야 한다`);
      return;
    }
    const type = node.type;
    if (typeof type !== 'string' || !Object.hasOwn(ALLOWED_NODES, type)) {
      errors.push(`${path}: 허용되지 않는 노드 '${cutName(String(type))}'`);
      return;
    }
    for (const problem of nodeAttrProblems(type, node.attrs)) errors.push(`${path}(${type}): ${problem}`);

    if (type === 'text') {
      if (typeof node.text !== 'string' || node.text.length === 0) errors.push(`${path}: text 노드는 비어 있지 않은 문자열`);
      if (node.content !== undefined) errors.push(`${path}: text 노드는 content를 가질 수 없다`);
    } else if (node.text !== undefined) {
      errors.push(`${path}: '${type}' 노드는 text를 가질 수 없다`);
    }

    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks)) {
        errors.push(`${path}: marks는 배열`);
      } else {
        node.marks.forEach((mark, i) => checkMark(mark, `${path}.marks[${i}]`, errors));
      }
    }

    if (node.content !== undefined && !Array.isArray(node.content)) {
      errors.push(`${path}: content는 배열`);
    } else if (type !== 'text') {
      const kids = (node.content ?? []) as unknown[];
      const kinds = kids.map((k) => (isRecord(k) && typeof k.type === 'string' ? k.type : ''));
      // 순서·개수 (P12 FR-1312). **첫 자식이 그 자리에 올 수 없는 것이면 여기서 짚지 않는다** — 방문·자리 판정이 짚는다. 같은 잘못을 두 번
      // 말하면 오류 20건의 한도를 헛되이 쓴다 (P12 코드 리뷰 6)
      const firstFits = kinds.length === 0 || ALLOWED_CHILDREN[type].includes(kinds[0]);
      const order = firstFits ? childOrderProblem(type, kinds) : null;
      if (order) errors.push(`${path}: ${order}`);
      kids.forEach((child, i) => {
        const childPath = `${path}.content[${i}]`;
        placementProblems(type, child, childPath, errors);
        visit(child, childPath, depth + 1);
      });
    }
  };

  if (!isRecord(input) || input.type !== 'doc') {
    return { ok: false, errors: ['최상위 노드는 type: "doc"이어야 한다'] };
  }
  visit(input, 'doc', 0);
  return errors.length ? { ok: false, errors } : { ok: true };
}

/**
 * 자식 하나가 그 자리에 올 수 있는가 (P9 D.2). **모르는 노드는 여기서 짚지 않는다** — 방문할 때 "허용되지 않는 노드"
 * 하나로 짚는다. 같은 잘못을 두 번 말하면 오류 20건의 한도를 헛되이 쓴다.
 */
function placementProblems(parent: string, child: unknown, path: string, errors: string[]): void {
  if (!isRecord(child) || typeof child.type !== 'string' || !Object.hasOwn(ALLOWED_NODES, child.type)) return;
  if (!ALLOWED_CHILDREN[parent].includes(child.type)) {
    errors.push(`${path}: '${parent}' 안에 올 수 없는 '${child.type}'`);
    return;
  }
  if (child.type !== 'text' || !Array.isArray(child.marks)) return;
  const allowed = MARKS_IN[parent];
  for (const m of child.marks) {
    if (isRecord(m) && typeof m.type === 'string' && Object.hasOwn(ALLOWED_MARKS, m.type) && !allowed.includes(m.type)) {
      errors.push(`${path}: '${parent}' 안의 글자는 마크 '${m.type}'를 받지 않는다`);
    }
  }
}

function checkMark(mark: unknown, path: string, errors: string[]): void {
  if (!isRecord(mark) || typeof mark.type !== 'string') {
    errors.push(`${path}: 허용되지 않는 마크 '${isRecord(mark) ? cutName(String(mark.type)) : typeof mark}'`);
    return;
  }
  for (const problem of markProblems(mark.type, mark.attrs)) errors.push(`${path}: ${problem}`);
}

/**
 * **노드 하나의 속성 문제** — 정본 검증과 실시간 편집의 관문이 같이 쓴다 (P9 FR-1001).
 *
 * 까닭에 **값을 적지 않는다** — 이 글이 경고 로그·감사로그·저장 실패 로그로 간다(7절: 문서 내용을 기록에 남기지 않는다).
 * `partial`이면 "있어야 하는 속성"을 보지 않는다 — 관문은 속성을 하나씩(맵 항목마다) 보므로 없는 것을 판정할 수 없다.
 * 그 자리는 변환이 편집기와 같은 기본값으로 채운다(P9 FR-1010). 있는 값은 그래도 본다.
 */
export function nodeAttrProblems(type: string, attrs: unknown, opts: { partial?: boolean } = {}): string[] {
  if (!Object.hasOwn(ALLOWED_NODES, type)) return [`허용되지 않는 노드 '${cutName(type)}'`];
  const out = attrProblems(attrs, ALLOWED_NODES[type]);
  if (type === 'heading') {
    const level = isRecord(attrs) ? attrs.level : undefined;
    const present = level !== undefined && level !== null;
    if ((present || !opts.partial) && (typeof level !== 'number' || level < 1 || level > 6)) out.push('heading.level은 1~6');
  }
  const has = (key: string): boolean => isRecord(attrs) && attrs[key] !== undefined && attrs[key] !== null;
  if (type === 'image') {
    if ((has('src') || !opts.partial) && !isImageSrc(isRecord(attrs) ? attrs.src : undefined)) out.push('image.src는 이 위키의 첨부 주소');
    const alt = isRecord(attrs) ? attrs.alt : undefined;
    if (has('alt') && (typeof alt !== 'string' || alt.length > IMAGE_LIMITS.maxAltChars)) out.push(`image.alt는 ${IMAGE_LIMITS.maxAltChars}자까지의 글`);
  }
  if (type === 'callout' && has('kind') && !isCalloutKind((attrs as Record<string, unknown>).kind)) out.push(`callout.kind는 ${CALLOUT_KINDS.join('·')}`);
  if (type === 'taskItem' && has('checked') && typeof (attrs as Record<string, unknown>).checked !== 'boolean') out.push('taskItem.checked는 참·거짓');
  if ((type === 'tableCell' || type === 'tableHeader') && isRecord(attrs)) {
    // **화면이 style에 그대로 넣는 값**이다 — `align`은 `text-align: …`에, `colwidth`는 표 `colgroup`의 `width: …px`에
    // (TipTap 3.31.3). "원시값이면 된다"로는 `left; position:fixed; inset:0`이 지나가 보는 사람 모두의 화면을 덮는다
    // (P9 보안 검토 1). 편집기는 붙여 넣은 HTML에서도 `align`을 이 셋으로, `colwidth`를 `parseInt`한 숫자로 만든다
    const { align, colwidth, colspan, rowspan } = attrs;
    if (align !== undefined && align !== null && !TABLE_ALIGN.has(align as string)) out.push("속성 'align' 값은 left·center·right");
    // **범위도 본다** (P12 FR-1322, 보류 27) — 모양이 맞는 큰 값(`colspan` 10만)은 받은 동료의 화면을 무겁게 한다
    for (const [key, v] of [['colspan', colspan], ['rowspan', rowspan]] as const) {
      if (v !== undefined && v !== null && !inRange(v, TABLE_LIMITS.maxSpan)) out.push(`속성 '${key}' 값은 1~${TABLE_LIMITS.maxSpan}의 정수`);
    }
    // **0을 받는다** — 표 편집(prosemirror-tables)이 "너비 없음"으로 0을 쓴다(열 넣기·표 정리). 막으면 정상 편집이 끊긴다 (P12 코드 리뷰 1)
    const widthsOk =
      Array.isArray(colwidth) && colwidth.length <= TABLE_LIMITS.maxSpan && colwidth.every((w) => w === null || inRange(w, TABLE_LIMITS.maxColWidthPx, 0));
    if (colwidth !== undefined && colwidth !== null && !widthsOk) out.push(`속성 'colwidth' 값은 0~${TABLE_LIMITS.maxColWidthPx}의 정수 배열`);
  }
  return out;
}

/** `min` 이상 `max` 이하의 정수인가 */
function inRange(v: unknown, max: number, min = 1): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

/** 표 칸 정렬 — TipTap `normalizeTableCellAlign`이 받는 값과 같다 */
const TABLE_ALIGN: ReadonlySet<string> = new Set(['left', 'center', 'right']);

/**
 * 이름·키는 조작한 클라이언트가 정한다 — 까닭(경고 로그·감사로그로 간다)이 불어나지 않게 `MAX_NAME_IN_REASON`자로 자른다
 * (P9 코드 리뷰 4). 실시간 편집의 관문(`gate.ts`)도 이것을 쓴다 — 한 곳에서 자른다
 */
export function cutName(s: string): string {
  return s.length > MAX_NAME_IN_REASON ? `${s.slice(0, MAX_NAME_IN_REASON)}…` : s;
}

/** **마크 하나의 문제** — 정본 검증과 관문이 같이 쓴다 (P9 FR-1001). 링크 주소도 적지 않는다 */
export function markProblems(type: string, attrs: unknown): string[] {
  if (!Object.hasOwn(ALLOWED_MARKS, type)) return [`허용되지 않는 마크 '${cutName(type)}'`];
  const out = attrProblems(attrs, ALLOWED_MARKS[type]);
  if (type === 'link') {
    const href = isRecord(attrs) ? attrs.href : undefined;
    if (typeof href !== 'string' || !ALLOWED_LINK_HREF.test(href.trim())) out.push('허용되지 않는 링크 주소');
    // **`rel`의 `opener` 낱말은 받지 않는다** (P9 두 번째 코드 리뷰 2 · 두 번째 보안 검토). 편집기는 `rel`을 그대로 그리고,
    // `target="_blank"`와 함께면 새 창으로 열린 쪽이 원래 창(이 위키)을 다른 곳으로 옮길 수 있다. 붙여 넣은 HTML이 흔히 가져오는
    // 값(`nofollow`·`noopener` 등)은 받는다 — 값 전체를 좁히면 정상적인 붙여 넣기가 막힌다
    const rel = isRecord(attrs) ? attrs.rel : undefined;
    if (typeof rel === 'string' && rel.toLowerCase().split(/\s+/).includes('opener')) out.push("속성 'rel' 값에 'opener'를 둘 수 없다");
  }
  return out;
}

function attrProblems(attrs: unknown, allowed: readonly string[]): string[] {
  const errors: string[] = [];
  if (attrs === undefined || attrs === null) return errors;
  if (!isRecord(attrs)) {
    errors.push('attrs는 객체');
    return errors;
  }
  for (const [key, value] of Object.entries(attrs)) {
    // **값이 `null`·`undefined`인 속성은 없는 속성과 같다.**
    //
    // ProseMirror는 선언된 속성에 기본값 `null`을 채워 내보낸다 — TipTap의 링크는
    // `title: null`을, 표 칸은 `align: null`을 늘 달고 온다. 그것을 "허용되지 않는 속성"으로
    // 거부하면 **링크가 하나라도 있는 문서는 저장이 안 된다.** 실시간 편집에서는 그 거부가
    // 화면에 보이지도 않아(버전만 안 생긴다) 편집이 통째로 사라진다 (P6 자체 점검 1).
    //
    // 값이 없는 속성은 뜻도 없으므로 **허용 목록을 넓히는 대신 빈 값을 건너뛴다** —
    // 목록을 넓히면 편집기가 새 속성을 더할 때마다 같은 일이 반복된다.
    if (value === null || value === undefined) continue;
    if (!allowed.includes(key)) {
      errors.push(`허용되지 않는 속성 '${cutName(key)}'`);
      continue;
    }
    if (!isPrimitiveOrPrimitiveArray(value)) errors.push(`속성 '${cutName(key)}' 값은 원시값 또는 원시값 배열`);
  }
  return errors;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isPrimitive(v: unknown): boolean {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
}

function isPrimitiveOrPrimitiveArray(v: unknown): boolean {
  return isPrimitive(v) || (Array.isArray(v) && v.every(isPrimitive));
}

/** 검색 인덱싱용 평문 추출. 블록 경계는 줄바꿈, 인라인은 그대로 이어 붙인다. */
export function extractText(doc: DocNode): string {
  const parts: string[] = [];
  const walk = (node: DocNode): void => {
    if (node.type === 'text') {
      parts.push(node.text ?? '');
      return;
    }
    if (node.type === 'hardBreak') {
      parts.push('\n');
      return;
    }
    node.content?.forEach(walk);
    if (BLOCK_NODES.has(node.type)) parts.push('\n');
  };
  walk(doc);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 끝에 줄바꿈을 두는 블록. **`extractText`가 줄을 나누는 곳이다.**
 *
 * 내보내는 이유: 실시간 상태에서 멘션 자리를 찾는 쪽(`mentionSites`)이
 * **같은 곳에서 줄을 나눠야** 두 쪽이 같은 멘션을 찾는다 (P8_설계서_Mention C.2절).
 */
export const BLOCK_NODES: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'listItem',
  'codeBlock',
  'blockquote',
  'tableRow',
  'horizontalRule',
  'callout',
  'taskItem',
]);

function walkNodes(node: DocNode, visit: (n: DocNode) => void): void {
  visit(node);
  node.content?.forEach((c) => walkNodes(c, visit));
}

/**
 * **빈 문서인가** — 글자도 그림도 없다 (P22 FR-2503). 자동 저장이 "빈 문서로 덮어쓰지 않는다"를 이것으로 판정한다. 글자만 보면 그림만 올린 페이지가
 * 저장되지 않는다
 */
export function isBlankDocument(doc: DocNode): boolean {
  let blank = true;
  walkNodes(doc, (n) => {
    if (n.type === 'image') blank = false;
  });
  return blank && extractText(doc) === '';
}

/**
 * 문서의 그림 주소 → **나오는 횟수** (P22 FR-2550). 어긋난 주소는 뺀다. 내보내기는 그림을 나오는 자리마다 담으므로 크기를 셀 때 횟수가 있어야 한다 — 겹치지
 * 않는 주소만 세면 큰 그림 하나를 되풀이해 상한을 넘긴다(병합 전 보안 검토)
 */
export function imageSources(doc: DocNode): Map<string, number> {
  const out = new Map<string, number>();
  walkNodes(doc, (n) => {
    if (n.type === 'image' && isImageSrc(n.attrs?.src)) out.set(n.attrs.src, (out.get(n.attrs.src) ?? 0) + 1);
  });
  return out;
}

export type DocHeading = { index: number; level: number; text: string };

/** 목차에 실리는 제목인가 — 비어 있지 않은 1~3단계. 단계가 없으면 1단계다(편집기의 기본값) */
export const inToc = (level: number, text: string): boolean => level >= 1 && level <= 3 && text.trim() !== '';

/**
 * **목차의 제목들** (P22 FR-2530) — 페이지 보기의 오른쪽 목차, 본문에 넣은 목차, HTML 내보내기가 같은 기준을 쓴다. 안쪽 자리(인용·표 칸·안내 상자)의
 * 제목도 싣는다
 */
export function headingsOf(doc: DocNode): DocHeading[] {
  const out: DocHeading[] = [];
  walkNodes(doc, (n) => {
    if (n.type !== 'heading') return;
    const level = Number(n.attrs?.level ?? 1);
    const text = inlineText(n);
    if (inToc(level, text)) out.push({ index: out.length, level, text: text.trim() });
  });
  return out;
}

/** 노드 안의 글자만 이어 붙인다 */
const inlineText = (n: DocNode): string => n.text ?? (n.content ?? []).map(inlineText).join('');

/** 뒤의 판에서 더한 노드 — 그 판을 모르는 화면은 이 노드가 든 문서를 열면 본문을 비우거나 지운다 (P22 H절) */
const NODE_SINCE: Readonly<Record<string, number>> = { image: 3, callout: 3, toc: 3, taskList: 3, taskItem: 3 };

/**
 * 이 문서를 잃지 않고 고치려면 화면이 알아야 하는 문서 판. 적힌 `schemaVersion`이 아니라 **쓰인 노드**로 본다 — 서버는 저장할 때마다 지금 판을 찍어서, 새 노드가
 * 없는 문서까지 옛 화면을 막게 된다
 */
export function schemaVersionNeeded(doc: DocNode): number {
  let need = 1;
  walkNodes(doc, (n) => {
    if (Object.hasOwn(NODE_SINCE, n.type)) need = Math.max(need, NODE_SINCE[n.type]);
  });
  return need;
}

/** 빈 문서. 새 페이지의 초기 본문. 스키마 버전을 함께 박는다 (`CLAUDE.md` 6절). */
/**
 * 문서에 스키마 버전을 찍는다 (`CLAUDE.md` 6절 "문서에 `schemaVersion` 포함").
 *
 * **편집기는 이 값을 만들지 않는다.** ProseMirror의 `toJSON()`은 type·attrs·content·marks·text만
 * 내보내므로, 화면이 넣어 주기를 기대하면 **아무 오류 없이 버전 없는 문서가 쌓인다.**
 * 그래서 **서버가 저장 직전에 찍는다** — 정본을 쓰는 쪽이 책임진다.
 */
export function stampSchemaVersion(doc: DocNode): DocNode {
  return { ...doc, attrs: { ...(doc.attrs ?? {}), schemaVersion: DOCUMENT_SCHEMA_VERSION } };
}

export function emptyDocument(): DocNode {
  return { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph' }] };
}

/** 문서에 박힌 스키마 버전. 없으면 버전 표기 이전 문서다. */
export function documentSchemaVersion(doc: DocNode): number | null {
  const v = doc.attrs?.schemaVersion;
  return typeof v === 'number' ? v : null;
}
