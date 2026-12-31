import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_KEYS, EnvValidationError, extractEnvExampleKeys, parseDotenv, parseEnv } from './env';

/** 필수 키 최소 집합. Phase 1에서 세션 서명 키와 최초 계정 비밀번호가 필수로 늘었다. */
const valid = {
  WF_DATABASE_URL: 'postgres://u:p@127.0.0.1:5433/db',
  WF_SESSION_SECRET: 's'.repeat(32),
  WF_ROOT_PASSWORD: 'root-initial-password',
};

describe('parseEnv', () => {
  it('WF_ 키만 골라 파싱하고 기본값을 채운다', () => {
    const env = parseEnv({ ...valid, PATH: '/usr/bin', HOME: '/home' });
    expect(env.WF_ENV).toBe('development');
    expect(env.WF_PORT).toBe(3000);
    expect(env.WF_DB_AUTO_MIGRATE).toBe(false);
    expect(env.WF_PG_EMBEDDED_PORT).toBe(5433);
    expect(env.WF_WEB_DIST).toBe('../web/dist');
  });

  it('스키마에 없는 WF_ 키는 기동 실패 (미배선·오타 키 차단)', () => {
    expect(() => parseEnv({ ...valid, WF_TYPO: '1' })).toThrow(EnvValidationError);
    expect(() => parseEnv({ ...valid, WF_TYPO: '1' })).toThrow(/WF_TYPO/);
  });

  it('타입·범위가 틀리면 기동 실패', () => {
    expect(() => parseEnv({ ...valid, WF_PORT: 'abc' })).toThrow(/WF_PORT/);
    expect(() => parseEnv({ ...valid, WF_PORT: '70000' })).toThrow(/WF_PORT/);
    expect(() => parseEnv({ ...valid, WF_PG_EMBEDDED_PORT: '80' })).toThrow(/WF_PG_EMBEDDED_PORT/);
    expect(() => parseEnv({ ...valid, WF_TRUST_PROXY: 'yes' })).toThrow(/WF_TRUST_PROXY/);
    expect(() => parseEnv({ ...valid, WF_DATABASE_URL: 'not-a-url' })).toThrow(/WF_DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/WF_DATABASE_URL/);
    // 세션 서명 키가 짧으면 기동 실패 — 짧은 키는 서명을 못 지킨다
    expect(() => parseEnv({ ...valid, WF_SESSION_SECRET: 'short' })).toThrow(/WF_SESSION_SECRET/);
  });

  it('빈 문자열 값은 미설정으로 취급해 기본값을 쓴다', () => {
    expect(parseEnv({ ...valid, WF_PORT: '' }).WF_PORT).toBe(3000);
  });

  it('운영에서 자동 마이그레이션은 금지', () => {
    expect(() => parseEnv({ ...valid, WF_ENV: 'production', WF_DB_AUTO_MIGRATE: 'true' })).toThrow(/production/);
    expect(parseEnv({ ...valid, WF_ENV: 'production', WF_DB_AUTO_MIGRATE: 'false' }).WF_ENV).toBe('production');
  });

  it('불리언·정수 변환', () => {
    const env = parseEnv({ ...valid, WF_SERVE_WEB: 'true', WF_TRUST_PROXY: 'false', WF_PORT: '8080' });
    expect(env.WF_SERVE_WEB).toBe(true);
    expect(env.WF_TRUST_PROXY).toBe(false);
    expect(env.WF_PORT).toBe(8080);
  });
});

