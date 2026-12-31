import { SaxesParser } from 'saxes';
import { HTML_ENTITIES } from './html-entities';
import { restoreCdata } from './storage-format';

export type XmlElement = { name: string; attrs: Record<string, string>; children: XmlNode[] };
export type XmlNode = string | XmlElement;

export type TreeFailure = 'broken' | 'depth' | 'nodes' | 'bytes';
export type BodyTree = { ok: true; root: XmlElement; removedChars: number } | { ok: false; reason: TreeFailure };

/**
 * 읽을 양의 상한 (P26_설계서_Import E.3). 겹침을 여기서 막으므로 뒤의 변환은 나무를 따라 내려가도 된다. 우리 문서가 받는 깊이는 64지만 `span`처럼 노드가 되지 않는
 * 껍데기가 그 위에 더 겹칠 수 있다
 */
export const BODY_LIMITS = { maxChars: 16 * 1024 * 1024, maxDepth: 256, maxElements: 500_000 } as const;

/** PostgreSQL의 글과 JSON이 받지 않거나 XML에 있을 수 없는 글자 — 짝 없는 대리 부호(`Cs`)는 파서가 다음 글자까지 삼킨다 */
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|\p{Cs}/gu;
/** 글자 하나의 문제라 이어 읽는 오류 — 모르는 개체는 적힌 그대로 글자로 남는다 */
const SOFT = /(undefined entity\.|malformed character entity\.|disallowed character in entity name\.)$/;

class Stop extends Error {
  constructor(readonly reason: TreeFailure) {
    super(reason);
  }
}

/** 저장 형식의 본문 하나를 나무로 읽는다. 던지지 않고 까닭을 돌려준다 */
export function parseBody(body: string): BodyTree {
  if (body.length > BODY_LIMITS.maxChars) return { ok: false, reason: 'bytes' };
  let removedChars = 0;
  const clean = body.replace(BAD_CHARS, () => {
    removedChars++;
    return '';
  });
  // 이름표(ac:·ri:)가 선언되지 않은 채 나오므로 이름표 처리를 끈다 (E.2 실측)
  const p = new SaxesParser({ xmlns: false });
  p.ENTITIES = HTML_ENTITIES;
  const root: XmlElement = { name: 'body', attrs: {}, children: [] };
  const open: XmlElement[] = [];
  let elements = 0;
  p.on('error', (e) => {
    if (!SOFT.test(e.message)) throw new Stop('broken'); // 본문 안의 DOCTYPE도 여기로 온다
  });
  p.on('opentag', (t) => {
    const parent = open.at(-1);
    if (!parent) {
      open.push(root); // 우리가 씌운 껍데기
      return;
    }
    if (++elements > BODY_LIMITS.maxElements) throw new Stop('nodes');
    if (open.length > BODY_LIMITS.maxDepth) throw new Stop('depth');
    const el: XmlElement = { name: t.name, attrs: t.attributes, children: [] };
    parent.children.push(el);
    open.push(el);
  });
  p.on('closetag', () => void open.pop());
  const text = (s: string): void => void open.at(-1)?.children.push(s);
  p.on('text', text);
  p.on('cdata', text);
  try {
    p.write('<body>').write(restoreCdata(clean)).write('</body>').close();
  } catch (e) {
    if (e instanceof Stop) return { ok: false, reason: e.reason };
    throw e;
  }
  return { ok: true, root, removedChars };
}

export const isElement = (n: XmlNode): n is XmlElement => typeof n !== 'string';
export const childOf = (el: XmlElement, ...names: string[]): XmlElement | undefined => el.children.find((c): c is XmlElement => isElement(c) && names.includes(c.name));

/** 안의 글자만 — `br`은 줄바꿈이다 */
export function textOf(node: XmlNode): string {
  if (!isElement(node)) return node;
  return node.name === 'br' ? '\n' : node.children.map(textOf).join('');
}

/** 안쪽 어디에 있든 처음 나오는 것 */
export function findDeep(el: XmlElement, match: (e: XmlElement) => boolean): XmlElement | undefined {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    const found = match(c) ? c : findDeep(c, match);
    if (found) return found;
  }
  return undefined;
}
