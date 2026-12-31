import { describe, expect, it } from 'vitest';
import { scanBody } from './storage-format';

describe('scanBody (P26 B.2 · B.3 — 세기만 한다)', () => {
  it('요소와 매크로의 이름·인자 이름·본문 유무를 센다', () => {
    const s = scanBody(
      '<p>가&nbsp;나</p><p>둘</p><ac:structured-macro ac:name="info"><ac:parameter ac:name="title">비밀</ac:parameter><ac:rich-text-body><p>안</p>' +
        '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">sql</ac:parameter><ac:plain-text-body><![CDATA[a]] >b]]></ac:plain-text-body></ac:structured-macro>' +
        '</ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="toc" />',
    );
    expect(s.error).toBe(false);
    expect(s.elements.get('p')).toBe(3);
    expect(s.macros.get('info')).toEqual({ count: 1, withBody: 1, params: new Set(['title']) });
    expect(s.macros.get('code')).toEqual({ count: 1, withBody: 1, params: new Set(['language']) });
    expect(s.macros.get('toc')).toEqual({ count: 1, withBody: 0, params: new Set() });
    expect(s.flags).toEqual(new Set(['htmlEntity', 'splitCdata']));
    expect(JSON.stringify([...s.elements, ...s.macros])).not.toContain('비밀');
  });

  it.each([
    ['글자색', '<span style="color: rgb(1,2,3);">x</span>', 'color'],
    ['바탕색', '<td style="background-color: red">x</td>', 'background'],
    ['칸 바탕색', '<td data-highlight-colour="#ff0000">x</td>', 'background'],
    ['정렬', '<p style="text-align: center;">x</p>', 'align'],
    ['클라우드의 사용자 표시', '<ac:link><ri:user ri:account-id="1" /></ac:link>', 'cloudUser'],
    ['바깥 그림', '<ac:image><ri:url ri:value="http://x.example" /></ac:image>', 'externalImage'],
    ['옛 매크로 모양', '<ac:macro ac:name="info"><ac:rich-text-body>x</ac:rich-text-body></ac:macro>', 'oldMacro'],
  ])('%s을 알아본다', (_n, body, flag) => {
    expect([...scanBody(body).flags]).toEqual([flag]);
  });

  it('바탕색만 있으면 글자색으로 세지 않는다', () => {
    expect(scanBody('<td style="background-color: red">x</td>').flags.has('color')).toBe(false);
  });

  it.each([['닫히지 않음', '<p>x'], ['엇갈림', '<p><b>x</p></b>'], ['DOCTYPE', '<!DOCTYPE a [<!ENTITY x "y">]><p/>']])('깨진 본문은 표시하고 던지지 않는다 — %s', (_n, body) => {
    expect(scanBody(body).error).toBe(true);
  });

  it('껍데기를 닫아 빠져나가는 본문도 깨진 것이다', () => {
    expect(scanBody('</body><p>x</p><body>').error).toBe(true);
  });

  it('가장 깊은 겹침을 센다', () => {
    expect(scanBody('<ul><li><ul><li>x</li></ul></li></ul>').depth).toBe(4);
    expect(scanBody('').depth).toBe(0);
  });

  it('이름이 없는 매크로와 매크로 밖의 인자도 세고 지나간다', () => {
    const s = scanBody('<ac:structured-macro /><ac:parameter ac:name="x">1</ac:parameter><ac:structured-macro ac:name="toc"><ac:parameter>1</ac:parameter></ac:structured-macro>');
    expect(s.macros.get('')).toEqual({ count: 1, withBody: 0, params: new Set() });
    expect(s.macros.get('toc')!.params).toEqual(new Set(['']));
  });
});
