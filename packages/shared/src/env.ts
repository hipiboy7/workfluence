import { z } from 'zod';
import { ROLES, type Role } from './constants';
import { DOCK, dockSecretProblem, dockUrlProblem } from './dock';
import { MAIL_FORMATS, MAIL_LIMITS, mailApiUrlProblem, mailAuthHeaderProblem, mailHeaderValueProblem, publicUrlProblem } from './mail';

/**
 * 환경변수 스키마 (P0_설계서_Foundation 1절, FR-010~FR-017).
 * - 모든 키는 WF_ 접두사. WF_로 시작하는데 여기 없는 키는 기동 실패 (오타·미배선 키를 즉시 드러낸다).
 * - 잘못된 타입도 기동 실패. 빈 문자열은 미설정으로 취급해 기본값을 쓴다.
 * - .env.example의 키 집합과 이 스키마의 키 집합이 같음을 env.spec.ts가 강제한다.
 *
 * Phase가 늘면 그 Phase에서 쓰는 키를 여기에 추가한다. 코드가 읽지 않는 키를 미리 선언하지 않는다 —
 * strict 스키마로 잡으려는 것이 바로 "값은 있는데 아무 일도 하지 않는" 키다.
 */

// zod 4의 .default()는 입력 문자열이 아니라 **출력 타입** 값을 받고, 값이 없을 때 파싱을 건너뛴다.
const bool = (def: boolean) =>
  z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(def);

/**
 * 그룹명 → 역할 매핑. JSON 문자열로 받는다 (P1_설계서_Auth 3.3절, FR-216).
 * 값이 ROLES에 없으면 기동 실패 — 오타 난 역할 이름이 "매핑 안 됨"으로 조용히 흘러가면
 * 그 그룹 사용자가 이유 없이 로그인 거부된다.
 */
const roleMap = z
  .string()
  .transform((raw, ctx) => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        ctx.addIssue({ code: 'custom', message: 'JSON 객체여야 한다' });
        return z.NEVER;
      }
      const out: Record<string, Role> = {};
      for (const [group, role] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof role !== 'string' || !(ROLES as readonly string[]).includes(role)) {
          ctx.addIssue({ code: 'custom', message: `${group}: 역할은 ${ROLES.join('|')} 중 하나여야 한다` });
          return z.NEVER;
        }
        out[group] = role as Role;
      }
      return out;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'JSON으로 파싱할 수 없다' });
      return z.NEVER;
    }
  })
  .default({} as Record<string, Role>);

const intString = (min: number, max: number, def: number) =>
  z
    .string()
    .regex(/^\d+$/, '정수여야 한다')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(def);