describe('Phase 1 — 세션·OIDC 규칙 (P1_설계서_Auth 9절)', () => {
  it('모의 OIDC는 운영에서 거부한다 — 조용히 잘못되는 유형이다', () => {
    expect(() => parseEnv({ ...valid, WF_ENV: 'production', WF_OIDC_MOCK: 'true' })).toThrow(/WF_OIDC_MOCK/);
    expect(parseEnv({ ...valid, WF_ENV: 'development', WF_OIDC_MOCK: 'true' }).WF_OIDC_MOCK).toBe(true);
  });

  it('OIDC를 켜 놓고 값을 비우면 기동 실패 (FR-219)', () => {
    // 켜져 있는데 값이 없으면 "버튼은 있는데 눌러도 안 되는" 상태가 된다
    expect(() => parseEnv({ ...valid, WF_OIDC_ENABLED: 'true' })).toThrow(/WF_OIDC_ISSUER/);
    const ok = parseEnv({
      ...valid,
      WF_OIDC_ENABLED: 'true',
      WF_OIDC_ISSUER: 'https://idp.example.internal',
      WF_OIDC_CLIENT_ID: 'wf',
      WF_OIDC_CLIENT_SECRET: 'secret',
      WF_OIDC_REDIRECT_URI: 'https://wf.example.internal/api/auth/oidc/callback',
      WF_OIDC_ROLE_MAP: '{"g":"member"}',
    });
    expect(ok.WF_OIDC_ENABLED).toBe(true);
    expect(ok.WF_OIDC_PKCE).toBe(true);
  });

  it('모의 제공자를 쓰면 IdP 값은 없어도 된다', () => {
    const env = parseEnv({ ...valid, WF_OIDC_ENABLED: 'true', WF_OIDC_MOCK: 'true' });
    expect(env.WF_OIDC_MOCK).toBe(true);
  });

  it('역할 맵이 비어 있으면 모든 IdP 사용자가 거부되므로 기동 실패 (FR-218)', () => {
    expect(() =>
      parseEnv({
        ...valid,
        WF_OIDC_ENABLED: 'true',
        WF_OIDC_ISSUER: 'https://idp.example.internal',
        WF_OIDC_CLIENT_ID: 'wf',
        WF_OIDC_CLIENT_SECRET: 'secret',
        WF_OIDC_REDIRECT_URI: 'https://wf.example.internal/cb',
      }),
    ).toThrow(/WF_OIDC_ROLE_MAP/);
  });

  it('역할 맵은 JSON 객체여야 하고 값은 알려진 역할이어야 한다', () => {
    expect(parseEnv({ ...valid, WF_OIDC_ROLE_MAP: '{"a":"admin"}' }).WF_OIDC_ROLE_MAP).toEqual({ a: 'admin' });
    expect(() => parseEnv({ ...valid, WF_OIDC_ROLE_MAP: 'nope' })).toThrow(/WF_OIDC_ROLE_MAP/);
    expect(() => parseEnv({ ...valid, WF_OIDC_ROLE_MAP: '[1,2]' })).toThrow(/WF_OIDC_ROLE_MAP/);
    // 오타 난 역할이 "매핑 안 됨"으로 흘러가면 그 그룹이 이유 없이 로그인 거부된다
    expect(() => parseEnv({ ...valid, WF_OIDC_ROLE_MAP: '{"a":"adminn"}' })).toThrow(/WF_OIDC_ROLE_MAP/);
  });

  it('세션 타임아웃 기본값', () => {
    const env = parseEnv(valid);
    expect(env.WF_SESSION_IDLE_MINUTES).toBe(30);
    expect(env.WF_SESSION_ABSOLUTE_HOURS).toBe(12);
    expect(env.WF_ROOT_USERNAME).toBe('root');
  });
});

