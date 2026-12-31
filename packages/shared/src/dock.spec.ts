import { describe, expect, it } from 'vitest';
import {
  DOCK,
  DOCK_ERRORS,
  askSessionId,
  dockFrameSrc,
  dockSecretProblem,
  dockStatusSchema,
  dockTarget,
  dockThemeMessage,
  dockUrlProblem,
  encodeDockUserName,
  filterRequestHeaders,
  filterResponseHeaders,
  isAskPath,
  isDockUrl,
  parseDockHealth,
  parseDockMessage,
} from './dock';

/** 도킹의 공유 계약 (P25_설계서_Dock FR-2800~2806, 규격 사본 P25_규격_Dock) */

const bad = (url: string) => {
  const r = dockTarget(url);
  return r.ok ? `넘어갔다: ${r.url}` : r.error;
};

describe('DOCK — 규격이 정한 값', () => {
  it('**`/dock/` 응답의 CSP는 규격 5.3의 글자 그대로다** (H-10)', () => {
    expect(DOCK.csp).toBe(
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
    );
  });

  it('판·앞머리·상한·기다림', () => {
    expect([DOCK.contract, DOCK.prefix, DOCK.bodyMaxBytes, DOCK.readyTimeoutMs, DOCK.maxPerUser]).toEqual([1, '/dock', 20_971_520, 20_000, 8]);
  });

  it('호스트가 스스로 답하는 코드와 상태 — 규격 5.4의 여덟과 우리가 더한 다섯', () => {
    const status = Object.fromEntries(Object.entries(DOCK_ERRORS).map(([k, v]) => [k, v.status]));
    expect(status).toEqual({
      OFF: 404, AUTH: 401, FORBIDDEN: 403, CSRF: 403, TOO_LARGE: 413, UPSTREAM_DOWN: 502, BAD_UPSTREAM: 502, UPSTREAM_TIMEOUT: 504,
      NOT_FOUND: 404, BAD_PATH: 400, METHOD: 405, INTERNAL: 500, TOO_MANY: 429,
    });
    for (const e of Object.values(DOCK_ERRORS)) expect(e.message.length).toBeGreaterThan(0);
  });
});

describe('isDockUrl', () => {
  it('`/dock`과 `/dock/…`만 — 이름이 비슷한 주소와 다른 모양은 호스트의 화면이 답한다', () => {
    for (const u of ['/dock', '/dock/', '/dock/x?y=1', '/dock?theme=dark']) expect(isDockUrl(u), u).toBe(true);
    for (const u of ['/docker', '/dockx/', '/api/dock/status', '/', '/%64ock/', '//dock/', '/x/../dock/']) expect(isDockUrl(u), u).toBe(false);
  });
});

