import { describe, expect, it } from 'vitest';
import { RESTRICTION_CASES } from '../sample/restriction-cases';
import { entitiesXml, exportFiles, object, type ExportSpec } from '../sample/synthetic-export';
import { EntitiesReader } from './entities';
import { Inventory, keepText, type InventoryResult } from './inventory';
import { renderReport } from './report';

/** 파일을 거치지 않고 두 번 읽는다 — 명령(`inspect-export.ts`)과 같은 차례다 */
function take(spec: ExportSpec): InventoryResult {
  const inv = new Inventory();
  const xml = entitiesXml(spec);
  for (const f of exportFiles(spec)) inv.addFile(f.name, f.data.length);
  const pass = (n: 1 | 2): void => {
    const r = new EntitiesReader({ onObject: (o) => (n === 1 ? inv.addObject(o) : inv.addBody(o)), keepText: (c, f) => keepText(n, c, f) });
    r.write(xml);
    r.end();
    if (n === 1) inv.index(r.softErrors);
  };
  pass(1);
  pass(2);
  const d = exportFiles(spec).find((f) => f.name === 'exportDescriptor.properties');
  inv.addDescriptor(d ? String(d.data) : null);
  return inv.result();
}

describe('제한이 빠짐없이 들어 있는가 (P26 C.3 — H-4)', () => {
  it.each(RESTRICTION_CASES)('$name', ({ spec, expect: want }) => {
    const r = take(spec).restrictions;
    expect({ verdict: r.verdict, view: r.view, edit: r.edit, inherited: r.inherited }).toEqual(want);
  });

  it('지난 판·초안·휴지통의 제한은 따로 센다', () => {
    const c = RESTRICTION_CASES.find((x) => x.name.startsWith('지난 판'))!;
    expect(take(c.spec).restrictions).toMatchObject({ onOther: 3, sets: 3 });
  });

  it('대상의 종류를 센다 — 사람·그룹·적히지 않음', () => {
    const r = take({ contents: [{ id: 1, restrictions: [{ type: 'View', subjects: [{ user: 'user-1' }, { group: 'a' }, { group: 'b' }, { userName: 'x' }] }] }] }).restrictions;
    expect(r.subjects).toEqual({ user: 1, userName: 1, group: 2, none: 0 });
    expect(r.distinctGroups).toBe(2);
    expect(r.distinctUsers).toBe(2);
  });

  it('양쪽이 서로 다른 페이지를 말하면 이어지지 않은 것으로 센다', () => {
    const extra =
      object('ContentPermissionSet', 50, '<property name="type">View</property><property name="owningContent" class="Page"><id name="id">2</id></property>') +
      object('ContentPermission', 51, '<property name="type">Edit</property><property name="groupName">g</property><property name="owningSet" class="ContentPermissionSet"><id name="id">50</id></property>');
    const r = take({ contents: [{ id: 1, danglingSet: 50 }, { id: 2 }], extra }).restrictions;
    expect(r.verdict).toBe('broken');
    expect(r.problems).toMatchObject({ ownerConflict: 1, typeMismatch: 1 });
    // 어느 쪽이 맞는지 모르면 둘 다 가려진 것으로 센다
    expect(r.view).toBe(2);
  });

  it('줄이 같은 묶음을 두 번 말해도 한 번만 센다', () => {
    expect(take({ contents: [{ id: 1, restrictions: [{ type: 'View', subjects: [{ group: 'g' }] }] }] }).restrictions).toMatchObject({ sets: 1, lines: 1 });
  });

  it('부모가 돌고 돌아도 멈춘다', () => {
    const r = take({ contents: [{ id: 1, parent: 2, restrictions: [{ type: 'View', subjects: [{ group: 'g' }] }] }, { id: 2, parent: 1 }] });
    expect(r.restrictions.inherited).toBe(1);
    expect(r.tree.cycles).toBe(2);
  });

  it('쪽 번호로 물으면 그 쪽만 답한다', () => {
    const inv = take({
      contents: [{ id: 1, restrictions: [{ type: 'View', subjects: [{ user: 'user-1' }, { group: 'g' }] }] }, { id: 2, parent: 1, restrictions: [{ type: 'Edit', subjects: [{ group: 'g' }] }] }, { id: 3, status: 'draft' }],
    });
    expect(inv.page('1')).toEqual({ id: '1', found: 'current', view: { users: 1, groups: 1 }, edit: null, inherited: false });
    expect(inv.page('2')).toEqual({ id: '2', found: 'current', view: null, edit: { users: 0, groups: 1 }, inherited: true });
    expect(inv.page('3').found).toBe('other');
    expect(inv.page('4').found).toBe('missing');
  });
});