describe('Phase 10 — LLM (P10_설계서_Llm I절)', () => {
  // 32바이트를 base64url(43자)과 base64(44자, `=` 하나)로 적은 것. **합성 값이다** — 모두 0인 바이트
  const url43 = 'A'.repeat(43);
  const std44 = `${'A'.repeat(43)}=`;

  it('마스터 키는 없어도 기동한다 — 비면 키 없는 LLM만 등록된다 (FR-1103)', () => {
    expect(parseEnv(valid).WF_LLM_MASTER_KEY).toBe('');
  });

  it('32바이트를 base64(url)로 적은 것만 받는다 — `openssl rand -base64 32`의 모양도', () => {
    expect(parseEnv({ ...valid, WF_LLM_MASTER_KEY: url43 }).WF_LLM_MASTER_KEY).toBe(url43);
    expect(parseEnv({ ...valid, WF_LLM_MASTER_KEY: std44 }).WF_LLM_MASTER_KEY).toBe(std44);
  });

  it('**모양이 틀리면 기동 실패** — 짧은 키로 암호화한 뒤에야 알면 되돌릴 수 없다', () => {
    expect(() => parseEnv({ ...valid, WF_LLM_MASTER_KEY: 'short' })).toThrow(/WF_LLM_MASTER_KEY/);
    expect(() => parseEnv({ ...valid, WF_LLM_MASTER_KEY: 'A'.repeat(44) })).toThrow(/WF_LLM_MASTER_KEY/);
    expect(() => parseEnv({ ...valid, WF_LLM_MASTER_KEY: `${'A'.repeat(42)}!` })).toThrow(/WF_LLM_MASTER_KEY/);
  });

  it('답 하나의 시간 상한은 기본 10분, 10초~1시간', () => {
    expect(parseEnv(valid).WF_LLM_TIMEOUT_MS).toBe(600_000);
    expect(parseEnv({ ...valid, WF_LLM_TIMEOUT_MS: '60000' }).WF_LLM_TIMEOUT_MS).toBe(60_000);
    expect(() => parseEnv({ ...valid, WF_LLM_TIMEOUT_MS: '5000' })).toThrow(/WF_LLM_TIMEOUT_MS/);
    expect(() => parseEnv({ ...valid, WF_LLM_TIMEOUT_MS: '3600001' })).toThrow(/WF_LLM_TIMEOUT_MS/);
  });
});

describe('공개 API — JWT 서명 키 (docs/spinoff/public-api 계획서 4.1절)', () => {
  it('없어도 기동한다 — 비면 공개 API가 꺼진다', () => {
    expect(parseEnv(valid).WF_API_JWT_SECRET).toBe('');
  });

  it('32자 이상이면 받는다 — `openssl rand -hex 32`의 출력(64자)도', () => {
    const hex64 = 'a'.repeat(64);
    expect(parseEnv({ ...valid, WF_API_JWT_SECRET: hex64 }).WF_API_JWT_SECRET).toBe(hex64);
    expect(parseEnv({ ...valid, WF_API_JWT_SECRET: 'b'.repeat(32) }).WF_API_JWT_SECRET).toBe('b'.repeat(32));
  });

  it('**짧으면 기동 실패** — HS256의 키는 32바이트 이상이어야 한다. 서명할 때야 알면 발급이 모두 실패한다', () => {
    expect(() => parseEnv({ ...valid, WF_API_JWT_SECRET: 'short' })).toThrow(/WF_API_JWT_SECRET/);
    expect(() => parseEnv({ ...valid, WF_API_JWT_SECRET: 'c'.repeat(31) })).toThrow(/WF_API_JWT_SECRET/);
  });

  it('세션 비밀과 같은 값이면 기동 실패 — 한쪽이 새면 다른 쪽도 샌다', () => {
    const same = 'd'.repeat(40);
    expect(() => parseEnv({ ...valid, WF_SESSION_SECRET: same, WF_API_JWT_SECRET: same })).toThrow(/WF_API_JWT_SECRET/);
  });
});

describe('.env.example ↔ 스키마 키 집합 (FR-015)', () => {
  it('키 집합이 정확히 같다', () => {
    const content = readFileSync(resolve(__dirname, '../../../.env.example'), 'utf8');
    const exampleKeys = extractEnvExampleKeys(content).sort();
    expect(exampleKeys).toEqual([...ENV_KEYS].sort());
  });

  it('extractEnvExampleKeys는 주석·빈 줄을 무시한다', () => {
    expect(extractEnvExampleKeys('# c\n\nA=1\n  B = 2 \n#D=4')).toEqual(['A', 'B']);
  });
});