describe('dockTarget — 주소 넘김 (FR-2801, 규격 4절)', () => {
  it('**앞머리만 떼고 나머지는 글자 그대로 넘긴다** (H-01)', () => {
    expect(dockTarget('/dock/x/y?a=1')).toEqual({ ok: true, url: '/x/y?a=1', rest: '/x/y' });
    expect(dockTarget('/dock/')).toEqual({ ok: true, url: '/', rest: '/' });
    expect(dockTarget('/dock/?theme=dark')).toEqual({ ok: true, url: '/?theme=dark', rest: '/' });
    // 인코딩·질의의 점과 역슬래시·가운데의 빈 조각은 바꾸지 않는다
    for (const rest of ['/api/files/%ED%95%9C%EA%B8%80%20%EB%AC%B8%EC%84%9C.txt', '/a%2Fb', '/x?p=../..\\y%5c', '/a//b', '/100%25', '/a..b/.c/d..', '/x_dock/y', '/a/_dock', '/100%25zz', '/50%25%20off', '/a;v=1/b..;c', '/%25ED']) {
      const r = dockTarget(`/dock${rest}`);
      expect(r.ok && r.url, rest).toBe(rest);
    }
  });

  it('**관리 주소는 어떤 모양으로도 넘기지 않는다** (H-06) — 인코딩·겹 인코딩·대소문자·앞의 빈 조각', () => {
    for (const u of [
      '/dock/_dock/health', '/dock/_dock', '/dock/_dock/users/x/stop', '/dock/%5fdock/health', '/dock/%5Fdock/health', '/dock/_%64ock/health', '/dock/%255fdock/health',
      '/dock/_DOCK/health', '/dock/_Dock', '/dock//_dock/health', '/dock///_dock', '/dock/%2f_dock/health', '/dock/%2F%5fdock', '/dock/_dock;x/health', '/dock/_dock%2fhealth', '/dock/_dock?x=1', '/dock/_dockx',
      // 모듈이 `;` 뒤를 떼거나, 깨진 `%`를 두고 나머지만 푸는 때
      '/dock/%255fdock/%25zz', '/dock/;x/_dock/health', '/dock/%255fdock/%25ff',
    ]) expect(bad(u), u).toBe('NOT_FOUND');
  });

  it('**`.`·`..` 조각과 역슬래시는 400이다** (H-06) — 인코딩한 것과 겹쳐 인코딩한 것, 인코딩한 빗금 사이의 것까지', () => {
    for (const u of [
      '/dock/a/../b', '/dock/..', '/dock/.', '/dock/./_dock/health', '/dock/a/..', '/dock/a/%2e%2e/b', '/dock/a/%2E%2e/b', '/dock/a/.%2e/b', '/dock/a/%2e/b', '/dock/a/%252e%252e/b', '/dock/a%2f..%2fb',
      '/dock/a\\b', '/dock/a%5cb', '/dock/a%5Cb', '/dock/a%255cb', '/dock/..%5c_dock', '/dock/_dock/../x', '/dock/x/../_dock/health',
      '/dock/a/..;/b', '/dock/a/..;x=1/b', '/dock/.;/_dock/health', '/dock/a/%2e%2e%3b/b', '/dock/a/%252e%252e/%25zz', '/dock/a%255cb/%25zz', '/dock/a%255c%25ffb',
    ]) expect(bad(u), u).toBe('BAD_PATH');
  });

  it('**`//호스트/_dock`은 400이다** — 주소를 푸는 쪽이 첫 조각을 호스트로 읽으면 뒤의 `/_dock`이 드러난다', () => {
    expect(new URL('//x/_dock/health', 'http://m').pathname).toBe('/_dock/health');
    for (const u of ['/dock//x/_dock/health', '/dock/%2fx/_dock/health', '/dock///x']) expect(bad(u), u).toBe('BAD_PATH');
  });

  it('깨진 인코딩·끝없이 풀리는 인코딩·제어 글자·빈칸·조각(#)은 400이다', () => {
    const nested = `/dock/${'%25'.repeat(1)}${'25'.repeat(8)}41`;
    for (const u of ['/dock/%', '/dock/%zz', '/dock/%c0%ae%c0%ae/', '/dock/a%00', '/dock/a%0d%0ab', '/dock/a b', '/dock/a\u0001', '/dock/a#b', '/dock/a?b#c', '/dock/a?b=\u0100', nested]) expect(bad(u), u).toBe('BAD_PATH');
  });

  it('`/dock`(끝의 빗금이 없다)과 도킹이 아닌 주소는 404다 — 상대 주소가 `/`에서 풀려 호스트의 것을 부른다', () => {
    for (const u of ['/dock', '/dock?theme=dark', '/api/x']) expect(bad(u), u).toBe('NOT_FOUND');
  });
});

