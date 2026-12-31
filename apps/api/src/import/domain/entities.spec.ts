import { describe, expect, it } from 'vitest';
import { EntitiesReader, ExportFormatError, type EntityObject } from './entities';

function read(xml: string, chunk = xml.length, keep: (c: string, p: string) => boolean = () => true, maxText?: number) {
  const out: EntityObject[] = [];
  const r = new EntitiesReader({ onObject: (o) => out.push(o), keepText: keep, maxTextChars: maxText });
  for (let i = 0; i < xml.length; i += chunk) r.write(xml.slice(i, i + chunk));
  r.end();
  return { out, soft: r.softErrors };
}
const wrap = (inner: string): string => `<?xml version="1.0" encoding="UTF-8"?><hibernate-generic>${inner}</hibernate-generic>`;
const PAGE = `<object class="Page" package="p"><id name="id">7</id><property name="title"><![CDATA[가나]] >다]]></property>
<property name="parent" class="Page" package="p"><id name="id">3</id></property><property name="version">2</property>
<property name="creator" class="ConfluenceUserImpl" package="p"><id name="key"><![CDATA[abc]]></id></property>
<collection name="bodyContents" class="java.util.Collection"><element class="BodyContent" package="p"><id name="id">8</id></element><element class="BodyContent" package="p"><id name="id">9</id></element></collection></object>`;

describe('EntitiesReader (P26 B.1)', () => {
  it.each([1, 7, 100_000])('객체의 글·가리킴·목록을 읽는다 — %i자씩 끊어도 같다', (chunk) => {
    const [o] = read(wrap(PAGE), chunk).out;
    expect(o).toMatchObject({ class: 'Page', id: '7' });
    expect(o!.props.get('title')).toBe('가나]] >다');
    expect(o!.props.get('version')).toBe('2');
    expect(o!.refs.get('parent')).toEqual({ class: 'Page', id: '3' });
    expect(o!.refs.get('creator')).toEqual({ class: 'ConfluenceUserImpl', id: 'abc' });
    expect(o!.lists.get('bodyContents')!.map((r) => r.id)).toEqual(['8', '9']);
  });

  it('남기지 않는 글은 이름만 남는다 — 본문을 메모리에 쌓지 않는다', () => {
    const [o] = read(wrap(PAGE), 50, (_c, p) => p !== 'title').out;
    expect(o!.props.has('title')).toBe(false);
    expect([...o!.fields]).toEqual(['title', 'parent', 'version', 'creator', 'bodyContents']);
  });

  it('제어 문자와 모르는 개체는 세고 이어 읽는다', () => {
    const { out, soft } = read(wrap('<object class="A"><id name="id">1</id><property name="t">a\u0001&nbsp;</property></object>'));
    expect(out).toHaveLength(1);
    expect(soft).toBe(2);
  });

  it.each([
    ['끝이 잘렸다', '<hibernate-generic><object class="Page"><id name="id">1</id>', 'truncated'],
    ['비었다', '', 'truncated'],
    ['닫는 이름이 다르다', wrap('<object class="A"></property></object>'), 'malformed'],
    ['뿌리가 다르다', '<html></html>', 'root'],
    ['안쪽 선언이 있는 DOCTYPE', `<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]>${wrap('')}`, 'doctype'],
  ])('%s → 멈춘다', (_n, xml, code) => {
    let err: unknown;
    try {
      read(xml);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ExportFormatError);
    expect((err as ExportFormatError).code).toBe(code);
  });

  it('안쪽 선언이 없는 DOCTYPE은 받는다', () => {
    expect(read('<!DOCTYPE hibernate-generic><hibernate-generic></hibernate-generic>').out).toEqual([]);
  });

  it('한 덩어리의 글이 상한을 넘으면 멈춘다', () => {
    expect(() => read(wrap(`<object class="A"><property name="b">${'x'.repeat(500)}</property></object>`), 20, () => true, 100)).toThrow(/한 덩어리/);
  });

  it('오류 문장에 내용을 싣지 않는다', () => {
    try {
      read(wrap('<object class="A"><비밀제목></object>'));
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain('비밀제목');
    }
  });

  it('아는 자리가 아닌 요소와 값만 든 목록은 지나친다', () => {
    const { out } = read(wrap('<object class="A"><id name="id">1</id><weird><id name="id">5</id></weird><collection name="c"><element>x</element></collection></object><other/>'));
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe('1');
    expect(out[0]!.lists.get('c')).toEqual([]);
  });
});