/**
 * `parseDotenv`는 **테스트가 없었다** (P5 검증에서 발견).
 *
 * 하필 이 함수의 주석에 "앱·`check:env`·`dev:db`가 각자 파싱하고 있었고, 따옴표 처리를
 * 한 곳만 고쳤다가 `pnpm check:env`가 조용히 깨졌다"고 적혀 있다. 한 곳으로 모으는 것까지
 * 하고 **거기에 테스트를 두는 것을 안 했다** — 합계 커버리지가 90%를 넘겨 관문이 초록이었다.
 */
describe('parseDotenv', () => {
  it('키=값을 읽고 앞뒤 공백을 버린다', () => {
    expect(parseDotenv('A=1\n  B = 2  ')).toEqual({ A: '1', B: '2' });
  });

  it('주석과 빈 줄을 건너뛴다', () => {
    expect(parseDotenv('# 설명\n\nA=1\n#B=2')).toEqual({ A: '1' });
  });

  it('**따옴표를 벗긴다** — 홑·겹 둘 다. 짝이 맞을 때만', () => {
    expect(parseDotenv(`A="1"\nB='2'\nC="3\nD=4"`)).toEqual({ A: '1', B: '2', C: '"3', D: '4"' });
  });

  it('JSON 값이 홑따옴표로 감싸여 와도 안쪽은 그대로 남는다 — 셸에서 `source`하기 위한 규칙이다', () => {
    expect(parseDotenv(`WF_OIDC_ROLE_MAP='{"wf-users":"member"}'`)).toEqual({
      WF_OIDC_ROLE_MAP: '{"wf-users":"member"}',
    });
  });

  it('값에 `=`가 들어 있어도 **첫 `=`에서만** 자른다 — 비밀번호나 base64가 그렇다', () => {
    expect(parseDotenv('WF_SESSION_SECRET=a=b=c')).toEqual({ WF_SESSION_SECRET: 'a=b=c' });
  });

  it('`=`가 없는 줄과 `=`로 시작하는 줄은 버린다', () => {
    expect(parseDotenv('그냥글자\n=값만있다\nA=1')).toEqual({ A: '1' });
  });

  it('값이 비어 있어도 키는 남는다 — "비워 뒀다"와 "안 적었다"는 다르다', () => {
    expect(parseDotenv('A=\nB=1')).toEqual({ A: '', B: '1' });
  });

  it('줄바꿈이 CRLF여도 같게 읽는다', () => {
    expect(parseDotenv('A=1\r\nB=2\r\n')).toEqual({ A: '1', B: '2' });
  });
});

/**
 * **DB 계정 분리** (P13 C.3, 보류 12). 기동 중인 api는 최초 계정 비밀번호를 쥐지 않는다 — 시드만 쓴다. 마이그레이션이 만들 앱 계정은
 * 이름과 비밀번호가 함께 있어야 하고, 이름은 SQL 식별자로 쓸 수 있는 모양이어야 한다
 */