export const envSchema = z
  .object({
    WF_ENV: z.enum(['development', 'test', 'production']).default('development'),
    WF_PORT: intString(1, 65535, 3000),
    WF_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    WF_DATABASE_URL: z.string().url(),
    WF_DATABASE_URL_TEST: z.string().url().optional(),
    WF_DB_AUTO_MIGRATE: bool(false),

    WF_PG_EMBEDDED_DIR: z.string().min(1).default('.local/pgdata'),
    WF_PG_EMBEDDED_PORT: intString(1024, 65535, 5433),
    WF_PG_EMBEDDED_PASSWORD: z.string().min(1).default('workfluence'),

    WF_TRUST_PROXY: bool(false),

    WF_SERVE_WEB: bool(false),
    WF_WEB_DIST: z.string().min(1).default('../web/dist'),

    // --- Phase 1: 세션·계정 (P1_설계서_Auth 9절) ---
    WF_SESSION_SECRET: z.string().min(32, '32자 이상'),
    WF_SESSION_IDLE_MINUTES: intString(1, 1440, 30),
    WF_SESSION_ABSOLUTE_HOURS: intString(1, 720, 12),
    WF_ROOT_USERNAME: z.string().min(1).default('root'),
    // **선택이다** (P13 FR-1422, 보류 12). 시드만 쓴다 — 기동 중인 앱이 최초 계정 비밀번호를 쥐지 않게 한다. 없으면 시드가 멈춘다
    WF_ROOT_PASSWORD: z.string().min(1).optional(),
    // --- Phase 13: 앱 DB 계정 (P13 D.3, FR-1421) — 마이그레이션이 만들고 권한을 준다. 둘 다 있거나 둘 다 없다 ---
    // 이름은 SQL 식별자로 쓴다(따옴표를 치지만, 모양을 먼저 좁힌다 — 대문자·공백·따옴표가 들어간 이름은 실수다)
    WF_DB_APP_ROLE: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/, '소문자·숫자·밑줄, 63자까지(첫 글자는 숫자가 아니다)').optional(),
    // **16자 이상, 영문·숫자·`._~-`만** (병합 전 검토). 접속 주소(URL)에 그대로 들어가고(`/ ? # %`는 주소를 깬다), 마이그레이션은 평문 대신
    // SCRAM 확인값을 만들어 보낸다 — 그 계산은 ASCII에서만 PostgreSQL과 같다(`apps/api/src/common/domain/scram.ts`)
    WF_DB_APP_PASSWORD: z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/, '16자 이상, 영문·숫자·`._~-`만 — `openssl rand -hex 16`의 값을 쓴다').optional(),

    // --- Phase 1: OIDC (FR-210~219) ---
    WF_OIDC_ENABLED: bool(false),
    WF_OIDC_ISSUER: z.string().default(''),
    WF_OIDC_CLIENT_ID: z.string().default(''),
    WF_OIDC_CLIENT_SECRET: z.string().default(''),
    WF_OIDC_REDIRECT_URI: z.string().default(''),
    WF_OIDC_PKCE: bool(true),
    WF_OIDC_ROLE_MAP: roleMap,
    WF_OIDC_MOCK: bool(false),

    // --- Phase 3: 첨부 (P3_설계서_Content 4절) ---
    WF_STORAGE_PATH: z.string().min(1).default('.local/attachments'),
    WF_UPLOAD_MAX_MB: intString(1, 1024, 20),

    // --- Phase 4: 보존 기간 (P4_설계서_Admin F절) ---
    // **DB `settings`에 값이 있으면 그쪽이 이긴다** (FR-527). 여기 값은 DB가 비었을 때의 기본값이다
    WF_TRASH_RETENTION_DAYS: intString(1, 3650, 30),
    WF_AUDIT_RETENTION_DAYS: intString(1, 3650, 365),

    // --- Phase 6: 실시간 편집·메일 (P6_설계서_Collab H절) ---
    /** 끄면 Phase 2의 단독 편집으로 돌아간다 (FR-711). 운영에서 문제가 생기면 코드를 되돌리지 않고 끈다 */
    WF_COLLAB_ENABLED: bool(true),
    /** 이만큼 조용하면 버전을 남긴다 (FR-706). 짧으면 버전이 늘고 길면 잃는 양이 는다 */
    WF_COLLAB_IDLE_SAVE_MS: intString(1_000, 600_000, 5_000),
    /**
     * 하트비트 주기 (P7 FR-801). nginx `proxy_read_timeout`보다 짧아야 한다 —
     * 혼자 편집하면 아무것도 오가지 않아 프록시가 5분 뒤 끊는다
     */
    WF_COLLAB_PING_MS: intString(5_000, 120_000, 30_000),
    /**
     * 열린 연결의 권한을 다시 보는 주기 (P7 FR-800). **이 값이 곧 "권한을 잃은 사람이
     * 계속 쓸 수 있는 최대 시간"**이다. 세션을 끊는 동작은 버스로 즉시 전달되므로
     * (FR-805) 이 주기가 잡는 것은 스페이스 중지·만료·역할 변경(관리자를 member로)이다 — Crew에서 빼는 것도 곧바로 끊는다(P23 D.4-11)
     */
    WF_COLLAB_RECHECK_MS: intString(10_000, 3_600_000, 300_000),

    // --- Phase 21: 채팅 (P21_설계서_Chat H절) ---
    /** 끄면 메뉴가 사라지고 연결·REST가 거절된다 (FR-2420) */
    WF_CHAT_ENABLED: bool(true),
    /** 메시지 한 건의 글자 수 상한 (A.1-3) */
    WF_CHAT_MAX_MESSAGE_CHARS: intString(1, 100_000, 4_000),
    /** 연결마다 분당 보내기 한도 (NFR-240). 토큰의 공개 API 쓰기 한도(분당 30)와 별개다 — 채팅 보내기에는 이것만 적용한다 */
    WF_CHAT_SEND_PER_MIN: intString(1, 6_000, 60),
    /** 한 사용자의 동시 연결 상한 (NFR-241). 넘으면 가장 오래된 연결을 닫는다 */
    WF_CHAT_MAX_CONNECTIONS_PER_USER: intString(1, 100, 5),
    /** 하트비트 주기 (ms) — nginx proxy_read_timeout보다 짧아야 한다 */
    WF_CHAT_PING_MS: intString(5_000, 120_000, 30_000),
    /** 열린 연결의 권한·세션·토큰을 다시 보는 주기 (ms) — 권한을 잃은 연결이 더 쓸 수 있는 최대 시간 (FR-2411) */
    WF_CHAT_RECHECK_MS: intString(10_000, 3_600_000, 300_000),
    /** 한 프레임의 바이트 상한 — 넘으면 닫는다 */
    WF_CHAT_MAX_FRAME_BYTES: intString(1_024, 16_777_216, 65_536),
    /**
     * 메일은 **기본이 꺼짐**이다 (P6 FR-757). 켰는데(모의 아님) 주소가 없거나 운영에서 켰는데 모의면 **기동을 거부한다** — 아래 `parseEnv`
     * (P18 FR-1904. Phase 6에서는 기동은 되고 발송만 조용히 실패했다)
     */
    WF_MAIL_ENABLED: bool(false),
    /** 모의 발송 — 보낸 내용을 로그로 남기고 실제로 보내지 않는다 (FR-752). **운영에서 켰으면 false여야 뜬다** (P18 FR-1904 — 아래 `parseEnv`) */
    WF_MAIL_MOCK: bool(true),
    /**
     * 사내 메일 API의 **보내는 주소 전체** (P18_설계서_Mail E절) — 고른 형식의 주소(`…/send` · `…/send_markdown`). http(s)만, 사용자 정보·질의·조각
     * 없이 — 비밀은 인증 헤더로만 받는다(`mailApiUrlProblem`)
     */
    WF_MAIL_API_URL: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        const problem = v === '' ? null : mailApiUrlProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
    /** 본문 형식 — `text`(평문, `/send`) · `markdown`(`/send_markdown`) (쟁점 3) */
    WF_MAIL_FORMAT: z.enum(MAIL_FORMATS).default('text'),
    /** 받는 사람에게 보이는 보내는 이름 — 사내 API의 `sender_name` (A.1-5) */
    WF_MAIL_SENDER_NAME: z
      .string()
      .max(MAIL_LIMITS.senderNameMaxChars, `${MAIL_LIMITS.senderNameMaxChars}자까지`)
      // eslint-disable-next-line no-control-regex -- 제어 글자를 막는 것이 이 판정이다
      .regex(/^[^\u0000-\u001F\u007F-\u009F\u2028\u2029]+$/, '줄바꿈·제어 글자를 넣지 않는다')
      .refine((v) => v.trim().length > 0, '빈칸만 적지 않는다 — 비우면 "위키"다')
      .default('위키'),
    /** 인증 헤더 이름 — 예 `Authorization`, `X-API-Key`. 비면 인증 없음. 값(`WF_MAIL_AUTH_VALUE`)과 함께 있어야 한다 (FR-1902) */
    WF_MAIL_AUTH_HEADER: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        const problem = v === '' ? null : mailAuthHeaderProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
    /** 그 헤더의 값 전체 — 예 `Bearer <토큰>`. **비밀 값** — 로그·창·감사에 나가지 않는다 */
    WF_MAIL_AUTH_VALUE: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        const problem = v === '' ? null : mailHeaderValueProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
    /**
     * 사람이 눌러서 들어올 주소. **메일에 링크를 넣으려면 서버가 자기 주소를 알아야 한다** —
     * 요청 헤더로 조립하지 않는다 (9.1절 `redirect_uri`와 같은 판단: 헤더는 위조된다)
     */
    WF_PUBLIC_URL: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        // 스킴이 없거나 경로가 붙으면 메일 속 링크가 열리지 않는다 — 재설정 메일은 링크가 전부다 (P19 병합 전 자체 점검 5 · 좁은 재점검 1, `publicUrlProblem`)
        const problem = v.trim() === '' ? null : publicUrlProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      })
      // **호스트와 포트로 맞춰 둔다**(끝의 `/`를 뗀다) — 링크를 만드는 두 곳(부르기 메일·재설정 메일)이 같은 값을 쓴다
      .transform((v) => (v.trim() === '' ? '' : new URL(v.trim()).origin)),

    // --- Phase 10: 사내 LLM (P10_설계서_Llm I절) ---
    /**
     * 관리자가 등록한 API 키를 암호화하는 마스터 키 (D.4). **32바이트를 base64(url)로** 적는다 — `openssl rand -base64 32`.
     * 모양이 틀리면 기동 실패다: 짧은 키로 암호화한 뒤에야 알면 되돌릴 수 없다. 비면 키 없는 LLM만 등록된다 (FR-1103)
     */
    WF_LLM_MASTER_KEY: z
      .string()
      .regex(/^(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9+/]{43}=)$/, '32바이트를 base64(url)로 적은 것이어야 한다 (openssl rand -base64 32)')
      .default(''),
    /** 답 하나의 시간 상한 (FR-1115). 끝없이 매달리지 않는다 */
    WF_LLM_TIMEOUT_MS: intString(10_000, 3_600_000, 600_000),

    // --- 공개 API (docs/spinoff/public-api 계획서 4.1절) ---
    /**
     * 공개 API 토큰(JWT, HS256)의 서명 키 — `openssl rand -hex 32`. **비면 공개 API가 꺼진다**(발급도 `/api/v1`도). 32자 미만이면 기동 실패다 —
     * 서명할 때야 알면 발급이 모두 실패한다. **바꾸면 이미 낸 토큰이 모두 죽는다**(새로 발급받는다)
     */
    WF_API_JWT_SECRET: z.union([z.literal(''), z.string().min(32, '32자 이상 (openssl rand -hex 32)')]).default(''),

    // --- Phase 25: 도킹 — 'LLM 질문' 자리에 바깥의 대화 모듈 (P25_설계서_Dock FR-2800) ---
    /** 모듈의 안쪽 주소 — `http(s)://호스트:포트`까지. **비면 도킹을 쓰지 않는다**(예전 'LLM 질문'이 그대로 뜬다) */
    WF_DOCK_URL: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        const problem = v.trim() === '' ? null : dockUrlProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      })
      .transform((v) => (v.trim() === '' ? '' : new URL(v.trim()).origin)),
    /** 모듈과 함께 가진 비밀 글 — 요청마다 `X-Dock-Secret`으로 보낸다. **비밀 값** — 로그·응답·감사에 나가지 않는다. 주소가 있으면 꼭 있어야 한다(아래 `parseEnv`) */
    WF_DOCK_SECRET: z
      .string()
      .default('')
      .superRefine((v, ctx) => {
        const problem = v === '' ? null : dockSecretProblem(v);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
    /** 모듈의 응답 머리말을 기다리는 시간. 넘으면 504 — 머리말이 온 뒤에는 제한이 없다(답은 길게 흐른다) */
    WF_DOCK_TIMEOUT_MS: intString(1_000, 600_000, 30_000),
    /** 모듈에 닿지 못할 때 메뉴에 보일 이름 — 닿으면 모듈이 알린 이름을 쓴다 */
    WF_DOCK_NAME: z
      .string()
      .max(DOCK.nameMaxChars, `${DOCK.nameMaxChars}자까지`)
      // eslint-disable-next-line no-control-regex -- 제어 글자를 막는 것이 이 판정이다
      .regex(/^[^\u0000-\u001F\u007F-\u009F\u2028\u2029]+$/, '줄바꿈·제어 글자를 넣지 않는다')
      .refine((v) => v.trim().length > 0, '빈칸만 적지 않는다 — 비우면 "AI 도우미"다')
      .default('AI 도우미'),
  })
  .strict();

