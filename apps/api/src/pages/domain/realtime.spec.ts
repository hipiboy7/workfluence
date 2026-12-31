import { describe, expect, it } from 'vitest';
import { blockedReason, saveBlockedReason, shouldSaveVersion, type SaveDecision } from './realtime';
import type { DocNode } from '@workfluence/shared';
import { DOCUMENT_SCHEMA_VERSION } from '@workfluence/shared';

/**
 * A등급 — **테스트 먼저** (3절, P6_설계서_Collab C.2절 ⑤).
 *
 * `page_versions`는 append-only다 (6절). **잘못 만든 버전은 지울 수 없다.**
 * 그래서 "만든다"보다 **"안 만든다"를 훨씬 많이 확인한다.**
 */

const doc = (text: string): DocNode => ({
  type: 'doc',
  attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION },
  content: text ? [{ type: 'paragraph', content: [{ type: 'text', text }] }] : [{ type: 'paragraph' }],
});

const why = (d: SaveDecision): string => (d.save ? 'save' : d.reason);

describe('shouldSaveVersion — 안 만드는 쪽 (FR-707·708)', () => {
  it('**아직 타이핑 중이면 만들지 않는다**', () => {
    const d = shouldSaveVersion({ next: doc('새 내용'), previous: doc('옛 내용'), idleMs: 1_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(why(d)).toBe('아직 편집 중');
  });

  it('**내용이 같으면 만들지 않는다** — 커서만 움직여도 변경이 오기 때문이다', () => {
    const d = shouldSaveVersion({ next: doc('같은 내용'), previous: doc('같은 내용'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(why(d)).toBe('내용이 그대로');
  });

  it('**"바뀐 것 없음"을 따로 알린다** — 자동 저장이 이미 남긴 것을 "저장하고 보기로"가 실패로 읽지 않게 (P13 FR-1462)', () => {
    const d = shouldSaveVersion({ next: doc('같은 내용'), previous: doc('같은 내용'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'manual' });
    expect(d).toMatchObject({ save: false, unchanged: true });
    // 다른 까닭으로 안 만드는 것은 바뀐 것 없음이 아니다 — 화면은 그대로 "저장되지 않았다"를 보여야 한다
    const typing = shouldSaveVersion({ next: doc('새 내용'), previous: doc('옛 내용'), idleMs: 1_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(typing).toMatchObject({ save: false });
    expect('unchanged' in typing && typing.unchanged).toBeFalsy();
    const bad = shouldSaveVersion({
      next: { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'iframe' }] } as DocNode,
      previous: doc('옛 내용'),
      idleMs: 60_000,
      idleThresholdMs: 5_000,
      trigger: 'manual',
    });
    expect('unchanged' in bad && bad.unchanged).toBeFalsy();
  });

  it('속성 순서만 달라도 같다고 본다', () => {
    // 속성이 둘인 허용 노드로 본다 (P9에서 `textAlign`이 허용 목록에서 빠졌다)
    const cell = (attrs: Record<string, unknown>): DocNode => ({
      type: 'doc',
      attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION },
      content: [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }] }] }],
    });
    const a = cell({ colspan: 2, rowspan: 1 });
    const b = cell({ rowspan: 1, colspan: 2 });
    expect(why(shouldSaveVersion({ next: b, previous: a, idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' }))).toBe('내용이 그대로');
  });

  it('**스키마 검증을 통과하지 못하면 만들지 않는다** (FR-708)', () => {
    const bad = { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'iframe' }] } as DocNode;
    const d = shouldSaveVersion({ next: bad, previous: doc('이전'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(d.save).toBe(false);
    expect(why(d)).toContain('문서 검증 실패');
  });

  it('검증 실패 사유를 함께 준다 — 로그와 화면 알림(P9 FR-1011)에 쓰므로 사유가 없으면 고칠 수 없다', () => {
    const bad = { type: 'paragraph' } as DocNode;
    const d = shouldSaveVersion({ next: bad, previous: doc('이전'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(d.save).toBe(false);
    if (!d.save) expect(d.errors.length).toBeGreaterThan(0);
  });

  it('**방을 열 때의 알림도 같은 검증 단계다** — 두 벌로 두면 한쪽만 고쳐져 들어오는 사람과 판정이 다른 까닭을 본다 (P9 세 번째 코드 리뷰 5)', () => {
    const bad = { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'iframe' }, { type: 'video' }] } as DocNode;
    const d = shouldSaveVersion({ next: bad, previous: doc('이전'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(d.save).toBe(false);
    if (!d.save) expect(saveBlockedReason(bad)).toBe(blockedReason(d.errors));
    expect(saveBlockedReason(doc('멀쩡한 문서'))).toBeNull();
  });

  it('까닭 한 줄은 첫 오류와 나머지 건수다 — 오류가 없으면 `null` (D.9)', () => {
    expect(blockedReason([])).toBeNull();
    expect(blockedReason(['하나'])).toBe('하나');
    expect(blockedReason(['하나', '둘', '셋'])).toBe('하나 외 2건');
  });

  it('**빈 문서로 덮어쓰지 않는다** — 연결이 끊기며 빈 상태가 올라오면 내용이 사라진다', () => {
    const d = shouldSaveVersion({ next: doc(''), previous: doc('지워지면 안 되는 내용'), idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(why(d)).toBe('빈 문서로 덮어쓰지 않는다');
  });
});

describe('shouldSaveVersion — 만드는 쪽 (FR-706)', () => {
  it('충분히 조용하고 내용이 바뀌었으면 만든다', () => {
    const d = shouldSaveVersion({ next: doc('고친 내용'), previous: doc('옛 내용'), idleMs: 5_000, idleThresholdMs: 5_000, trigger: 'idle' });
    expect(d.save).toBe(true);
  });

  it('직전 내용이 없으면(첫 저장) 빈 문서가 아닌 한 만든다', () => {
    expect(shouldSaveVersion({ next: doc('첫 내용'), previous: null, idleMs: 9_000, idleThresholdMs: 5_000, trigger: 'idle' }).save).toBe(true);
  });

  it('**직전이 없고 새 것도 비었으면 만들지 않는다**', () => {
    expect(shouldSaveVersion({ next: doc(''), previous: null, idleMs: 9_000, idleThresholdMs: 5_000, trigger: 'idle' }).save).toBe(false);
  });

  it('일부러 비운 것은 만든다 — 강제 저장은 빈 문서 보호를 넘는다', () => {
    const d = shouldSaveVersion({ next: doc(''), previous: doc('있던 내용'), idleMs: 0, idleThresholdMs: 5_000, trigger: 'manual' });
    expect(d.save).toBe(true);
  });

  it('강제 저장도 **검증은 못 건너뛴다** — 깨진 문서가 정본이 되면 안 된다', () => {
    const bad = { type: 'doc', content: [{ type: 'iframe' }] } as DocNode;
    expect(shouldSaveVersion({ next: bad, previous: doc('이전'), idleMs: 0, idleThresholdMs: 5_000, trigger: 'manual' }).save).toBe(false);
  });

  it('강제 저장도 **같은 내용이면 만들지 않는다** — 창을 닫을 때마다 버전이 늘면 안 된다', () => {
    expect(shouldSaveVersion({ next: doc('같음'), previous: doc('같음'), idleMs: 0, idleThresholdMs: 5_000, trigger: 'manual' }).save).toBe(false);
  });
});

describe('shouldSaveVersion — 마크만 달라도 변경이다', () => {
  const plain: DocNode = { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '중요' }] }] };
  const bold: DocNode = { type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '중요', marks: [{ type: 'bold' }] }] }] };

  it('글자는 같고 **굵게만 씌워도** 버전을 만든다 — 텍스트 비교만 하면 놓친다', () => {
    expect(shouldSaveVersion({ next: bold, previous: plain, idleMs: 9_000, idleThresholdMs: 5_000, trigger: 'idle' }).save).toBe(true);
  });

  it('같은 마크끼리는 만들지 않는다', () => {
    expect(shouldSaveVersion({ next: bold, previous: bold, idleMs: 9_000, idleThresholdMs: 5_000, trigger: 'idle' }).save).toBe(false);
  });

  it('마크 속성이 다르면 변경이다 — 링크 주소만 바뀐 경우', () => {
    const l = (href: string): DocNode => ({ type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '여기', marks: [{ type: 'link', attrs: { href } }] }] }] });
    expect(shouldSaveVersion({ next: l('/b'), previous: l('/a'), idleMs: 9_000, idleThresholdMs: 5_000, trigger: 'idle' }).save).toBe(true);
  });
});

