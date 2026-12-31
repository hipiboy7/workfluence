import { describe, expect, it, vi } from 'vitest';
import { RevocationBus } from './revocation.bus';

describe('RevocationBus (P7 FR-805)', () => {
  it('구독자에게 사용자 id를 넘긴다', () => {
    const bus = new RevocationBus();
    const seen: string[] = [];
    bus.onRevoke((id) => seen.push(id));
    bus.revoke('u1');
    expect(seen).toEqual(['u1']);
  });

  it('구독자가 없어도 터지지 않는다', () => {
    expect(() => new RevocationBus().revoke('u1')).not.toThrow();
  });

  it('구독을 해제하면 더 받지 않는다', () => {
    const bus = new RevocationBus();
    const fn = vi.fn();
    const off = bus.onRevoke(fn);
    off();
    bus.revoke('u1');
    expect(fn).not.toHaveBeenCalled();
  });

  it('한 구독자가 던져도 나머지는 받는다 — 비밀번호 변경이 실패하면 안 된다', () => {
    const bus = new RevocationBus();
    const later = vi.fn();
    bus.onRevoke(() => {
      throw new Error('소켓을 닫다 실패');
    });
    bus.onRevoke(later);
    expect(() => bus.revoke('u1')).not.toThrow();
    expect(later).toHaveBeenCalledWith('u1', undefined);
  });
});

describe('세션 하나만 끊기 (P7 보안 검토 F1)', () => {
  it('`sid`를 주면 그대로 전달한다 — 로그아웃은 그 브라우저 하나의 일이다', () => {
    const bus = new RevocationBus();
    const seen: [string, string | undefined][] = [];
    bus.onRevoke((id, sid) => seen.push([id, sid]));
    bus.revoke('u1', 'sid-abc');
    expect(seen).toEqual([['u1', 'sid-abc']]);
  });
});

describe('RevocationBus — 토큰 하나 (P21 I.1)', () => {
  it('토큰 id를 구독자에게 알리고, 던지는 구독자는 삼킨다', () => {
    const bus = new RevocationBus();
    const seen: string[] = [];
    bus.onRevokeToken(() => {
      throw new Error('듣는 쪽의 사정');
    });
    const off = bus.onRevokeToken((id) => seen.push(id));
    expect(() => bus.revokeToken('t1')).not.toThrow();
    off();
    bus.revokeToken('t2');
    expect(seen).toEqual(['t1']);
  });
});

describe('RevocationBus — 페이지의 권한이 바뀌었다 (P23 D.4-6)', () => {
  it('페이지 id들을 구독자에게 알리고, 던지는 구독자는 삼킨다. 빈 목록은 부르지 않는다', () => {
    const bus = new RevocationBus();
    const seen: (readonly string[])[] = [];
    bus.onRecheckPages(() => {
      throw new Error('듣는 쪽의 사정');
    });
    const off = bus.onRecheckPages((ids) => seen.push(ids));
    expect(() => bus.recheckPages(['p1', 'p2'])).not.toThrow();
    bus.recheckPages([]);
    off();
    bus.recheckPages(['p3']);
    expect(seen).toEqual([['p1', 'p2']]);
  });
});

describe('RevocationBus — 공간의 Crew가 바뀌었다 (P23 D.4-11)', () => {
  it('공간 id를 구독자에게 알리고, 던지는 구독자는 삼킨다', () => {
    const bus = new RevocationBus();
    const seen: string[] = [];
    bus.onRecheckSpace(() => {
      throw new Error('듣는 쪽의 사정');
    });
    const off = bus.onRecheckSpace((id) => seen.push(id));
    expect(() => bus.recheckSpace('s1')).not.toThrow();
    off();
    bus.recheckSpace('s2');
    expect(seen).toEqual(['s1']);
  });
});
