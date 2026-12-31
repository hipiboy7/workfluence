import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_NODES, extractText, imageSrcOf, validateDocument, type DocNode } from '@workfluence/shared';
import { describe, expect, it } from 'vitest';
import { extractMentions } from '../../notifications/domain/mention';
import { convertBody, failedBody, type BodyLookup, type FileTarget, type PageTarget } from './convert-body';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PAGES: Record<string, PageTarget> = {
  안내: { kind: 'page', id: id(1), title: '안내', hidden: false },
  인사: { kind: 'page', id: id(2), title: '인사 비밀', hidden: true },
  'OPS/안내': { kind: 'page', id: id(3), title: '운영 안내', hidden: false },
};
const FILES: Record<string, FileTarget> = {
  '그림.png': { kind: 'file', id: id(11), name: '그림.png', image: true, hidden: false },
  '표.xlsx': { kind: 'file', id: id(12), name: '표.xlsx', image: false, hidden: false },
  '급여.xlsx': { kind: 'file', id: id(13), name: '급여.xlsx', image: false, hidden: true },
  '구성도.png': { kind: 'file', id: id(14), name: '구성도.png', image: true, hidden: false },
  '안내/표.xlsx': { kind: 'file', id: id(15), name: '표.xlsx', image: false, hidden: false },
};
const lookup: BodyLookup = {
  page: (r) => ('contentId' in r ? (r.contentId === '77' ? PAGES['안내']! : null) : (PAGES[r.space ? `${r.space}/${r.title}` : r.title] ?? null)),
  file: (name, page) => FILES[page && 'title' in page ? `${page.title}/${name}` : name] ?? null,
  user: (r) => (r.key === 'k1' || r.name === 'hong' ? { username: 'hong' } : r.key === 'k2' ? { name: '김퇴사' } : r.key === 'k3' ? { name: '@admin' } : null),
  address: (href) => (/pageId=1\b/.test(href) ? PAGES['안내']! : /\/download\/.*그림/.test(href) ? FILES['그림.png']! : null),
};
const convert = (body: string) => convertBody(body, lookup);
/** 변환 결과의 블록. 늘 정본 검증을 지난다 */
const blocks = (body: string): DocNode[] => {
  const r = convert(body);
  expect(r.ok).toBe(true);
  expect(validateDocument(r.doc)).toEqual({ ok: true });
  return r.doc.content!;
};
const t = (text: string, ...marks: (string | [string, object])[]): DocNode => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : { type: m[0], attrs: { ...m[1] } })) } : {}),
});
const p = (...content: (DocNode | string)[]): DocNode => ({ type: 'paragraph', ...(content.length ? { content: content.map((c) => (typeof c === 'string' ? t(c) : c)) } : {}) });
const n = (type: string, attrs: object | null, ...content: DocNode[]): DocNode => ({ type, ...(attrs ? { attrs: { ...attrs } } : {}), ...(content.length ? { content } : {}) });
const link = (href: string): [string, object] => ['link', { href }];
const br: DocNode = { type: 'hardBreak' };
const macro = (name: string, inner = ''): string => `<ac:structured-macro ac:name="${name}">${inner}</ac:structured-macro>`;
const param = (name: string, value: string): string => `<ac:parameter ac:name="${name}">${value}</ac:parameter>`;
const rich = (inner: string): string => `<ac:rich-text-body>${inner}</ac:rich-text-body>`;
const plain = (inner: string): string => `<ac:plain-text-body><![CDATA[${inner}]] ></ac:plain-text-body>`;
const box = (text: string): DocNode => n('callout', { kind: 'warning' }, p(text));