describe('무엇이 몇 개인가', () => {
  it('지금 판만 지금 판으로 센다', () => {
    const r = take({
      contents: [
        { id: 1 },
        { id: 2, originalOf: 1 },
        { id: 3, status: 'draft' },
        { id: 4, status: 'deleted' },
        { id: 5, status: null },
        { id: 6, cls: 'BlogPost' },
        { id: 7, cls: 'Comment', container: 1 },
        { id: 8, cls: 'Comment', container: 1, props: { resolved: 'x' } },
        { id: 9, props: { originalVersionId: '1' } },
      ],
    });
    expect(r.current).toMatchObject({ Page: 1, BlogPost: 1, Comment: 2 });
    expect(r.states.get('Page')).toEqual(new Map([['current', 1], ['current (지난 판)', 2], ['draft', 1], ['deleted', 1], ['(상태 없음)', 1]]));
  });

  it('깊이·긴 제목·부모를 잃은 쪽', () => {
    const contents = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, parent: i || undefined }));
    const r = take({ contents: [...contents, { id: 50, parent: 999 }, { id: 51, title: '가'.repeat(301) }] });
    expect(r.tree).toEqual({ maxDepth: 12, tooDeep: 2, lostParent: 1, cycles: 0, longTitle: 1 });
  });

  it('본문은 지금 판만, 저장 형식만 훑는다', () => {
    const r = take({
      contents: [
        { id: 1, body: '<ac:structured-macro ac:name="info" /><ac:structured-macro ac:name="info" />' },
        { id: 2, body: '<ac:structured-macro ac:name="info" />' },
        { id: 3, originalOf: 1, body: '<ac:structured-macro ac:name="old" />' },
        { id: 4, body: '{info}옛 문법{info}', bodyType: 0 },
        { id: 5, body: '<p>깨짐' },
        { id: 6, body: `<p>${'가'.repeat(2_100_000)}</p>` },
      ],
    });
    expect(r.bodies).toMatchObject({ scanned: 4, broken: 1, otherType: 1, overLimit: 1, withoutBody: 0 });
    expect(r.bodies.types).toEqual(new Map([['2', 4], ['0', 1]]));
    expect(r.bodies.macros.get('info')).toMatchObject({ contents: 2, count: 3 });
    expect(r.bodies.macros.has('old')).toBe(false);
  });

  it('첨부를 파일과 맞춘다', () => {
    const r = take({
      contents: [{ id: 1 }],
      attachments: [
        { id: 10, page: 1, name: 'a.png', version: 2 },
        { id: 11, page: 1, name: 'a.png', version: 1, originalOf: 10 },
        { id: 12, page: 1, name: 'b.DOC', fileId: 13 },
        { id: 13, page: 1, name: 'b.doc', originalOf: 12, fileId: null },
        { id: 14, page: 1, name: '이름만', fileId: null },
        { id: 15, page: 1, name: 'big.pdf', bytes: 21 * 1024 * 1024, versionDir: false },
        { id: 16, page: 1, name: 'x.svg', status: 'deleted' },
      ],
    });
    expect(r.attachments).toMatchObject({ current: 4, byOwnId: 2, byPastId: 1, noFile: 1, withVersionDir: 4, tooBig: 1, unexpectedFiles: 0 });
    expect(r.attachments.extensions).toEqual(new Map([['png', 1], ['doc', 1], ['(확장자 없음)', 1], ['pdf', 1]]));
  });

  it('클라우드·전체 내보내기·모르는 파일을 알아본다', () => {
    const r = take({ contents: [{ id: 1, body: '<ri:user ri:account-id="1" />' }], descriptor: 'exportType=all\r\n! 설명\nsource=cloud\nspaceKey=비밀\n이상한줄' });
    expect(r.descriptor).toEqual({ exportType: 'all', source: 'cloud' });
    expect(r.warnings.join('\n')).toMatch(/클라우드/);
    expect(r.warnings.join('\n')).toMatch(/공간 하나/);
  });
});

describe('보고서에는 내용이 없다 (P26 J절)', () => {
  const SECRET = ['비밀제목', 'secretuser', 'secret-group', 'SECRETSPACE', '비밀본문', 'secret-value', '비밀첨부', 'user-key-secret', 'Bad Macro 비밀', '비밀종류', '비밀확장'];
  const spec: ExportSpec = {
    contents: [
      {
        id: 987_654,
        title: '비밀제목',
        body: '<p>비밀본문</p><ac:structured-macro ac:name="Bad Macro 비밀"><ac:parameter ac:name="url">secret-value</ac:parameter></ac:structured-macro><비밀본문요소/>',
        restrictions: [{ type: 'View', subjects: [{ user: 'user-key-secret' }, { group: 'secret-group' }, { userName: 'secretuser' }] }, { type: '비밀종류', subjects: [{ group: 'secret-group' }] }],
      },
      { id: 2, status: '비밀종류' },
      { id: 4, status: '(비밀)' },
    ],
    users: [{ key: 'user-key-secret', name: 'secretuser' }],
    attachments: [{ id: 3, page: 987_654, name: '비밀첨부.비밀확장' }],
    descriptor: 'exportType=space\nspaceKey=SECRETSPACE\n',
    extra: '<object class="비밀종류" package="x"><id name="id">1</id><property name="비밀종류">x</property></object><object class="Label" package="x"><id name="id">9</id><property name="비밀종류">비밀제목</property></object>',
  };

  it('제목·이름·그룹·공간·본문·첨부 이름·쪽 번호가 나오지 않는다', () => {
    const text = renderReport(take(spec), {});
    for (const s of [...SECRET, '987654', '비밀']) expect(text).not.toContain(s);
    expect(text).toContain('(그 밖의 이름)');
  });

  it('물은 쪽 번호만 되돌려 말한다', () => {
    const text = renderReport(take(spec), { pages: ['987654', '1'] });
    expect(text).toMatch(/987654: 보기 제한\(사람 2 · 그룹 1\)/);
    expect(text).toMatch(/\n {2}1: 파일에 없다/);
  });
});

