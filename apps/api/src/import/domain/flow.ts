import type { DocMark, DocNode } from '@workfluence/shared';

export const paragraph = (content: DocNode[] = []): DocNode => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
export const textNode = (text: string, marks: readonly DocMark[] = []): DocNode => ({ type: 'text', text, ...(marks.length ? { marks: [...marks] } : {}) });

const MARK_ORDER = ['bold', 'italic', 'strike', 'underline', 'code', 'link'];
/** 서식 하나를 더한다 — 같은 것이 이미 있으면 그대로. 차례를 하나로 두어 이웃한 같은 서식이 한 글자 덩어리로 합쳐진다 */
export function withMark(marks: readonly DocMark[], mark: DocMark): readonly DocMark[] {
  if (marks.some((m) => m.type === mark.type)) return marks;
  const all = [...marks, mark].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
  // 편집기의 코드 서식은 다른 서식과 함께 있지 못한다. 링크는 쓸모가 있어 링크를 남긴다
  if (!all.some((m) => m.type === 'code')) return all;
  return all.filter((m) => m.type === (all.some((x) => x.type === 'link') ? 'link' : 'code'));
}

/** 멘션이 되는 `@`의 앞 — `notifications/domain/mention.ts`의 규칙과 같다 */
const BEFORE_MENTION = /[\s([{<"'`]/;

/**
 * 글과 구역이 섞인 자리 하나를 차례대로 받아 **블록만의 줄**로 만든다 (P26_설계서_Import B.2). 글은 모아 두었다가 블록이 오면 문단(또는 `wrap`이 정한 것)으로 닫는다 — 글 가운데의
 * 그림이 `글 / 그림 / 글`로 나뉘는 것이 이것이다. 빈칸은 화면이 보이던 대로 줄인다
 */
export class Flow {
  readonly out: DocNode[] = [];
  private run: DocNode[] = [];
  /** 줄 머리이거나 앞이 빈칸 — 이어지는 빈칸을 삼킨다 */
  private gap = true;
  /** 앞이 멘션 — 이어지는 영문이 아이디로 읽히지 않게 한 칸 띈다 */
  private afterMention = false;
  /** 이 줄에서 마지막으로 넣은 글자 — 모은 글을 다시 훑지 않는다(멘션이 많은 긴 문단에서 제곱으로 느려진다) */
  private tail = '';

  constructor(private readonly wrap: (inline: DocNode[]) => DocNode = paragraph) {}

  /** 보이는 글자가 있었나를 돌려준다 */
  text(raw: string, marks: readonly DocMark[]): boolean {
    let s = raw.replace(/[ \t\r\n\f]+/g, ' ');
    if (this.gap && s.startsWith(' ')) s = s.slice(1);
    if (s === '') return false;
    if (this.afterMention && /^[a-z0-9_-]/.test(s)) s = ` ${s}`;
    this.push(s.replaceAll('\u00a0', ' '), marks);
    this.gap = s.endsWith(' ');
    return s.trim() !== '';
  }

  mention(username: string, marks: readonly DocMark[]): void {
    if (this.tail !== '' && !BEFORE_MENTION.test(this.tail)) this.push(' ', marks);
    this.push(`@${username}`, marks);
    this.gap = false;
    this.afterMention = true;
  }

  /** 잇지 못한 사람의 이름 — 누구의 아이디로도 읽히지 않게 `@`를 떼고, 앞의 글이 `@`로 끝나면 띈다 */
  personName(name: string, marks: readonly DocMark[]): void {
    if (this.tail === '@') this.push(' ', marks);
    this.text(name.replace(/(^|[\s([{<"'`])@+/g, '$1'), marks);
  }

  break(): void {
    this.run.push({ type: 'hardBreak' });
    this.startLine();
  }

  append(nodes: readonly DocNode[]): void {
    this.flush();
    for (const n of nodes) this.out.push(n);
  }

  /** 모은 글을 닫는다. 보이는 것이 없으면 버린다 */
  flush(): void {
    const run = this.run;
    this.run = [];
    this.startLine();
    trimEnd(run);
    // 줄 끝의 줄바꿈 하나는 화면에 보이지 않던 것이다
    if (run.at(-1)?.type === 'hardBreak') run.pop();
    trimEnd(run);
    if (run.some((n) => n.type === 'text' && n.text!.trim() !== '')) this.out.push(this.wrap(run));
  }

  private startLine(): void {
    this.gap = true;
    this.afterMention = false;
    this.tail = '';
  }

  private push(text: string, marks: readonly DocMark[]): void {
    this.afterMention = false;
    this.tail = text.slice(-1);
    const last = this.run.at(-1);
    if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text += text;
    else this.run.push(textNode(text, marks));
  }
}

function trimEnd(run: DocNode[]): void {
  for (let last = run.at(-1); last?.type === 'text'; last = run.at(-1)) {
    last.text = last.text!.trimEnd();
    if (last.text !== '') return;
    run.pop();
  }
}