describe('글자와 구역 (P26 B.2)', () => {
  it.each<[string, string, DocNode[]]>([
    ['제목과 문단', '<h2>제목</h2><p>글</p>', [n('heading', { level: 2 }, t('제목')), p('글')]],
    ['줄바꿈 — 끝의 하나는 화면에 없던 것이다', '<p>가<br/>나<br/></p>', [p('가', br, '나')]],
    ['가로줄', '<p>가</p><hr/><p>나</p>', [p('가'), n('horizontalRule', null), p('나')]],
    ['인용', '<blockquote><p>가</p></blockquote>', [n('blockquote', null, p('가'))]],
    ['빈 인용은 만들지 않는다', '<p>가</p><blockquote> </blockquote>', [p('가')]],
    ['pre', '<pre>a\n  b<br/>c</pre>', [n('codeBlock', null, t('a\n  b\nc'))]],
    ['빈 pre', '<p>가</p><pre></pre>', [p('가')]],
    ['껍데기 없는 글', '가<b>나</b>', [p('가', t('나', 'bold'))]],
    ['빈칸을 줄인다', '<p>  가\n   나 <b> 다</b>\n</p>', [p('가 나 ', t('다', 'bold'))]],
    ['nbsp는 빈칸이다', '<p>가&nbsp;&nbsp;나&mdash;</p>', [p('가  나—')]],
    ['띄운 줄', '<p>가</p><p>&nbsp;</p><p><br/></p><p>나</p>', [p('가'), p(), p(), p('나')]],
    ['편집기가 커서 자리로 둔 빈 문단', '<p>가</p><p class="auto-cursor-target"><br/></p>', [p('가')]],
    ['빈 제목', '<h1> </h1><p>가</p>', [p('가')]],
    ['제목 속의 그림은 뒤로', '<h1>가<ac:image><ri:attachment ri:filename="그림.png"/></ac:image></h1>', [n('heading', { level: 1 }, t('가')), n('image', { src: imageSrcOf(id(11)) })]],
    ['구역 나누는 껍데기', '<div>가<div>나</div>다</div><dl><dt>라</dt><dd>마</dd></dl>', [p('가'), p('나'), p('다'), p('라'), p('마')]],
    ['빈 본문', '', [p()]],
    ['다단은 위에서 아래로', '<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell><p>왼</p></ac:layout-cell><ac:layout-cell><p>오</p></ac:layout-cell></ac:layout-section></ac:layout>', [p('왼'), p('오')]],
    ['틀의 안내 글은 버린다', '<p>가<ac:placeholder>적으세요</ac:placeholder></p><style>p{}</style>', [p('가')]],
    ['인라인 댓글 자리는 글만', '<p>가<ac:inline-comment-marker ac:ref="x">나</ac:inline-comment-marker></p>', [p('가나')]],
    ['날짜', '<p><time datetime="2024-03-02"/> 회의 <time datetime="다음 주"/><time/></p>', [p('2024-03-02 회의 다음 주')]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });

  it.each<[string, DocNode]>([
    ['<strong>가</strong>', t('가', 'bold')],
    ['<b>가</b>', t('가', 'bold')],
    ['<em>가</em>', t('가', 'italic')],
    ['<i>가</i>', t('가', 'italic')],
    ['<u>가</u>', t('가', 'underline')],
    ['<s>가</s>', t('가', 'strike')],
    ['<del>가</del>', t('가', 'strike')],
    ['<span style="text-decoration: line-through;">가</span>', t('가', 'strike')],
    ['<code>가</code>', t('가', 'code')],
    ['<tt>가</tt>', t('가', 'code')],
    ['<em><strong>가</strong></em>', t('가', 'bold', 'italic')],
    ['<b><strong>가</strong></b>', t('가', 'bold')],
    // 편집기의 코드 서식은 다른 서식과 함께 있지 못한다
    ['<b><code>가</code></b>', t('가', 'code')],
    ['<a href="https://x.example"><code>가</code></a>', t('가', link('https://x.example'))],
    ['<sub>가</sub>', t('가')],
  ])('서식 %s', (body, want) => {
    expect(blocks(`<p>${body}</p>`)).toEqual([p(want)]);
  });

  it('버린 꾸밈과 모르는 요소를 센다', () => {
    const { notes } = convert(
      '<p style="text-align: center; color: red">가</p><span style="background-color: red">나</span><sup>2</sup><font>다</font><table><colgroup><col style="width: 10px"/></colgroup><tbody><tr><td data-highlight-colour="red">라</td></tr></tbody></table>' +
        '<ac:image ac:width="10"><ri:attachment ri:filename="그림.png"/></ac:image><ac:layout-section><ac:layout-cell>1</ac:layout-cell><ac:layout-cell>2</ac:layout-cell></ac:layout-section><kbd>마</kbd><kbd>바</kbd>',
    );
    expect(Object.fromEntries(notes.dropped)).toEqual({ align: 1, color: 1, background: 2, font: 2, colWidth: 1, imageSize: 1, columns: 1 });
    expect(Object.fromEntries(notes.elements)).toEqual({ kbd: 2 });
  });
});

describe('목록과 할 일 (P26 B.2)', () => {
  it.each<[string, string, DocNode[]]>([
    ['글머리 · 겹침', '<ul><li>가<ul><li><p>나</p></li></ul></li></ul>', [n('bulletList', null, n('listItem', null, p('가'), n('bulletList', null, n('listItem', null, p('나')))))]],
    ['번호와 시작', '<ol start="3"><li>가</li></ol>', [n('orderedList', { start: 3 }, n('listItem', null, p('가')))]],
    ['이상한 시작', '<ol start="x"><li>가</li></ol>', [n('orderedList', null, n('listItem', null, p('가')))]],
    ['첫 자식이 문단이 아니면 빈 문단을 앞에', '<ul><li><h2>가</h2></li><li/></ul>', [n('bulletList', null, n('listItem', null, p(), n('heading', { level: 2 }, t('가'))), n('listItem', null, p()))]],
    ['목록 바로 아래의 목록은 앞 항목으로', '<ul><li>가</li><ul><li>나</li></ul></ul>', [n('bulletList', null, n('listItem', null, p('가'), n('bulletList', null, n('listItem', null, p('나')))))]],
    ['항목 없이 시작한 글', '<ul> 가 </ul>', [n('bulletList', null, n('listItem', null, p('가')))]],
    ['빈 목록', '<p>가</p><ul> </ul>', [p('가')]],
    [
      '할 일',
      '<ac:task-list>\n<ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body><span class="placeholder-inline-tasks">가 <ac:link><ri:user ri:userkey="k1"/></ac:link> <time datetime="2024-03-02"/></span></ac:task-body></ac:task>' +
        '<ac:task><ac:task-status>incomplete</ac:task-status><ac:task-body>나<ac:task-list><ac:task><ac:task-body>다</ac:task-body></ac:task></ac:task-list></ac:task-body></ac:task><ac:task/></ac:task-list>',
      [
        n(
          'taskList',
          null,
          n('taskItem', { checked: true }, p('가 @hong 2024-03-02')),
          n('taskItem', { checked: false }, p('나'), n('taskList', null, n('taskItem', { checked: false }, p('다')))),
          n('taskItem', { checked: false }, p()),
        ),
      ],
    ],
    ['빈 할 일 목록', '<p>가</p><ac:task-list/>', [p('가')]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });
});

describe('표 (P26 B.2)', () => {
  const td = (...c: DocNode[]): DocNode => n('tableCell', null, ...c);
  const row = (...c: DocNode[]): DocNode => n('tableRow', null, ...c);

  it.each<[string, string, DocNode[]]>([
    ['머리 칸 · 빈 칸 · 표 제목', '<table><caption>제목</caption><thead><tr><th>가</th></tr></thead><tbody><tr><td/></tr></tbody></table>', [p('제목'), n('table', null, row(n('tableHeader', null, p('가'))), row(td(p())))]],
    ['칸 정렬은 옮긴다', '<table><tr><td style="text-align: right;">1</td><td style="text-align: justify">2</td></tr></table>', [n('table', null, row(n('tableCell', { align: 'right' }, p('1')), td(p('2'))))]],
    ['모자란 칸을 채운다 — 비워 두면 처음 고친 사람의 판에 편집기의 표 고침이 섞인다', '<table><tr><td>1</td><td>2</td><td>3</td></tr><tr><td>4</td></tr></table>', [n('table', null, row(td(p('1')), td(p('2')), td(p('3'))), row(td(p('4')), n('tableCell', { colspan: 2 }, p())))]],
    ['표 밖으로 나가는 합침은 줄인다', '<table><tr><td rowspan="9">1</td><td>2</td></tr><tr><td>3</td></tr></table>', [n('table', null, row(n('tableCell', { rowspan: 2 }, p('1')), td(p('2'))), row(td(p('3'))))]],
    ['위에서 내려온 칸과 겹치는 합침은 줄인다', '<table><tr><td>1</td><td rowspan="2">2</td></tr><tr><td colspan="2">3</td></tr></table>', [n('table', null, row(td(p('1')), n('tableCell', { rowspan: 2 }, p('2'))), row(td(p('3'))))]],
    ['칸이 없는 표', '<p>가</p><table><tbody><tr/></tbody></table>', [p('가')]],
    ['표 안에 섞인 다른 것은 표 뒤로', '<table><tr><td>1</td></tr><p>가</p></table>', [n('table', null, row(td(p('1')))), p('가')]],
    ['칸 속의 표', '<table><tr><td><div class="content-wrapper"><table><tr><td>1</td></tr></table></div></td></tr></table>', [n('table', null, row(td(n('table', null, row(td(p('1')))))))]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });

  it.each([['5000', 1000], ['0', undefined], ['-3', undefined], ['2.5', 2], ['x', undefined]])('colspan=%s → %s', (raw, want) => {
    const cell = blocks(`<table><tr><td colspan="${raw}">1</td></tr></table>`)[0]!.content![0]!.content![0]!;
    expect(cell.attrs?.colspan).toBe(want);
  });

  it('열이 너무 많은 표는 채우지 않고 그대로 둔다', () => {
    const [table] = blocks(`<table><tr><td colspan="1000">1</td><td>2</td></tr><tr><td>3</td></tr></table>`);
    expect(table!.content![1]!.content).toHaveLength(1);
  });
});

describe('링크 (P26 B.2)', () => {
  const page = (attrs: string, inner = ''): string => `<p><ac:link${attrs}>${inner}</ac:link></p>`;
  const ri = (title: string, space = ''): string => `<ri:page ri:content-title="${title}"${space ? ` ri:space-key="${space}"` : ''}/>`;
  const word = (s: string): string => `<ac:plain-text-link-body><![CDATA[${s}]] ></ac:plain-text-link-body>`;

  it.each<[string, string, DocNode[]]>([
    ['http', '<p><a href=" https://x.example/a\n">가</a></p>', [p(t('가', link('https://x.example/a')))]],
    ['앵커', '<p><a href="#a">가</a></p>', [p(t('가', link('#a')))]],
    ['옛 페이지 주소', '<p><a href="/pages/viewpage.action?pageId=1">가</a></p>', [p(t('가', link(`/pages/${id(1)}`)))]],
    ['옛 위키 안의 경로 — 새 위키의 다른 화면을 가리키게 두지 않는다', '<p><a href="/admin/users">가</a></p>', [p('가')]],
    ['메일 주소', '<p><a href="mailto:kim@x.example?subject=1">김</a> <a href="mailto:lee@x.example">lee@x.example</a></p>', [p('김 (kim@x.example) lee@x.example')]],
    ['공유 폴더', '<p><a href="file://srv/a">자료</a><a href="\\\\srv\\b"/></p>', [p('자료 (file://srv/a)\\\\srv\\b')]],
    ['스크립트', '<p><a href="javascript:alert(1)">가</a><a href="//x.example">나</a></p>', [p('가나')]],
    ['href가 없는 a', '<p><a name="x">가</a></p>', [p('가')]],
    ['그림만 든 링크', '<p><a href="https://x.example"><ac:image><ri:attachment ri:filename="그림.png"/></ac:image></a></p>', [n('image', { src: imageSrcOf(id(11)) }), p(t('https://x.example', link('https://x.example')))]],
    ['링크 안의 링크는 바깥 것만', '<p><a href="https://x.example">가<a href="mailto:a@b">나</a></a></p>', [p(t('가나', link('https://x.example')))]],
    ['빈 링크', '<p>가<a href="https://x.example"><br/></a></p>', [p('가')]],
    ['제목으로', page('', ri('안내') + word('여기')), [p(t('여기', link(`/pages/${id(1)}`)))]],
    ['다른 공간', page('', ri('안내', 'OPS')), [p(t('운영 안내', link(`/pages/${id(3)}`)))]],
    ['번호로', page('', '<ri:content-entity ri:content-id="77"/>'), [p(t('안내', link(`/pages/${id(1)}`)))]],
    ['서식이 든 글', page('', `${ri('안내')}<ac:link-body>가<b>나</b></ac:link-body>`), [p(t('가', link(`/pages/${id(1)}`)), t('나', 'bold', link(`/pages/${id(1)}`)))]],
    ['글이 없고 볼 수 없는 사람이 있는 페이지 — 제목을 적지 않는다', page('', ri('인사')), [p(t('제한된 페이지', link(`/pages/${id(2)}`)))]],
    ['찾지 못함', page('', ri('없음') + word('여기')), [p('여기')]],
    ['찾지 못하고 글도 없음', page('', ri('없음')), [p('없음')]],
    ['앵커만 — 이 페이지 안이다', page(' ac:anchor="a"', word('위로')), [p('위로')]],
    ['앵커만, 글도 없음', page(' ac:anchor="a"'), [p('a')]],
    ['첨부', page('', '<ri:attachment ri:filename="표.xlsx"/>'), [p(t('표.xlsx', link(`/api/attachments/${id(12)}`)))]],
    ['다른 페이지의 첨부', page('', `<ri:attachment ri:filename="표.xlsx">${ri('안내')}</ri:attachment>`), [p(t('표.xlsx', link(`/api/attachments/${id(15)}`)))]],
    ['볼 수 없는 사람이 있는 첨부', page('', '<ri:attachment ri:filename="급여.xlsx"/>'), [p(t('제한된 페이지의 파일', link(`/api/attachments/${id(13)}`)))]],
    ['없는 첨부', page('', '<ri:attachment ri:filename="x.vsd"/>'), [p('옮기지 못한 파일: x.vsd')]],
    ['없는 첨부 — 글이 있음', page('', `<ri:attachment ri:filename="x.vsd"/>${word('도면')}`), [p('도면 (옮기지 못한 파일: x.vsd)')]],
    ['공간', page('', '<ri:space ri:space-key="OPS"/>'), [p('OPS')]],
    ['주소', page('', `<ri:url ri:value="https://x.example"/>${word('가')}`), [p(t('가', link('https://x.example')))]],
    ['단축 링크', page('', '<ri:shortcut ri:key="jira" ri:parameter="AB-1"/>'), [p('AB-1')]],
    ['블로그 글', page('', '<ri:blog-post ri:content-title="안내" ri:posting-day="2023/09/27"/>'), [p(t('안내', link(`/pages/${id(1)}`)))]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });

  it('찾지 못한 대상을 적어 둔다', () => {
    const { notes } = convert(page('', ri('없음', 'OPS')) + page('', '<ri:attachment ri:filename="x.vsd"/>') + '<a href="/x">1</a><a href="javascript:1">2</a>' + page('', '<ri:content-entity ri:content-id="5"/>'));
    expect(notes.lostLinks).toEqual(['OPS:없음', '/x', 'javascript:1', '#5']);
    expect(notes.lostFiles).toEqual(['x.vsd']);
  });

  const user = (attrs: string): string => `<ac:link><ri:user ${attrs}/></ac:link>`;
  it.each([
    ['이은 사람', `<p>${user('ri:userkey="k1"')}님</p>`, '@hong님', ['hong']],
    ['아이디로 적힌 사람', `<p>담당:${user('ri:username="hong"')}</p>`, '담당: @hong', ['hong']],
    ['뒤에 붙은 영문이 아이디로 읽히지 않는다', `<p>${user('ri:userkey="k1"')}abc</p>`, '@hong abc', ['hong']],
    ['잇지 못한 사람은 @ 없이', `<p>${user('ri:userkey="k2"')}</p>`, '김퇴사', []],
    ['이름이 @로 시작해도', `<p>${user('ri:userkey="k3"')}</p>`, 'admin', []],
    ['앞의 글이 @로 끝나도', `<p>@${user('ri:userkey="k3"')}</p>`, '@ admin', []],
    ['모르는 사람', `<p>${user('ri:account-id="5"')}</p>`, '알 수 없는 사용자', []],
  ])('사람 — %s', (_n, body, text, mentions) => {
    const [first] = blocks(body);
    expect(extractText(first!)).toBe(text);
    expect(extractMentions(first!)).toEqual(mentions);
  });

  it('잇지 못한 사람을 센다', () => {
    expect(convert(user('ri:userkey="k2"') + user('ri:userkey="zz"') + user('ri:userkey="k1"')).notes.unlinkedUsers).toBe(2);
  });
});

describe('그림과 그림말 (P26 B.2)', () => {
  const img = (inner: string, attrs = ''): string => `<ac:image${attrs}>${inner}</ac:image>`;
  const file = (name: string): string => `<ri:attachment ri:filename="${name}"/>`;
  const src = imageSrcOf(id(11));

  it.each<[string, string, DocNode[]]>([
    ['글 가운데면 나눈다', `<p>가 ${img(file('그림.png'), ' ac:alt="설명"')} 나</p>`, [p('가'), n('image', { src, alt: '설명' }), p('나')]],
    ['제목 인자와 그림 설명', img(`${file('그림.png')}<ac:caption><p>아래 글</p></ac:caption>`, ' ac:title="t"'), [n('image', { src, alt: 't' }), p('아래 글')]],
    ['그림이 아닌 첨부', img(file('표.xlsx')), [p(t('표.xlsx', link(`/api/attachments/${id(12)}`)))]],
    ['없는 첨부', img(file('x.svg')), [p('옮기지 못한 파일: x.svg')]],
    ['바깥 그림', img('<ri:url ri:value="https://x.example/a.png"/>'), [p(t('[그림: https://x.example/a.png]', link('https://x.example/a.png')))]],
    ['바깥 그림 — 링크로 만들 수 없는 주소', img('<ri:url ri:value="data:image/png;base64,AAAA"/>'), [p('[그림]')]],
    ['옛 위키의 내려받기 주소', img('<ri:url ri:value="https://old.example/download/attachments/1/그림.png"/>'), [n('image', { src })]],
    ['가리키는 것이 없는 그림', `<p>가</p>${img('')}`, [p('가'), p('[그림]')]],
    ['HTML 그림', '<img src="https://x.example/a.png" alt="x"/>', [p(t('[그림: https://x.example/a.png]', link('https://x.example/a.png')))]],
    ['그림말 이름', '<p><ac:emoticon ac:name="tick"/><ac:emoticon ac:name="warning"/><ac:emoticon ac:name="없는것"/><ac:emoticon/></p>', [p('✔⚠(없는것)')]],
    ['그림말 글자', '<p><ac:emoticon ac:name="smile" ac:emoji-fallback="🙂"/><ac:emoticon ac:emoji-shortname=":x:" ac:emoji-fallback=":x:"/></p>', [p('🙂:x:')]],
    ['그림으로 적힌 그림말', `<p>${img('<ri:url ri:value="https://x.example/smile.svg"/>', ' ac:class="emoticon emoticon-smile"')}<img class="emoticon emoticon-cross" src="x"/></p>`, [p('🙂✖')]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });

  it('긴 설명은 글자를 쪼개지 않고 자른다', () => {
    const alt = blocks(img(file('그림.png'), ` ac:alt="${'가'.repeat(299)}🙂"`))[0]!.attrs!.alt as string;
    expect(alt).toBe('가'.repeat(299));
  });
});

describe('매크로 (P26 B.3)', () => {
  it.each<[string, string, DocNode[]]>([
    ['info', macro('info', param('title', '제목') + rich('<p>가</p>')), [n('callout', { kind: 'info' }, p(t('제목', 'bold')), p('가'))]],
    ['tip', macro('tip', rich('가')), [n('callout', { kind: 'tip' }, p('가'))]],
    ['note는 주의', macro('note', rich('가')), [n('callout', { kind: 'warning' }, p('가'))]],
    ['warning은 경고', macro('warning', rich('가')), [n('callout', { kind: 'danger' }, p('가'))]],
    ['panel', macro('panel', param('bgColor', 'red') + rich('가')), [n('callout', { kind: 'info' }, p('가'))]],
    ['빈 상자', `<p>가</p>${macro('info', rich(''))}`, [p('가')]],
    ['옛 모양', '<ac:macro ac:name="info"><ac:rich-text-body>가</ac:rich-text-body></ac:macro>', [n('callout', { kind: 'info' }, p('가'))]],
    ['code', macro('code', param('language', 'SQL') + param('title', '예') + plain('a\r\n\tb')), [p(t('예', 'bold')), n('codeBlock', { language: 'sql' }, t('a\n\tb'))]],
    ['code 속의 CDATA 끝', macro('code', '<ac:plain-text-body><![CDATA[a]]]] ><![CDATA[>b]] ></ac:plain-text-body>'), [n('codeBlock', null, t('a]]>b'))]],
    ['code — 이상한 언어', macro('code', param('language', 'a b"') + plain('x')), [n('codeBlock', null, t('x'))]],
    ['code — 옛 모양의 언어', '<ac:macro ac:name="code"><ac:default-parameter>java</ac:default-parameter><ac:plain-text-body>x</ac:plain-text-body></ac:macro>', [n('codeBlock', { language: 'java' }, t('x'))]],
    ['빈 code', `<p>가</p>${macro('code', plain(''))}`, [p('가')]],
    ['noformat', macro('noformat', plain(' x')), [n('codeBlock', null, t(' x'))]],
    ['toc', `<p>가${macro('toc', param('minLevel', '1'))}나</p>`, [p('가'), n('toc', null), p('나')]],
    ['toc-zone', macro('toc-zone', rich('<h1>가</h1>')), [n('toc', null), n('heading', { level: 1 }, t('가'))]],
    ['expand', macro('expand', param('title', '더 보기') + rich('<p>가</p>')), [p(t('더 보기', 'bold')), p('가')]],
    ['expand — 제목 없음', macro('expand', rich('<p>가</p>')), [p('가')]],
    ['status', `<p>상태 ${macro('status', param('colour', 'Green') + param('title', '완료'))}</p>`, [p('상태 ', t('[완료]', 'bold'))]],
    ['status — 글 없음', `<p>${macro('status', param('colour', 'Green'))}${macro('status')}</p>`, [p(t('[Green]', 'bold'))]],
    ['section·column', macro('section', rich(macro('column', rich('<p>가</p>')) + macro('column', rich('<p>나</p>')))), [p('가'), p('나')]],
    ['excerpt', macro('excerpt', rich('<p>가</p>')), [p('가')]],
    ['view-file', macro('view-file', param('name', '<ri:attachment ri:filename="표.xlsx"/>')), [p(t('표.xlsx', link(`/api/attachments/${id(12)}`)))]],
    ['viewxls — 글로 적힌 이름과 다른 페이지', macro('viewxls', param('name', '표.xlsx') + param('page', `<ac:link><ri:page ri:content-title="안내"/></ac:link>`)), [p(t('표.xlsx', link(`/api/attachments/${id(15)}`)))]],
    ['viewpdf — 이름 없음', macro('viewpdf'), [box('옮기지 못한 매크로: viewpdf')]],
    ['multimedia', macro('multimedia', param('name', 'a.mp4')), [p('옮기지 못한 파일: a.mp4')]],
    ['attachments', macro('attachments'), [p('첨부 파일은 이 페이지의 첨부 목록에서 본다.')]],
    ['gallery', macro('gallery'), [p('첨부 파일은 이 페이지의 첨부 목록에서 본다.')]],
    ['children — 하위의 제목을 적지 않는다', macro('children', param('page', '인사')), [p('하위 페이지는 왼쪽 트리에서 본다.')]],
    ['pagetree', macro('pagetree'), [p('하위 페이지는 왼쪽 트리에서 본다.')]],
    ['include', macro('include', '<ac:parameter ac:name=""><ac:link><ri:page ri:content-title="안내"/></ac:link></ac:parameter>'), [p('내용을 가져오던 페이지: ', t('안내', link(`/pages/${id(1)}`)))]],
    ['include — 볼 수 없는 사람이 있는 페이지', macro('include', '<ac:parameter ac:name=""><ri:page ri:content-title="인사"/></ac:parameter>'), [p('내용을 가져오던 페이지: ', t('제한된 페이지', link(`/pages/${id(2)}`)))]],
    ['include — 옛 모양', '<ac:macro ac:name="include"><ac:default-parameter>OPS:안내</ac:default-parameter></ac:macro>', [p('내용을 가져오던 페이지: ', t('운영 안내', link(`/pages/${id(3)}`)))]],
    ['excerpt-include — 찾지 못함', macro('excerpt-include', param('nopanel', 'true') + '<ac:parameter ac:name="">없음</ac:parameter>'), [p('내용을 가져오던 페이지: 없음')]],
    ['include — 대상이 없음', macro('include'), [box('옮기지 못한 매크로: include')]],
    ['jira', `<p>${macro('jira', param('server', '비밀 서버') + param('key', 'AB-12'))} 처리</p>`, [p('AB-12 처리')]],
    ['jira — 조회식은 적지 않는다', macro('jira', param('jqlQuery', 'project = 비밀')), [box('옮기지 못한 매크로: jira')]],
    ['drawio', macro('drawio', param('diagramName', '구성도')), [n('image', { src: imageSrcOf(id(14)) })]],
    ['gliffy', macro('gliffy', param('name', '구성도')), [n('image', { src: imageSrcOf(id(14)) })]],
    ['drawio — 미리 보기가 없음', macro('drawio', param('diagramName', 'x')), [box('옮기지 못한 매크로: drawio')]],
    ['anchor', `<p>가${macro('anchor', '<ac:parameter ac:name="">a</ac:parameter>')}</p>`, [p('가')]],
    ['모르는 것 — 본문이 있음', macro('사내', rich('<p>가</p>')), [p('가')]],
    ['모르는 것 — 글로 된 본문', macro('plantuml', plain('@startuml')), [n('codeBlock', null, t('@startuml'))]],
    ['모르는 것 — 본문이 없음, 인자를 적지 않는다', macro('sql-query', param('url', 'jdbc:비밀')), [box('옮기지 못한 매크로: sql-query')]],
    ['이름이 없음', '<ac:structured-macro/>', [box('옮기지 못한 매크로: 이름 없음')]],
  ])('%s', (_n, body, want) => {
    expect(blocks(body)).toEqual(want);
  });

  it('바꾸지 못한 매크로만 이름마다 센다', () => {
    const { notes } = convert(macro('info', rich('가')) + macro('x') + macro('x', rich('가')) + macro('jira', param('jqlQuery', '1')) + macro('drawio', param('diagramName', '없음')));
    expect(Object.fromEntries(notes.macros)).toEqual({ x: 2, jira: 1, drawio: 1 });
    expect(notes.lostFiles).toEqual(['없음.png']);
  });
});

describe('받지 않는 본문 (P26 B.4 · E.3)', () => {
  const nest = (k: number, tag: string): string => `<${tag}>`.repeat(k) + 'x' + `</${tag}>`.repeat(k);

  it.each<[string, string, string]>([
    ['닫히지 않음', '<p>x', 'broken'],
    ['개체 선언', '<!DOCTYPE a [<!ENTITY x "y">]><p/>', 'broken'],
    ['껍데기를 빠져나감', '</body><p>x</p><body>', 'broken'],
    ['깊은 인용', nest(MAX_DOCUMENT_DEPTH, 'blockquote'), 'depth'],
    ['끝없이 겹친 서식', nest(50_000, 'b'), 'depth'],
    ['노드가 많음', '<p>x</p>'.repeat(MAX_DOCUMENT_NODES / 2 + 1), 'nodes'],
    ['요소가 너무 많음', '<b/>'.repeat(500_001), 'nodes'],
    ['저장 상한보다 큼', `<p>${'가'.repeat(700_000)}</p>`, 'bytes'],
    ['읽기 상한보다 큼', ' '.repeat(16 * 1024 * 1024 + 1), 'bytes'],
  ])('%s', (_n, body, reason) => {
    const r = convert(body);
    expect(r).toMatchObject({ ok: false, reason });
    expect(validateDocument(r.doc)).toEqual({ ok: true });
    expect(r.doc.content![0]!.type).toBe('callout');
    expect(extractText(r.doc)).toContain('본문을 옮기지 못했다');
  });

  it('겹친 서식은 노드가 아니다 — 60겹도 옮긴다', () => {
    expect(blocks(`<p>${nest(60, 'span')}</p>`)).toEqual([p('x')]);
  });

  it('옛 위키 문법은 부르는 쪽이 그 까닭으로 만든다', () => {
    expect(extractText(failedBody('old-format'))).toContain('옛 위키 문법');
  });

  it('PostgreSQL이 받지 않는 글자를 지우고 센다', () => {
    const r = convert('<p>가\u0001나\ud800</p><p>&#0;</p><ac:image ac:alt="a\u0002b"><ri:attachment ri:filename="그림.png"/></ac:image>');
    expect(r.ok).toBe(true);
    expect(r.doc.content![0]).toEqual(p('가나'));
    expect(r.notes.removedChars).toBe(3);
    // eslint-disable-next-line no-control-regex
    expect(JSON.stringify(r.doc)).not.toMatch(/\\u00|\\ud8|[\u0000-\u001f]/);
  });

  it.each(['constructor', 'toString', '__proto__', 'nope'])('모르는 개체 &%s; 는 글자로 남는다', (name) => {
    expect(blocks(`<p>&${name};</p>`)).toEqual([p(`&${name};`)]);
  });

  it.each(['constructor', '__proto__'])('요소·매크로의 이름이 %s여도 모르는 것이다', (name) => {
    expect(blocks(`<${name}>가</${name}>${macro(name)}`)).toEqual([p('가'), box(`옮기지 못한 매크로: ${name}`)]);
  });
});

describe('무작위 입력 (FR-2910)', () => {
  /** 씨앗이 같으면 같은 입력 — 실패를 다시 만들 수 있다 */
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const WRAP = [
    'p', 'h1', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'div', 'table', 'tbody', 'tr', 'td', 'th', 'caption', 'strong', 'em', 'code', 'span', 'a href="https://x.example"', 'a href="mailto:a@b"', 'x',
    'ac:task-list', 'ac:task', 'ac:task-body', 'ac:task-status', 'ac:layout', 'ac:layout-section', 'ac:layout-cell', 'ac:link', 'ac:link-body', 'ac:image', 'ac:caption', 'td colspan="3"', 'td rowspan="4"', 'td colspan="2" rowspan="2"',
    'ac:rich-text-body', 'ac:plain-text-body', 'ac:parameter ac:name="title"', 'ac:parameter ac:name="name"', 'ac:parameter ac:name=""', 'ri:attachment ri:filename="표.xlsx"',
    ...['info', 'code', 'expand', 'status', 'section', 'include', 'view-file', 'drawio', 'jira', 'toc-zone', '모름'].map((m) => `ac:structured-macro ac:name="${m}"`),
  ];
  const LEAF = ['가', ' ', '\n', '&nbsp;', 'x', '<br/>', '<hr/>', '<ri:page ri:content-title="안내"/>', '<ri:page ri:content-title="인사"/>', '<ri:attachment ri:filename="그림.png"/>', '<ri:user ri:userkey="k1"/>', '<ac:emoticon ac:name="tick"/>', '<ac:structured-macro ac:name="toc"/>', '<ac:structured-macro ac:name="children"/>', '<td/>', '<li/>', '\u0001', '&copy;'];

  it('무엇을 넣어도 결과가 정본 검증을 지나고, 볼 수 없는 페이지의 제목이 나오지 않는다', () => {
    let converted = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const r = random(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
      const make = (depth: number): string =>
        Array.from({ length: Math.floor(r() * 5) }, () => {
          if (depth > 7 || r() < 0.35) return pick(LEAF);
          const open = pick(WRAP);
          return `<${open}>${make(depth + 1)}</${open.split(' ')[0]}>`;
        }).join('');
      const body = make(0);
      const got = convert(body);
      expect([body, validateDocument(got.doc)]).toEqual([body, { ok: true }]);
      expect(JSON.stringify(got.doc)).not.toContain('인사 비밀');
      if (got.ok) converted++;
    }
    expect(converted).toBe(3000);
  });
});
