import { isAllowedExtension, type InventoryResult, type PageAnswer, type Problems, type ReportOptions, type Subjects } from './inventory';
import type { BodyFlag } from './storage-format';

/** 이름을 모두 적지 않는다 — 보고서는 사람이 눈으로 훑고 보내는 글이다 */
const MAX_NAMES = 80;
const OTHER = '(그 밖의 이름)';

/**
 * 이름표로 보이는 것만 그대로 적는다. 요소·매크로·칸의 이름은 제품과 플러그인이 정하지만, 파일을 만든 사람이 지은 이름일 수도 있다 —
 * 한글·빈칸이 든 것은 `(그 밖의 이름)`으로 합친다
 */
const OURS = new Set(['(상태 없음)', '(종류 없음)', '(없음)']);
const safe = (name: string): string => (OURS.has(name) || /^([A-Za-z][A-Za-z0-9_.:-]{0,39}|\d{1,3})$/.test(name) ? name : OTHER);
const safeState = (s: string): string => (s.endsWith(' (지난 판)') ? `${safe(s.slice(0, -' (지난 판)'.length))} (지난 판)` : safe(s));

function tally(m: Map<string, number>, name: (k: string) => string = safe): [string, number][] {
  const merged = new Map<string, number>();
  for (const [k, n] of m) merged.set(name(k), (merged.get(name(k)) ?? 0) + n);
  return [...merged].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}
function inline(rows: [string, number][]): string {
  if (rows.length === 0) return '없음';
  const shown = rows.slice(0, MAX_NAMES).map(([k, n]) => `${k} ${n}`);
  if (rows.length > MAX_NAMES) shown.push(`… 그 밖에 ${rows.length - MAX_NAMES}가지`);
  return shown.join(' · ');
}
const names = (s: Set<string>): string => [...new Set([...s].map(safe))].sort().slice(0, MAX_NAMES).join(', ');

const PROBLEM_TEXT: Record<keyof Problems, string> = {
  ownerless: '어느 글의 제한인지 알 수 없는 묶음',
  missingSet: '글이 가리키는데 파일에 없는 묶음',
  ownerConflict: '두 글이 서로 자기 것이라는 묶음',
  typeMismatch: '묶음과 줄의 종류가 다른 묶음',
  unknownType: '모르는 종류의 묶음',
  emptySet: '사람도 그룹도 없는 묶음',
  orphanLine: '묶음을 찾을 수 없는 줄',
  missingLine: '묶음이 가리키는데 파일에 없는 줄',
  noSubject: '누구인지 적히지 않은 줄',
  unknownUser: '사용자 목록에 없는 사람의 줄',
};
const FLAG_TEXT: Record<BodyFlag, string> = {
  color: '글자색',
  background: '바탕색',
  align: '정렬',
  cloudUser: '클라우드의 사용자 표시',
  externalImage: '바깥 주소의 그림',
  oldMacro: '옛 매크로 모양(ac:macro)',
  htmlEntity: 'HTML 개체(&nbsp; 같은 것)',
  splitCdata: '나뉜 CDATA(]] >)',
};

const who = (s: Subjects): string => `사람 ${s.users} · 그룹 ${s.groups}`;
function answer(a: PageAnswer): string {
  if (a.found === 'missing') return '파일에 없다';
  if (a.found === 'other') return '지금 판이 아니다(지난 판·초안·휴지통) — 쪽 번호를 다시 본다';
  const parts = [a.view && `보기 제한(${who(a.view)})`, a.edit && `편집 제한(${who(a.edit)})`, a.inherited && '위에서 물려받은 보기 제한'].filter(Boolean);
  return parts.length > 0 ? parts.join(' + ') : '★ 제한이 없다';
}