describe('Phase 13 — DB 계정과 최초 계정 (P13 FR-1421·1422)', () => {
  const { WF_ROOT_PASSWORD: _unused, ...withoutRoot } = valid;
  const APP_PW = 'app-pass-0123456789';

  it('`WF_ROOT_PASSWORD`는 선택이다 — 기동 중인 앱에는 넘기지 않는다', () => {
    expect(parseEnv(withoutRoot).WF_ROOT_PASSWORD).toBeUndefined();
    expect(parseEnv(valid).WF_ROOT_PASSWORD).toBe('root-initial-password');
  });

  it('앱 계정 이름과 비밀번호는 함께 있다 — 하나만 있으면 기동 실패', () => {
    const ok = parseEnv({ ...valid, WF_DB_APP_ROLE: 'workfluence_app', WF_DB_APP_PASSWORD: APP_PW });
    expect(ok.WF_DB_APP_ROLE).toBe('workfluence_app');
    expect(ok.WF_DB_APP_PASSWORD).toBe(APP_PW);
    expect(parseEnv(valid).WF_DB_APP_ROLE).toBeUndefined();
    expect(() => parseEnv({ ...valid, WF_DB_APP_ROLE: 'workfluence_app' })).toThrow(/WF_DB_APP_PASSWORD/);
    expect(() => parseEnv({ ...valid, WF_DB_APP_PASSWORD: APP_PW })).toThrow(/WF_DB_APP_ROLE/);
  });

  it('**앱 계정 비밀번호는 16자 이상, 영문·숫자·`._~-`만** — 접속 주소(URL)에 그대로 들어가고, 데이터베이스에 보낼 확인값(SCRAM)을 앱이 만든다 (병합 전 검토 — 평문을 DB 문장에 싣지 않는다)', () => {
    // 시험 값은 실제 비밀번호 모양(엔트로피가 높은 값)을 흉내 내지 않는다 — gitleaks가 키로 읽는다 (T-045, T-060).
    // **경계를 박는다** — 16자는 받고 15자는 거절, 256자는 받고 257자는 거절(좁은 자체 점검 10 — 17자·14자만 보면 규칙의 16을 15·17로 바꿔도 초록이다)
    const app = (pw: string) => parseEnv({ ...valid, WF_DB_APP_ROLE: 'workfluence_app', WF_DB_APP_PASSWORD: pw }).WF_DB_APP_PASSWORD;
    for (const ok of ['aaaa-bbbb-cccc-d', 'aaaa.bbbb_cccc~d', 'a'.repeat(256)]) expect(app(ok), ok).toBe(ok);
    for (const bad of ['aaaa-bbbb-cccc-', 'a'.repeat(257), 'has space inside it', 'slash/in/the/password', 'percent%encoded-value', 'hash#in-the-password', 'dollar$sign-password', '한글이섞인비밀번호0123456789']) {
      expect(() => parseEnv({ ...valid, WF_DB_APP_ROLE: 'workfluence_app', WF_DB_APP_PASSWORD: bad }), bad).toThrow(/WF_DB_APP_PASSWORD/);
    }
  });

  it('앱 계정 이름은 소문자 SQL 식별자만 — 따옴표·공백·대문자는 기동 실패', () => {
    for (const bad of ['Workfluence', 'wf app', 'wf"app', '1app', 'a'.repeat(64)]) {
      expect(() => parseEnv({ ...valid, WF_DB_APP_ROLE: bad, WF_DB_APP_PASSWORD: APP_PW }), bad).toThrow(/WF_DB_APP_ROLE/);
    }
  });

});