describe('왕복 정규화 — 열었다 닫기만 해도 버전이 늘지 않는다 (P6 코드 리뷰 7)', () => {
  const wrap = (content: DocNode[]): DocNode => ({ type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content });
  const same = (a: DocNode, b: DocNode): string =>
    why(shouldSaveVersion({ next: b, previous: a, idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'leave' }));

  it('편집기가 붙이는 `null` 속성은 변경이 아니다', () => {
    const rest = wrap([{ type: 'paragraph', content: [{ type: 'text', text: '글', marks: [{ type: 'link', attrs: { href: '/x' } }] }] }]);
    const roundTrip = wrap([
      { type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: '글', marks: [{ type: 'link', attrs: { href: '/x', target: null } }] }] },
    ]);
    expect(same(rest, roundTrip)).toBe('내용이 그대로');
  });

  it('이웃한 같은 서식의 글자가 하나로 합쳐진 것은 변경이 아니다', () => {
    const split = wrap([{ type: 'paragraph', content: [{ type: 'text', text: 'He' }, { type: 'text', text: 'llo' }] }]);
    const merged = wrap([{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]);
    expect(same(split, merged)).toBe('내용이 그대로');
  });

  it('서식이 다른 이웃은 합치지 않는다 — 합치면 굵게가 사라진 것을 못 본다', () => {
    const a = wrap([{ type: 'paragraph', content: [{ type: 'text', text: 'He' }, { type: 'text', text: 'llo', marks: [{ type: 'bold' }] }] }]);
    const b = wrap([{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]);
    expect(same(a, b)).toBe('save');
  });

  it('마크 순서만 다른 것은 변경이 아니다', () => {
    const a = wrap([{ type: 'paragraph', content: [{ type: 'text', text: '글', marks: [{ type: 'bold' }, { type: 'italic' }] }] }]);
    const b = wrap([{ type: 'paragraph', content: [{ type: 'text', text: '글', marks: [{ type: 'italic' }, { type: 'bold' }] }] }]);
    expect(same(a, b)).toBe('내용이 그대로');
  });
});