/** 보고서 (P26_설계서_Import J절). **제목·사람·그룹·공간·본문·첨부 이름을 적지 않는다** — 쪽 번호는 물은 것만 되돌린다 */
export function renderReport(r: InventoryResult, opts: ReportOptions): string {
  const out: string[] = [];
  const h = (t: string): void => void out.push('', t);
  const p = (t: string): void => void out.push(`  ${t}`);
  const x = r.restrictions;

  out.push('Confluence 공간 내보내기 — 건수 (workfluence confluence-inspect)');
  out.push('제목·사람·그룹·본문·파일 이름은 적지 않았다. 보내기 전에 매크로와 칸의 이름을 한번 훑어본다.');
  for (const w of r.warnings) out.push(`★ ${w}`);

  h('1. 파일');
  p(`종류: ${Object.entries(r.descriptor).map(([k, v]) => `${k}=${v}`).join(' · ') || '알 수 없다'}`);
  p(`객체: ${inline(tally(r.classes))}`);
  p(`이어 읽은 글자 오류: ${r.softErrors}`);
  p(`시각의 모양: ${inline([...r.dateShapes])}`);

  h('2. 페이지 제한');
  if (x.verdict === 'none') p('★ 제한을 하나도 찾지 못했다 — 원래 없는 것인지 내보내기에서 빠진 것인지 이 파일로는 가릴 수 없다. "제한된 페이지" 화면의 수와 견준다');
  if (x.verdict === 'linked') p('제한 기록이 서로 이어진다 — 끊긴 것이 없다. 통째로 빠진 것이 없는지는 "제한된 페이지" 화면의 수와 견줘야 안다');
  if (x.verdict === 'broken') p('★ 이어지지 않는 것이 있다 — 이대로는 어느 페이지를 가려야 하는지 다 알 수 없다');
  for (const [k, n] of Object.entries(x.problems) as [keyof Problems, number][]) if (n > 0) p(`★ ${PROBLEM_TEXT[k]}: ${n}`);
  p(`제한이 걸린 지금 판의 글: ${x.either} (보기 ${x.view} · 편집 ${x.edit})`);
  p(`위에서 보기 제한을 물려받는 글: ${x.inherited}`);
  p(`묶음 ${x.sets} (${inline(tally(x.types))}) · 줄 ${x.lines}`);
  p(`대상: 사람 ${x.subjects.user + x.subjects.userName} (서로 다른 ${x.distinctUsers}, 아이디로만 적힌 줄 ${x.subjects.userName}) · 그룹 ${x.subjects.group} (서로 다른 ${x.distinctGroups})`);
  p(`지난 판·초안·휴지통에만 걸린 묶음: ${x.onOther}`);
  if (opts.restricted !== undefined) {
    p(
      opts.restricted === x.either
        ? `화면의 ${opts.restricted}과 같다`
        : `★ 화면은 ${opts.restricted}, 파일은 ${x.either} — 다르다(보기만 ${x.view}, 편집만 세면 ${x.edit}, 물려받은 것까지 ${x.either + x.inherited})`,
    );
  }
  if (opts.pages?.length) {
    p('물은 쪽:');
    for (const id of opts.pages) p(`${id}: ${answer(r.page(id))}`);
  }

  h('3. 글의 수');
  p(`지금 판: 페이지 ${r.current.Page} · 블로그 ${r.current.BlogPost} · 댓글 ${r.current.Comment} · 첨부 ${r.current.Attachment}`);
  for (const [cls, m] of r.states) p(`${cls}의 상태: ${inline(tally(m, safeState))}`);
  p(`가장 깊은 단계 ${r.tree.maxDepth} · 우리 한도(10)보다 깊은 쪽 ${r.tree.tooDeep} · 상위를 찾을 수 없는 쪽 ${r.tree.lostParent} · 상위가 돌고 도는 쪽 ${r.tree.cycles} · 300자를 넘는 제목 ${r.tree.longTitle}`);
  p(`댓글·첨부에 딸린 값: ${inline(tally(r.properties))}`);

  const b = r.bodies;
  h('4. 본문 (지금 판의 페이지·블로그·댓글)');
  p(`형식(bodyType): ${inline(tally(b.types))}`);
  p(`훑은 본문 ${b.scanned} · 읽다가 깨진 것 ${b.broken} · 다른 형식이라 건너뛴 것 ${b.otherType} · 본문을 찾지 못한 글 ${b.withoutBody}`);
  p(`가장 긴 본문 ${b.maxChars}자 · 2MB를 넘는 것 ${b.overLimit} · 가장 깊은 겹침 ${b.maxDepth}`);
  p(`이런 것이 든 본문의 수: ${inline(tally(new Map([...b.flags].map(([k, n]) => [FLAG_TEXT[k], n])), (k) => k))}`);
  p(`요소: ${inline(tally(b.elements))}`);

  h('5. 매크로 (이름: 든 글의 수 / 모두 / 본문이 있는 것 [인자 이름])');
  const merged = new Map<string, { contents: number; count: number; withBody: number; params: Set<string> }>();
  for (const [k, m] of b.macros) {
    const t = merged.get(safe(k)) ?? { contents: 0, count: 0, withBody: 0, params: new Set<string>() };
    merged.set(safe(k), { contents: t.contents + m.contents, count: t.count + m.count, withBody: t.withBody + m.withBody, params: new Set([...t.params, ...m.params]) });
  }
  const macros = [...merged].sort((a, c) => c[1].contents - a[1].contents || (a[0] < c[0] ? -1 : 1));
  if (macros.length === 0) p('없음');
  for (const [k, m] of macros.slice(0, MAX_NAMES)) p(`${k}: ${m.contents} / ${m.count} / ${m.withBody}${m.params.size > 0 ? ` [${names(m.params)}]` : ''}`);
  if (macros.length > MAX_NAMES) p(`… 그 밖에 ${macros.length - MAX_NAMES}가지`);

  const a = r.attachments;
  h('6. 첨부');
  p(`파일 ${a.files}개 · ${(a.bytes / 1024 / 1024).toFixed(1)}MB · 판 폴더가 있는 것 ${a.withVersionDir} · 자리를 모르는 파일 ${a.unexpectedFiles}`);
  p(`지금 판의 첨부 ${a.current} — 자기 번호로 파일을 찾음 ${a.byOwnId} · 지난 판의 번호로 찾음 ${a.byPastId} · 파일이 없음 ${a.noFile} · 20MB를 넘음 ${a.tooBig}`);
  const ext = new Map([...a.extensions].map(([k, n]): [string, number] => [/^[a-z0-9]{1,8}$/.test(k) ? k : k === '(확장자 없음)' ? k : OTHER, n]));
  // 합칠 이름이 여럿이면 위의 Map이 덮으므로 다시 더한다
  if (ext.has(OTHER)) ext.set(OTHER, [...a.extensions].filter(([k]) => !/^[a-z0-9]{1,8}$/.test(k) && k !== '(확장자 없음)').reduce((s, [, n]) => s + n, 0));
  const rows = tally(ext, (k) => k);
  p(`받는 확장자: ${inline(rows.filter(([k]) => isAllowedExtension(k)))}`);
  p(`받지 않는 확장자: ${inline(rows.filter(([k]) => !isAllowedExtension(k)))}`);

  h('7. 칸의 이름 (이름과 나온 수)');
  for (const [cls, m] of [...r.fields].sort((q, w) => (q[0] < w[0] ? -1 : 1))) p(`${cls}: ${inline(tally(m))}`);
  return out.join('\n') + '\n';
}