describe('사내 메일 API (P18_설계서_Mail FR-1902·1904)', () => {
  const mail = (over: Record<string, string>) => parseEnv({ ...valid, ...over });

  it('기본은 꺼짐·모의·평문·보내는 이름 "위키"·인증 없음', () => {
    const env = mail({});
    expect([env.WF_MAIL_ENABLED, env.WF_MAIL_MOCK, env.WF_MAIL_FORMAT, env.WF_MAIL_SENDER_NAME]).toEqual([false, true, 'text', '위키']);
    expect([env.WF_MAIL_API_URL, env.WF_MAIL_AUTH_HEADER, env.WF_MAIL_AUTH_VALUE]).toEqual(['', '', '']);
  });

  it('형식은 text·markdown만', () => {
    expect(mail({ WF_MAIL_FORMAT: 'markdown' }).WF_MAIL_FORMAT).toBe('markdown');
    expect(() => mail({ WF_MAIL_FORMAT: 'html' })).toThrow(/WF_MAIL_FORMAT/);
  });

  it('**공개 주소(WF_PUBLIC_URL)가 틀리면 기동 실패** — 비우면 링크 없는 메일, 스킴이 없으면 열리지 않는 링크가 나간다(P19 병합 전 자체 점검 5)', () => {
    expect(mail({}).WF_PUBLIC_URL).toBe('');
    expect(mail({ WF_PUBLIC_URL: 'https://wiki.example.internal:8443' }).WF_PUBLIC_URL).toBe('https://wiki.example.internal:8443');
    // **끝의 `/`는 떼어 둔다** — 링크를 만드는 두 곳(부르기 메일·재설정 메일)이 같은 값을 쓴다(좁은 재점검 1 — 부르기 메일은 떼지 않아 `//pages/…`가 됐다)
    expect(mail({ WF_PUBLIC_URL: ' https://wiki.example.internal:8443/ ' }).WF_PUBLIC_URL).toBe('https://wiki.example.internal:8443');
    for (const bad of ['wiki.example.internal', 'ftp://wiki.example.internal', 'https://wiki.example.internal/?a=1', 'https://wiki.example.internal/wiki'])
      expect(() => mail({ WF_PUBLIC_URL: bad }), bad).toThrow(/WF_PUBLIC_URL/);
  });

  it('**주소가 틀리면 기동 실패** — http(s)가 아니거나 사용자 정보·질의가 섞였다', () => {
    expect(mail({ WF_MAIL_API_URL: 'https://mail.example.internal/api/v1/email/send' }).WF_MAIL_API_URL).toBe('https://mail.example.internal/api/v1/email/send');
    for (const bad of ['mail.example.internal/send', 'https://u:p@mail.example.internal/send', 'https://mail.example.internal/send?key=1'])
      expect(() => mail({ WF_MAIL_API_URL: bad }), bad).toThrow(/WF_MAIL_API_URL/);
  });

  it('**인증 헤더 이름과 값은 함께 있다** — 하나만 있으면 기동 실패. 이름·값의 글자도 본다', () => {
    const env = mail({ WF_MAIL_AUTH_HEADER: 'X-API-Key', WF_MAIL_AUTH_VALUE: 'k-1' });
    expect([env.WF_MAIL_AUTH_HEADER, env.WF_MAIL_AUTH_VALUE]).toEqual(['X-API-Key', 'k-1']);
    expect(() => mail({ WF_MAIL_AUTH_HEADER: 'X-API-Key' })).toThrow(/WF_MAIL_AUTH_VALUE/);
    expect(() => mail({ WF_MAIL_AUTH_VALUE: 'k-1' })).toThrow(/WF_MAIL_AUTH_HEADER/);
    expect(() => mail({ WF_MAIL_AUTH_HEADER: 'X API Key', WF_MAIL_AUTH_VALUE: 'k-1' })).toThrow(/WF_MAIL_AUTH_HEADER/);
    expect(() => mail({ WF_MAIL_AUTH_HEADER: 'X-API-Key', WF_MAIL_AUTH_VALUE: 'k\r\nX-Evil: 1' })).toThrow(/WF_MAIL_AUTH_VALUE/);
    expect(() => mail({ WF_MAIL_AUTH_HEADER: 'X-API-Key', WF_MAIL_AUTH_VALUE: '토큰' })).toThrow(/WF_MAIL_AUTH_VALUE/);
    expect(() => mail({ WF_MAIL_AUTH_HEADER: 'Content-Type', WF_MAIL_AUTH_VALUE: 'text/plain' })).toThrow(/WF_MAIL_AUTH_HEADER/);
  });

  it('보내는 이름은 100자까지, 줄바꿈 없이', () => {
    expect(mail({ WF_MAIL_SENDER_NAME: '사내 위키' }).WF_MAIL_SENDER_NAME).toBe('사내 위키');
    expect(() => mail({ WF_MAIL_SENDER_NAME: 'a'.repeat(101) })).toThrow(/WF_MAIL_SENDER_NAME/);
    expect(() => mail({ WF_MAIL_SENDER_NAME: '위키\n알림' })).toThrow(/WF_MAIL_SENDER_NAME/);
    expect(() => mail({ WF_MAIL_SENDER_NAME: '위키\u0007' })).toThrow(/WF_MAIL_SENDER_NAME/);
    // 빈칸뿐인 이름은 보내는 이름이 없는 것과 같다(자체 점검 8)
    expect(() => mail({ WF_MAIL_SENDER_NAME: '   ' })).toThrow(/WF_MAIL_SENDER_NAME/);
    // C1 제어 글자·유니코드 줄 구분자도 — 메일의 한 줄 처리(`oneLine`)와 같은 범위(좁은 재점검 5)
    for (const bad of ['위키\u0085', '위키\u009b', '위키\u2028']) expect(() => mail({ WF_MAIL_SENDER_NAME: bad }), JSON.stringify(bad)).toThrow(/WF_MAIL_SENDER_NAME/);
  });

  it('**켰는데(모의 아님) 주소가 비면 기동 실패** — 켜 놓고 조용히 보내지 못하는 상태를 만들지 않는다', () => {
    expect(() => mail({ WF_MAIL_ENABLED: 'true', WF_MAIL_MOCK: 'false' })).toThrow(/WF_MAIL_API_URL/);
    expect(mail({ WF_MAIL_ENABLED: 'true', WF_MAIL_MOCK: 'false', WF_MAIL_API_URL: 'https://mail.example.internal/send' }).WF_MAIL_ENABLED).toBe(true);
    // 모의면 주소가 없어도 된다(개발)
    expect(mail({ WF_MAIL_ENABLED: 'true' }).WF_MAIL_MOCK).toBe(true);
  });

  it('**운영에서 켰는데 모의면 기동 실패** — 메일이 나간다고 믿는데 로그로만 남는다(OIDC 모의와 같은 판단). 끈 채로는 모의 기본값 그대로 뜬다', () => {
    expect(() => mail({ WF_ENV: 'production', WF_MAIL_ENABLED: 'true' })).toThrow(/WF_MAIL_MOCK/);
    expect(mail({ WF_ENV: 'production' }).WF_MAIL_MOCK).toBe(true);
    expect(mail({ WF_ENV: 'production', WF_MAIL_ENABLED: 'true', WF_MAIL_MOCK: 'false', WF_MAIL_API_URL: 'https://mail.example.internal/send' }).WF_MAIL_ENABLED).toBe(true);
  });

  it('**옛 키(WF_MAIL_FROM·WF_MAIL_API_TOKEN)는 없다** — 뜻이 바뀌었다. 남아 있으면 기동 실패로 알린다(A.1-6)', () => {
    expect(() => mail({ WF_MAIL_FROM: 'wiki@example.internal' })).toThrow(/WF_MAIL_FROM/);
    expect(() => mail({ WF_MAIL_API_TOKEN: 'tok' })).toThrow(/WF_MAIL_API_TOKEN/);
  });
});