describe('isAskPath — 질문 주소 (FR-2808, 규격 4절 6)', () => {
  it('`POST api/sessions/{번호}/prompt`만 질문이다', () => {
    expect(isAskPath('POST', '/api/sessions/t1/prompt')).toBe(true);
    expect(askSessionId('POST', '/api/sessions/t1/prompt')).toBe('t1');
    for (const [m, p] of [['GET', '/api/sessions/t1/prompt'], ['POST', '/api/sessions/t1'], ['POST', '/api/sessions//prompt'], ['POST', '/api/sessions/t1/prompt/x'], ['POST', '/x/api/sessions/t1/prompt']] as const) expect(isAskPath(m, p), `${m} ${p}`).toBe(false);
  });

  it('**기록 없이 묻는 길이 없다** — 인코딩·겹친 빗금·끝의 빗금·대소문자가 달라도 질문이다', () => {
    for (const p of ['/api/sessions/t1/pr%6fmpt', '/api//sessions/t1/prompt', '/api/sessions/t1/prompt/', '/API/Sessions/t1/Prompt', '/api%2fsessions%2ft1%2fprompt', '/api/sessions/a%2Fb/prompt', '/api/sessions/%2F/prompt', '/api/sessions/t%252Fx/prompt', '/api/sessions/t1/prompt;x=1']) expect(isAskPath('POST', p), p).toBe(true);
    // 적는 번호는 가장 많이 푼 것 — 한 줄의 보이는 ASCII로
    expect(askSessionId('POST', '/api/sessions/t%2531/prompt')).toBe('t1');
    expect(askSessionId('POST', '/api/sessions/a%2Fb/prompt')).toBe('a%2Fb');
    expect(askSessionId('POST', '/api/sessions/%EA%B0%80%E2%80%AE/prompt')).toBe('%EA%B0%80%E2%80%AE');
    // 깨진 인코딩은 중계가 이미 거절한다 — 여기서는 던지지만 않는다
    expect(isAskPath('POST', '/api/%zz')).toBe(false);
  });
});

describe('머리말 — 허용 목록 (FR-2802)', () => {
  it('**쿠키·Authorization·Origin·Referer와 브라우저가 보낸 `X-Dock-*`는 넘기지 않는다** (H-03)', () => {
    expect(
      filterRequestHeaders({
        accept: 'text/event-stream', 'accept-language': 'ko', 'content-type': 'application/json', 'content-length': '3', 'last-event-id': '7',
        cookie: 'wf.sid=s', authorization: 'Bearer x', origin: 'https://a', referer: 'https://a/', 'x-dock-user': 'fake', 'x-dock-secret': 'fake', 'x-dock-csrf': '1',
        'accept-encoding': 'gzip', 'transfer-encoding': 'chunked', connection: 'keep-alive', host: 'h', 'x-forwarded-for': '1.1.1.1', range: 'bytes=0-1', 'if-none-match': 'x', cookie2: undefined,
      }),
    ).toEqual({ accept: 'text/event-stream', 'accept-language': 'ko', 'content-type': 'application/json', 'content-length': '3', 'last-event-id': '7' });
  });

  it('**모듈의 `Set-Cookie`·`Location`·CSP는 돌려주지 않는다** (H-09)', () => {
    expect(
      filterResponseHeaders({
        'content-type': 'text/html', 'content-length': '9', 'content-disposition': 'attachment', 'cache-control': 'no-cache', 'x-accel-buffering': 'no', 'retry-after': '3',
        'set-cookie': ['a=1'], location: '/x', 'content-security-policy': "default-src *", 'strict-transport-security': 'max-age=0', 'access-control-allow-origin': '*', 'x-dock-from': 'host', 'x-powered-by': 'x',
      }),
    ).toEqual({ 'content-type': 'text/html', 'content-length': '9', 'content-disposition': 'attachment', 'cache-control': 'no-cache', 'x-accel-buffering': 'no', 'retry-after': '3' });
    expect(filterResponseHeaders({ 'cache-control': ['a', 'b'] })).toEqual({});
  });

  it('표시 이름은 퍼센트 인코딩, 600바이트까지 — **글자 가운데서 자르지 않는다**', () => {
    expect(encodeDockUserName('홍 길동')).toBe('%ED%99%8D%20%EA%B8%B8%EB%8F%99');
    const long = encodeDockUserName('가'.repeat(100))!;
    expect(long.length).toBeLessThanOrEqual(600);
    expect(decodeURIComponent(long)).toBe('가'.repeat(66));
    expect(encodeDockUserName('')).toBeNull();
    expect(encodeDockUserName('\ud800a')).toBe('a');
  });
});

