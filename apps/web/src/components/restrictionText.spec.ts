import { describe, expect, it } from 'vitest';
import { inheritedText, pageLockName, treeLockName } from './restrictionText';

/** 페이지 제한을 말하는 글 (P23 FR-2609) */
describe('restrictionText', () => {
  const up = [{ id: 'a', title: '가' }];

  it('제목 옆 자물쇠 — 직접 건 것이 먼저, 편집 제한이면 물려받은 것도, 없으면 없다', () => {
    expect(pageLockName({ restriction: 'view', inheritedFrom: up })).toBe('보기 제한');
    expect(pageLockName({ restriction: 'edit', inheritedFrom: up })).toBe('편집 제한, 물려받은 보기 제한');
    expect(pageLockName({ restriction: 'edit', inheritedFrom: [] })).toBe('편집 제한');
    expect(pageLockName({ restriction: 'none', inheritedFrom: up })).toBe('물려받은 보기 제한');
    expect(pageLockName({ restriction: 'none', inheritedFrom: [] })).toBeNull();
  });

  it('트리 줄의 자물쇠 — 물려받은 것은 상위의 이름을 말한다', () => {
    expect(treeLockName('view', '가')).toBe('보기 제한');
    expect(treeLockName('edit', null)).toBe('편집 제한');
    expect(treeLockName('edit', '가')).toBe('편집 제한, 상위 페이지 ‘가’에서 물려받은 보기 제한');
    expect(treeLockName('none', '가')).toBe('상위 페이지 ‘가’에서 물려받은 보기 제한');
    expect(treeLockName('none', null)).toBeNull();
  });

  it('물려받은 상위의 이름 — 여럿이면 늘어놓는다', () => {
    expect(inheritedText([])).toBeNull();
    expect(inheritedText(up)).toBe('상위 페이지 ‘가’의 제한을 물려받았다.');
    expect(inheritedText([...up, { id: 'b', title: '나' }])).toBe('상위 페이지 ‘가’, ‘나’의 제한을 물려받았다.');
  });
});