describe('채팅 설정의 교차 검증 (P21 자체 점검 10)', () => {
  const base = valid as Record<string, string>;
  it('프레임 상한이 글자 상한의 최악을 담지 못하면 기동을 거부한다', () => {
    expect(() => parseEnv({ ...base, WF_CHAT_MAX_MESSAGE_CHARS: '50000' })).toThrow(/WF_CHAT_MAX_FRAME_BYTES/);
  });
  it('기본값과 맞게 올린 값은 받는다. 끄면 보지 않는다', () => {
    expect(() => parseEnv({ ...base })).not.toThrow();
    expect(() => parseEnv({ ...base, WF_CHAT_MAX_MESSAGE_CHARS: '50000', WF_CHAT_MAX_FRAME_BYTES: '300000' })).not.toThrow();
    expect(() => parseEnv({ ...base, WF_CHAT_ENABLED: 'false', WF_CHAT_MAX_MESSAGE_CHARS: '50000' })).not.toThrow();
  });
});

describe('도킹 — 바깥의 대화 모듈 (P25_설계서_Dock FR-2800)', () => {
  const secret = 'd'.repeat(32);

  it('비면 쓰지 않는다 — 기다림 30초, 이름은 "AI 도우미"', () => {
    const env = parseEnv(valid);
    expect([env.WF_DOCK_URL, env.WF_DOCK_SECRET, env.WF_DOCK_TIMEOUT_MS, env.WF_DOCK_NAME]).toEqual(['', '', 30_000, 'AI 도우미']);
  });

  it('주소는 호스트와 포트로 맞춰 둔다', () => {
    const env = parseEnv({ ...valid, WF_DOCK_URL: 'http://dock:47800/', WF_DOCK_SECRET: secret, WF_DOCK_NAME: '시험 도우미', WF_DOCK_TIMEOUT_MS: '5000' });
    expect([env.WF_DOCK_URL, env.WF_DOCK_SECRET, env.WF_DOCK_TIMEOUT_MS, env.WF_DOCK_NAME]).toEqual(['http://dock:47800', secret, 5_000, '시험 도우미']);
  });

  it('**주소만 있고 비밀 글이 없으면 기동 실패** — 메뉴는 있는데 모듈이 모두 거절하는 상태가 된다', () => {
    expect(() => parseEnv({ ...valid, WF_DOCK_URL: 'http://dock:47800' })).toThrow(/WF_DOCK_SECRET/);
    // 떼는 법은 주소를 비우는 것이다 — 비밀 글이 남아 있어도 뜬다
    expect(parseEnv({ ...valid, WF_DOCK_SECRET: secret }).WF_DOCK_URL).toBe('');
  });

  it('**비밀 글은 32자 이상이고 다른 비밀 값과 다르다** — 모듈이 이 값을 안다. 오류 문장에 값이 없다', () => {
    const url = { WF_DOCK_URL: 'http://dock:47800' };
    expect(() => parseEnv({ ...valid, ...url, WF_DOCK_SECRET: 'too-short-secret' })).toThrow(/32자/);
    try {
      parseEnv({ ...valid, ...url, WF_DOCK_SECRET: 'too-short-secret' });
    } catch (e) {
      expect(String(e)).not.toContain('too-short-secret');
    }
    expect(() => parseEnv({ ...valid, ...url, WF_DOCK_SECRET: valid.WF_SESSION_SECRET })).toThrow(/다른 값/);
    expect(() => parseEnv({ ...valid, ...url, WF_API_JWT_SECRET: secret, WF_DOCK_SECRET: secret })).toThrow(/다른 값/);
  });

  it('주소·이름·기다림의 모양이 틀리면 기동 실패', () => {
    const on = { WF_DOCK_SECRET: secret };
    for (const u of ['dock:47800', 'http://u:p@dock', 'http://dock/x', 'http://dock?k=v']) expect(() => parseEnv({ ...valid, ...on, WF_DOCK_URL: u }), u).toThrow(/WF_DOCK_URL/);
    expect(() => parseEnv({ ...valid, WF_DOCK_NAME: '가'.repeat(41) })).toThrow(/WF_DOCK_NAME/);
    expect(() => parseEnv({ ...valid, WF_DOCK_NAME: '  ' })).toThrow(/WF_DOCK_NAME/);
    expect(() => parseEnv({ ...valid, WF_DOCK_TIMEOUT_MS: '10' })).toThrow(/WF_DOCK_TIMEOUT_MS/);
  });

  it('**compose가 네 키를 모두 앱에 넘긴다** — 넘기지 않는 키는 `.env`에 적어도 조용히 무시된다', () => {
    const compose = readFileSync(resolve(__dirname, '../../../deploy/compose.yml'), 'utf8');
    for (const k of ENV_KEYS.filter((x) => x.startsWith('WF_DOCK_'))) expect(compose, k).toContain(`${k}: \${${k}:-`);
  });
});