describe('설정 값의 판정 (FR-2800)', () => {
  it('모듈 주소는 `http(s)`의 호스트와 포트까지만', () => {
    for (const ok of ['http://dock:47800', 'https://dock.example.internal', 'http://127.0.0.1:1/']) expect(dockUrlProblem(ok), ok).toBeNull();
    for (const no of ['dock:47800', 'ftp://dock', 'http://u:p@dock', 'http://dock/x', 'http://dock?x', 'http://dock#x', 'nope', 'http://dock\\x']) expect(dockUrlProblem(no), no).toBeTruthy();
  });

  it('비밀 글은 32자 이상의 보이는 ASCII — **까닭에 값이 없다**', () => {
    expect(dockSecretProblem('a'.repeat(32))).toBeNull();
    expect(dockSecretProblem('short-secret')).toMatch(/32자/);
    expect(dockSecretProblem('short-secret')).not.toContain('short-secret');
    expect(dockSecretProblem(`${'a'.repeat(32)} b`)).toMatch(/빈칸/);
    expect(dockSecretProblem('가'.repeat(40))).toBeTruthy();
  });
});

describe('parseDockHealth — 모듈의 살핌 답 (FR-2806)', () => {
  it('판이 맞으면 이름을 40자까지 한 줄로 — 모르는 칸은 버린다', () => {
    expect(parseDockHealth({ ok: true, contract: 1, name: '시험 도우미', version: '1', edition: 'web', more: 1 })).toEqual({ contract: true, name: '시험 도우미' });
    expect(parseDockHealth({ ok: true, contract: 1, name: `가\n나${'다'.repeat(60)}` })).toEqual({ contract: true, name: `가 나${'다'.repeat(37)}` });
    expect(parseDockHealth({ ok: true, contract: 1 })).toEqual({ contract: true, name: null });
    expect(parseDockHealth({ ok: true, contract: 1, name: ' ' })).toEqual({ contract: true, name: null });
  });

  it('**판이 1이 아니면 규격이 맞지 않는 것이다** (H-12) — 글자 "1"도', () => {
    for (const contract of [2, 0, '1', undefined]) expect(parseDockHealth({ ok: true, contract, name: 'x' }), String(contract)).toEqual({ contract: false });
  });

  it('모양이 아니면 닿지 않은 것과 같다', () => {
    for (const v of [null, 'ok', {}, { ok: false, contract: 1 }]) expect(parseDockHealth(v)).toBeNull();
  });
});

describe('parseDockMessage — 칸에서 온 글 (FR-2807, 규격 7.3)', () => {
  it('아는 글만 읽는다', () => {
    expect(parseDockMessage({ dock: 1, type: 'ready', name: '시험 도우미', version: '1' })).toEqual({ dock: 1, type: 'ready', name: '시험 도우미', version: '1' });
    expect(parseDockMessage({ dock: 1, type: 'ready' })).toEqual({ dock: 1, type: 'ready' });
    expect(parseDockMessage({ dock: 1, type: 'login', extra: 1 })).toEqual({ dock: 1, type: 'login' });
    expect(parseDockMessage({ dock: 1, type: 'title', title: ` 휴가\n규정${'가'.repeat(200)}` })).toEqual({ dock: 1, type: 'title', title: `휴가 규정${'가'.repeat(95)}` });
  });

  it('판이 다르거나 모르는 글은 `null`이다 — 오류가 아니다', () => {
    for (const v of [null, 'x', 1, {}, { type: 'ready' }, { dock: 2, type: 'ready' }, { dock: '1', type: 'ready' }, { dock: 1, type: 'theme', theme: 'dark' }, { dock: 1, type: 'new' }, { dock: 1, type: 'title' }, { dock: 1, type: 'title', title: 3 }]) expect(parseDockMessage(v), JSON.stringify(v)).toBeNull();
  });

  it('호스트가 보내는 글과 칸의 주소', () => {
    expect(dockThemeMessage('dark')).toEqual({ dock: 1, type: 'theme', theme: 'dark' });
    expect(dockFrameSrc('light')).toBe('/dock/?theme=light');
    expect(dockFrameSrc('dark')).toBe('/dock/?theme=dark');
  });
});

it('dockStatusSchema — 켜짐·닿음·이름·까닭', () => {
  expect(dockStatusSchema.safeParse({ enabled: true, ok: true, name: '시험 도우미', reason: 'ok' }).success).toBe(true);
  expect(dockStatusSchema.safeParse({ enabled: true, ok: false, name: 'x', reason: 'nope' }).success).toBe(false);
});