export type AppEnv = z.infer<typeof envSchema>;

/** 스키마에 선언된 키 목록. .env.example 대조와 문서 표 생성에 쓴다. */
export const ENV_KEYS = Object.keys(envSchema.shape) as (keyof AppEnv)[];

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`환경변수 검증 실패:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * process.env 같은 문자열 맵에서 WF_* 키만 골라 검증한다.
 * 운영에서 WF_DB_AUTO_MIGRATE=true는 허용하지 않는다 (설정 실수로 운영 DB가 기동과 함께 바뀌는 것을 막는다).
 */
export function parseEnv(source: Record<string, string | undefined>): AppEnv {
  const picked: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith('WF_') && value !== undefined && value !== '') picked[key] = value;
  }
  const result = envSchema.safeParse(picked);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const env = result.data;
  const problems: string[] = [];
  // 한 값을 두 곳에 쓰면 한쪽이 새는 순간 둘 다 샌다 — 세션 쿠키 서명과 API 토큰 서명은 따로 둔다
  if (env.WF_API_JWT_SECRET && env.WF_API_JWT_SECRET === env.WF_SESSION_SECRET) {
    problems.push('WF_API_JWT_SECRET: WF_SESSION_SECRET과 다른 값이어야 한다');
  }
  // 도킹 — 주소만 있으면 모듈이 모든 요청을 403으로 거절한다: 메뉴는 있는데 안 되는 상태다. 기동에서 잡는다 (P25 FR-2800)
  if (env.WF_DOCK_URL && !env.WF_DOCK_SECRET) problems.push('WF_DOCK_SECRET: WF_DOCK_URL이 있으면 값이 있어야 한다 (openssl rand -hex 32)');
  // 비밀 글은 모듈이 그대로 안다 — 같은 값을 쓰면 모듈이 우리 세션·토큰을 서명할 수 있다
  if (env.WF_DOCK_SECRET && (env.WF_DOCK_SECRET === env.WF_SESSION_SECRET || env.WF_DOCK_SECRET === env.WF_API_JWT_SECRET)) {
    problems.push('WF_DOCK_SECRET: WF_SESSION_SECRET·WF_API_JWT_SECRET과 다른 값이어야 한다');
  }
  if (env.WF_ENV === 'production' && env.WF_DB_AUTO_MIGRATE) {
    problems.push('WF_DB_AUTO_MIGRATE: 운영(production)에서는 true를 허용하지 않는다');
  }
  // 모의 인증이 운영에 켜지는 것은 조용히 잘못되는 유형이다 (P1_설계서_Auth 9절).
  if (env.WF_ENV === 'production' && env.WF_OIDC_MOCK) {
    problems.push('WF_OIDC_MOCK: 운영(production)에서는 모의 OIDC를 허용하지 않는다');
  }
  // 켜 놓고 값을 안 채우면 "로그인 버튼은 있는데 눌러도 안 되는" 상태가 된다. 기동에서 잡는다.
  if (env.WF_OIDC_ENABLED && !env.WF_OIDC_MOCK) {
    for (const key of ['WF_OIDC_ISSUER', 'WF_OIDC_CLIENT_ID', 'WF_OIDC_CLIENT_SECRET', 'WF_OIDC_REDIRECT_URI'] as const) {
      if (!env[key]) problems.push(`${key}: WF_OIDC_ENABLED=true면 값이 있어야 한다`);
    }
    if (Object.keys(env.WF_OIDC_ROLE_MAP).length === 0) {
      problems.push('WF_OIDC_ROLE_MAP: 비어 있으면 모든 IdP 사용자가 로그인 거부된다 (FR-218)');
    }
  }
  // 앱 계정은 이름과 비밀번호가 함께 있어야 만든다. 하나만 있으면 "계정을 나눴다"고 믿는데 실제로는 안 나뉜 상태가 된다
  if (env.WF_DB_APP_ROLE && !env.WF_DB_APP_PASSWORD) problems.push('WF_DB_APP_PASSWORD: WF_DB_APP_ROLE이 있으면 값이 있어야 한다');
  if (env.WF_DB_APP_PASSWORD && !env.WF_DB_APP_ROLE) problems.push('WF_DB_APP_ROLE: WF_DB_APP_PASSWORD가 있으면 값이 있어야 한다');
  // 사내 메일 (P18_설계서_Mail FR-1902·1904). 인증 헤더는 이름과 값이 함께 — 하나만 있으면 "인증을 넣었다"고 믿는데 실제로는 안 나간다
  if (env.WF_MAIL_AUTH_HEADER && !env.WF_MAIL_AUTH_VALUE) problems.push('WF_MAIL_AUTH_VALUE: WF_MAIL_AUTH_HEADER가 있으면 값이 있어야 한다');
  if (env.WF_MAIL_AUTH_VALUE && !env.WF_MAIL_AUTH_HEADER) problems.push('WF_MAIL_AUTH_HEADER: WF_MAIL_AUTH_VALUE가 있으면 헤더 이름이 있어야 한다');
  // 켜 놓고 주소가 없으면 멘션 메일이 조용히 나가지 않는다 — 기동에서 잡는다
  if (env.WF_MAIL_ENABLED && !env.WF_MAIL_MOCK && !env.WF_MAIL_API_URL) problems.push('WF_MAIL_API_URL: WF_MAIL_ENABLED=true이고 모의가 아니면 값이 있어야 한다');
  // 운영에서 켰는데 모의면 메일이 나간다고 믿는데 로그로만 남는다 — 조용히 잘못되는 유형이다(OIDC 모의와 같은 판단)
  if (env.WF_ENV === 'production' && env.WF_MAIL_ENABLED && env.WF_MAIL_MOCK) {
    problems.push('WF_MAIL_MOCK: 운영(production)에서 메일을 켰으면 false여야 한다 — 모의는 보내지 않고 로그로만 남긴다');
  }
  // 채팅 (P21 자체 점검 10) — 한 프레임은 글자 상한의 최악(글자당 UTF-8 4바이트)과 JSON 봉투를 담아야 한다. 아니면 상한 안의 메시지가 `TOO_LONG` 안내 대신
  // 연결을 닫아 버려("다시 보내기 → 또 닫힘") 조용히 이상해진다 — 기동에서 잡는다
  if (env.WF_CHAT_ENABLED && env.WF_CHAT_MAX_FRAME_BYTES < env.WF_CHAT_MAX_MESSAGE_CHARS * 4 + 1024) {
    problems.push(`WF_CHAT_MAX_FRAME_BYTES: 메시지 글자 상한(${env.WF_CHAT_MAX_MESSAGE_CHARS}자)을 담으려면 ${env.WF_CHAT_MAX_MESSAGE_CHARS * 4 + 1024} 이상이어야 한다(글자당 최대 4바이트 + 프레임 봉투)`);
  }
  if (problems.length) throw new EnvValidationError(problems);
  return env;
}

/**
 * `.env` 본문을 키-값 맵으로 읽는다.
 *
 * **한 곳에만 둔다** (`CLAUDE.md` 1.3절). 앱·`check:env`·`dev:db`가 각자 파싱하고 있었고,
 * 따옴표 처리를 한 곳만 고쳤다가 `pnpm check:env`가 조용히 깨졌다.
 *
 * 값의 홑·겹따옴표를 벗긴다. JSON 값은 **홑따옴표로 감싸야** 이 파일을 셸에서 `source`할 때
 * 쪼개지지 않는다 — 겹따옴표는 안쪽 따옴표가 중첩되지 않아 값이 깨진다.
 */
export function parseDotenv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** .env.example 본문에서 키를 추출한다 (주석·빈 줄 제외). */
export function extractEnvExampleKeys(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split('=')[0].trim());
}
