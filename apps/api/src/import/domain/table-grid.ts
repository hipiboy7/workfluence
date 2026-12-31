import { TABLE_LIMITS, type DocNode } from '@workfluence/shared';
import { paragraph } from './flow';

/**
 * 표의 줄마다 칸 수를 맞춘다 (P26_설계서_Import B.2). 화면의 표 편집기는 모자라거나 겹친 표를 **첫 변경 때 스스로 고친다**(실측) — 그대로 두면 글자 하나를 고친 사람의
 * 판에 표 고침이 섞인다. 그래서 넣을 때 같은 모양으로 맞춘다: 표 밖으로 나가는 세로 합침과 위에서 내려온 칸을 덮는 가로 합침은 줄이고, 줄 끝의 모자란 칸은 빈 칸으로 채운다
 */
export function squareRows(rows: DocNode[]): void {
  const width = place(rows, null);
  // 채울 칸이 끝없이 늘지 않게 — 우리 표가 받는 합침의 상한보다 넓으면 그대로 둔다
  if (width <= TABLE_LIMITS.maxSpan) place(rows, width);
}

const span = (cell: DocNode, key: 'colspan' | 'rowspan'): number => (cell.attrs?.[key] as number | undefined) ?? 1;
function setSpan(cell: DocNode, key: 'colspan' | 'rowspan', v: number): void {
  const { [key]: _old, ...rest } = cell.attrs ?? {};
  const attrs = v > 1 ? { ...rest, [key]: v } : rest;
  if (Object.keys(attrs).length) cell.attrs = attrs;
  else delete cell.attrs;
}

/** 칸을 차례로 앉힌다. `width`를 주면 줄 끝을 채운다. 가장 넓은 줄의 칸 수를 돌려준다 */
function place(rows: DocNode[], width: number | null): number {
  /** 그 열을 위의 칸이 앞으로 몇 줄 더 차지하나 */
  const busy: number[] = [];
  const taken = (x: number): boolean => (busy[x] ?? 0) > 0;
  let widest = 0;
  for (const [y, row] of rows.entries()) {
    let x = 0;
    const here: [from: number, to: number, rows: number][] = [];
    for (const cell of row.content!) {
      while (taken(x)) x++;
      const want = span(cell, 'colspan');
      let cols = 1;
      while (cols < want && !taken(x + cols)) cols++;
      setSpan(cell, 'colspan', cols);
      setSpan(cell, 'rowspan', Math.min(span(cell, 'rowspan'), rows.length - y));
      here.push([x, x + cols, span(cell, 'rowspan')]);
      x += cols;
      if (x > TABLE_LIMITS.maxSpan) return x;
    }
    for (; width !== null && x < width; x++) {
      if (taken(x)) continue;
      const from = x;
      while (x + 1 < width && !taken(x + 1)) x++;
      const pad: DocNode = { type: 'tableCell', content: [paragraph()] };
      setSpan(pad, 'colspan', x + 1 - from);
      row.content!.push(pad);
    }
    for (const [from, to, n] of here) for (let c = from; c < to; c++) busy[c] = n;
    for (let c = 0; c < busy.length; c++) {
      if (!taken(c)) continue;
      widest = Math.max(widest, c + 1);
      busy[c]!--;
    }
  }
  return widest;
}
