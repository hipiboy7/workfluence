import { SaxesParser } from 'saxes';

/** 본문에 한 번이라도 나오면 켜는 표시 — 이관에서 잃거나 달리 다룰 것들이다 (P26_설계서_Import B.2·H절) */
export type BodyFlag = 'color' | 'background' | 'align' | 'cloudUser' | 'externalImage' | 'oldMacro' | 'htmlEntity' | 'splitCdata';
export type MacroTally = { count: number; withBody: number; params: Set<string> };
export type BodyScan = {
  /** 끝까지 읽지 못했다 — 센 것은 그 앞까지다 */
  error: boolean;
  elements: Map<string, number>;
  macros: Map<string, MacroTally>;
  flags: Set<BodyFlag>;
  depth: number;
};

/** 화면에서 혼자 편집으로 저장할 수 있는 요청의 상한(`bootstrap.ts`의 `2mb`) — 넘는 본문은 넣어져도 고칠 수 없는 페이지가 된다 */
export const MAX_SAVED_BYTES = 2 * 1024 * 1024;

const NOTHING = Symbol('stop');
const ENTITY = /(undefined entity\.|malformed character entity\.|disallowed character in entity name\.)$/;
const CONTROL = /disallowed character\.$/;
const MACROS = new Set(['ac:structured-macro', 'ac:macro']);
const MACRO_BODIES = new Set(['ac:rich-text-body', 'ac:plain-text-body']);

/**
 * 본문은 바깥 CDATA 안에 들어 있어, 내보내기가 본문 속 CDATA의 끝(`]]>`)을 `]] >`로 적는다. 되돌리지 않으면 코드 매크로 하나가 **그 뒤의 본문을 모두 삼킨다**.
 * 코드에 정말로 `a[b[0]] > 1`이 있을 수 있으므로, 끝이 올 자리(글만 받는 요소가 닫히기 바로 앞, 나뉜 CDATA가 이어지기 바로 앞)에서만 되돌린다
 */
const SPLIT_CDATA = /\]\] >(?=\s*<\/ac:plain-text(?:-link)?-body\s*>|<!\[CDATA\[)/g;
export const restoreCdata = (body: string): string => body.replace(SPLIT_CDATA, ']]>');

/**
 * 본문(저장 형식) 하나를 **세기만** 한다. 글자는 돌려주지 않고, 매크로는 인자의 이름까지만 본다 — 값에는 접속 문자열·내부 주소가 들어 있을 수 있다.
 * 던지지 않는다: 깨진 본문 하나 때문에 전체를 세지 못하면 안 된다
 */
export function scanBody(body: string): BodyScan {
  const scan: BodyScan = { error: false, elements: new Map(), macros: new Map(), flags: new Set(), depth: 0 };
  // 이름표(ac:·ri:)가 선언되지 않은 채 나오므로 이름표 처리를 끈다 (E.2 실측)
  const p = new SaxesParser({ xmlns: false });
  const open: (MacroTally | null)[] = [];
  let depth = 0;
  p.on('error', (e) => {
    if (ENTITY.test(e.message)) scan.flags.add('htmlEntity');
    else if (!CONTROL.test(e.message)) throw NOTHING; // 본문 안의 DOCTYPE도 여기로 온다
  });
  p.on('opentag', (t) => {
    const name = t.name;
    const attrs = t.attributes;
    if (++depth === 1) return; // 우리가 씌운 껍데기
    scan.depth = Math.max(scan.depth, depth - 1);
    scan.elements.set(name, (scan.elements.get(name) ?? 0) + 1);
    if (MACROS.has(name)) {
      const key = attrs['ac:name'] ?? '';
      const m = scan.macros.get(key) ?? { count: 0, withBody: 0, params: new Set<string>() };
      m.count++;
      scan.macros.set(key, m);
      open.push(m);
      if (name === 'ac:macro') scan.flags.add('oldMacro');
    } else open.push(null);
    const macro = open.at(-2);
    if (macro && MACRO_BODIES.has(name)) macro.withBody++;
    if (macro && name === 'ac:parameter') macro.params.add(attrs['ac:name'] ?? '');
    const style = attrs.style ?? '';
    if (/(^|[;\s])color\s*:/i.test(style)) scan.flags.add('color');
    if (/background(-color)?\s*:/i.test(style) || attrs['data-highlight-colour']) scan.flags.add('background');
    if (/text-align\s*:/i.test(style)) scan.flags.add('align');
    if (attrs['ri:account-id']) scan.flags.add('cloudUser');
    if (name === 'ri:url') scan.flags.add('externalImage');
  });
  p.on('closetag', () => {
    depth--;
    open.pop();
  });
  const restored = restoreCdata(body);
  if (restored.length !== body.length) scan.flags.add('splitCdata');
  try {
    p.write('<body>').write(restored).write('</body>').close();
  } catch (e) {
    if (e !== NOTHING) throw e;
    scan.error = true;
  }
  return scan;
}