describe('제목만 바뀐 경우 (P6 코드 리뷰 5b)', () => {
  it('본문이 같아도 제목이 다르면 저장한다 — 안 그러면 제목 변경이 조용히 사라진다', () => {
    const d = shouldSaveVersion({
      next: doc('같은 내용'),
      previous: doc('같은 내용'),
      nextTitle: '새 제목',
      previousTitle: '옛 제목',
      idleMs: 60_000,
      idleThresholdMs: 5_000,
      trigger: 'manual',
    });
    expect(why(d)).toBe('save');
  });

  it('제목도 본문도 같으면 만들지 않는다', () => {
    const d = shouldSaveVersion({
      next: doc('같은 내용'),
      previous: doc('같은 내용'),
      nextTitle: '제목',
      previousTitle: '제목',
      idleMs: 60_000,
      idleThresholdMs: 5_000,
      trigger: 'manual',
    });
    expect(why(d)).toBe('내용이 그대로');
  });
});

describe('계기별 빈 문서 보호 (P6 코드 리뷰 8)', () => {
  const emptied = { next: doc(''), previous: doc('원래 있던 내용'), idleMs: 60_000, idleThresholdMs: 5_000 } as const;

  it('**마지막 사람이 나가는 것은 빈 문서 보호를 뚫지 못한다**', () => {
    expect(why(shouldSaveVersion({ ...emptied, trigger: 'leave' }))).toBe('빈 문서로 덮어쓰지 않는다');
  });

  it('**프로세스 종료도 뚫지 못한다**', () => {
    expect(why(shouldSaveVersion({ ...emptied, trigger: 'shutdown' }))).toBe('빈 문서로 덮어쓰지 않는다');
  });

  it('주기 점검도 뚫지 못한다', () => {
    expect(why(shouldSaveVersion({ ...emptied, trigger: 'idle' }))).toBe('빈 문서로 덮어쓰지 않는다');
  });

  it('사람이 저장을 누른 것만 뚫는다 — 일부러 비운 것이다', () => {
    expect(why(shouldSaveVersion({ ...emptied, trigger: 'manual' }))).toBe('save');
  });

  it('`manual`은 유휴를 기다리지 않는다', () => {
    expect(why(shouldSaveVersion({ next: doc('새 글'), previous: doc('옛 글'), idleMs: 0, idleThresholdMs: 5_000, trigger: 'manual' }))).toBe('save');
  });

  it('`leave`도 유휴를 기다리지 않는다', () => {
    expect(why(shouldSaveVersion({ next: doc('새 글'), previous: doc('옛 글'), idleMs: 0, idleThresholdMs: 5_000, trigger: 'leave' }))).toBe('save');
  });
});

describe('지문을 본문으로 흉내 낼 수 없다 (P7 자체 확인)', () => {
  const wrap = (...content: DocNode[]): DocNode => ({ type: 'doc', attrs: { schemaVersion: DOCUMENT_SCHEMA_VERSION }, content });
  const p = (...kids: DocNode[]): DocNode => ({ type: 'paragraph', content: kids });
  const t = (text: string): DocNode => ({ type: 'text', text });

  it('문단 둘을 경계 글자로 이어 붙인 것은 **변경이다**', () => {
    const before = wrap(p(t('앞')), p(t('뒤')));
    for (const sep of ['<', '>', '|', '><', '\u0000']) {
      const after = wrap(p(t(`앞${sep}뒤`)));
      expect(why(shouldSaveVersion({ next: after, previous: before, idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'leave' })), sep).toBe('save');
    }
  });
});

describe('그림만 있는 문서 (P22 FR-2503)', () => {
  const image = { type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'image', attrs: { src: '/api/attachments/11111111-1111-4111-8111-111111111111' } }] } as DocNode;
  const idle = { idleMs: 60_000, idleThresholdMs: 5_000, trigger: 'idle' } as const;

  it('글자가 없어도 빈 문서가 아니다 — 첫 저장도, 글을 그림으로 바꾼 것도 저장된다', () => {
    expect(shouldSaveVersion({ next: image, previous: null, ...idle }).save).toBe(true);
    expect(shouldSaveVersion({ next: image, previous: doc('글'), ...idle }).save).toBe(true);
  });

  it('**그림만 있던 문서도 빈 문서로 덮어쓰지 않는다**', () => {
    expect(why(shouldSaveVersion({ next: doc(''), previous: image, ...idle }))).toBe('빈 문서로 덮어쓰지 않는다');
  });
});