describe('보고서의 판정', () => {
  const linked = RESTRICTION_CASES.find((c) => c.name === '보기와 편집을 함께')!.spec;
  it.each([
    [RESTRICTION_CASES[0]!.spec, {}, /하나도 찾지 못했다/],
    [linked, {}, /서로 이어진다/],
    [linked, { restricted: 1 }, /화면의 1과 같다/],
    [linked, { restricted: 2 }, /화면은 2, 파일은 1/],
    [RESTRICTION_CASES.find((c) => c.expect.verdict === 'broken')!.spec, {}, /이어지지 않는 것/],
  ])('%#', (spec, opts, want) => {
    expect(renderReport(take(spec), opts)).toMatch(want);
  });

  it.each([
    [RESTRICTION_CASES[0]!.spec, {}, true],
    [RESTRICTION_CASES[0]!.spec, { restricted: 0 }, false],
    [linked, {}, false],
    [linked, { restricted: 2 }, true],
    [linked, { pages: ['1'] }, false],
    [linked, { pages: ['9'] }, true],
    [{ contents: [{ id: 1 }, { id: 2, restrictions: [{ type: 'View', subjects: [{ group: 'g' }] }] }] }, { pages: ['1'] }, true],
  ])('사람이 볼 것이 있는가 — %#', (spec, opts, want) => {
    expect(take(spec as ExportSpec).needsLook(opts)).toBe(want);
  });

  it('이름이 아주 많으면 앞의 80가지만 적고 나머지는 수로 말한다', () => {
    const body = Array.from({ length: 90 }, (_, i) => `<ac:structured-macro ac:name="m${i}"/><e${i}/>`).join('');
    const text = renderReport(take({ contents: [{ id: 1, body }], attachments: [{ id: 2, page: 1, name: 'a.홍길동' }, { id: 3, page: 1, name: 'b.가나다' }, { id: 4, page: 1, name: 'c' }] }), {});
    expect(text).toContain('… 그 밖에 10가지');
    expect(text).toContain('… 그 밖에 11가지'); // 요소 90 + ac:structured-macro
    expect(text).toMatch(/받지 않는 확장자: \(그 밖의 이름\) 2 · \(확장자 없음\) 1/);
  });

  it('비어 있는 내보내기도 보고서가 된다', () => {
    const text = renderReport(take({ contents: [], users: [], descriptor: null }), {});
    expect(text).toContain('종류: 알 수 없다');
    expect(text).toMatch(/5\. 매크로.*\n {2}없음/);
  });

  it('지난 판의 번호로 물으면 그렇게 말한다', () => {
    expect(renderReport(take({ contents: [{ id: 1 }, { id: 2, originalOf: 1 }] }), { pages: ['1', '2'] })).toMatch(/1: ★ 제한이 없다\n {2}2: 지금 판이 아니다/);
  });

  it('모든 구획이 한 번에 나온다', () => {
    const text = renderReport(
      take({
        contents: [
          { id: 1, body: '<p style="color:red">x</p><ac:structured-macro ac:name="info"><ac:parameter ac:name="title">t</ac:parameter></ac:structured-macro><ac:structured-macro ac:name="acme"/>' },
          { id: 2, cls: 'Comment', container: 1 },
        ],
        attachments: [{ id: 3, page: 1, name: 'a.exe' }],
        extra:
          object('ContentProperty', 70, '<property name="name">inline-original-selection</property><property name="stringValue">비밀</property>') +
          object('SpacePermission', 71, '<property name="group">g</property>') +
          object('Label', 72, '<property name="namespace">global</property>'),
      }),
      {},
    );
    for (const s of ['1. 파일', '2. 페이지 제한', '3. 글의 수', '4. 본문', '5. 매크로', '6. 첨부', '7. 칸의 이름', 'info', 'title', 'acme', 'exe', '9999-99-99 99:99:99.999', 'inline-original-selection']) expect(text).toContain(s);
    expect(text).not.toContain('비밀');
  });
});
