import { z } from 'zod';

/**
 * 도킹 — 'LLM 질문' 자리에 바깥의 대화 모듈을 끼운다 (A등급, P25_설계서_Dock · 규격 사본 P25_규격_Dock). 우리는 규격의 **호스트** 쪽이다.
 *
 * 서버(`apps/api/src/dock/`)의 중계와 화면(`apps/web`)의 칸이 같은 판정을 쓴다. 규격이 정한 이름·글자는 여기 한 곳에만 둔다 — 두 저장소가 서로의 코드를
 * 보지 않고 규격만 보고 맞물린다. **값을 바꾸려면 규격의 판부터 바꾼다**(규격 11절). 순수 함수이고 브라우저·Node 어느 쪽 전용 API도 쓰지 않는다.
 */
export const DOCK = {
  /** 규격 판. 모듈의 `contract`가 이것과 다르면 쓰지 않는다 */
  contract: 1,
  /** 브라우저가 보는 앞머리 (규격 4절 1) */
  prefix: '/dock',
  /** 모듈의 관리 주소 — 서버만 부른다. 브라우저가 부르면 넘기지 않고 404다 (규격 4절 3 · 6절) */
  adminPrefix: '/_dock',
  headers: {
    contract: 'x-dock-contract',
    secret: 'x-dock-secret',
    user: 'x-dock-user',
    userName: 'x-dock-user-name',
    prefix: 'x-dock-prefix',
    csrf: 'x-dock-csrf',
    from: 'x-dock-from',
  },
  csrfValue: '1',
  /** 호스트가 스스로 답했다는 표시 (규격 5.4) */
  fromHost: 'host',
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  /** 브라우저 것 그대로 넘기는 요청 머리말 — 나머지는 버린다 (규격 5.2). 쿠키·Authorization·Origin·Referer가 여기 없다 */
  requestHeaders: ['accept', 'accept-language', 'content-type', 'content-length', 'last-event-id'],
  /** 모듈의 응답에서 넘기는 머리말 — 나머지는 버린다 (규격 5.3). Set-Cookie·Location·CSP가 여기 없다 */
  responseHeaders: ['content-type', 'content-length', 'content-disposition', 'cache-control', 'x-accel-buffering', 'retry-after'],
  /** `/dock/`의 모든 응답에 호스트가 붙이는 CSP — 규격 5.3의 글자 그대로다 (H-10) */
  csp: "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  /** 본문 상한 — 20 MiB (규격 5.1의 6) */
  bodyMaxBytes: 20 * 1024 * 1024,
  /** 칸을 넣고 이만큼 `ready`가 없으면 "불러오지 못했습니다"를 보인다 (규격 7.3) */
  readyTimeoutMs: 20_000,
  /** 살핌(`GET /_dock/health`)의 결과를 기억하는 시간 — 화면마다·요청마다 모듈을 두드리지 않는다 */
  healthCacheMs: 10_000,
  /** 살핌과 멈춤 알림을 기다리는 시간. 답을 기다리는 `WF_DOCK_TIMEOUT_MS`와 따로다 — 화면의 메뉴가 이것을 기다린다 */
  adminTimeoutMs: 5_000,
  /** 한 사용자가 동시에 여는 중계의 상한 — 넘으면 429 `TOO_MANY` */
  maxPerUser: 8,
  /** 열려 있는 중계의 세션을 다시 보는 주기 — 유휴·절대 만료에는 부를 버스가 없다(`RevocationBus`) */
  recheckMs: 60_000,
  /** 메뉴와 제목에 보이는 모듈의 이름 (규격 6절) */
  nameMaxChars: 40,
  /** `title` 글의 제목 (규격 7.3) */
  titleMaxChars: 100,
  /** `X-Dock-User-Name`의 상한 (규격 5.2) */
  userNameMaxBytes: 600,
  secretMinChars: 32,
} as const;

/**
 * 호스트가 스스로 답할 때의 코드·상태·문장 (규격 5.4). **아래 다섯은 규격의 표에 없는 것을 더했다**(규격 11절 — 더하기만 하는 변화): `NOT_FOUND`·`BAD_PATH`·
 * `METHOD`는 규격 5.1이 상태만 정하고 코드를 적지 않았고, `INTERNAL`은 우리 쪽 결함(세션을 읽지 못함), `TOO_MANY`는 동시 연결 상한이다. 문장은 모듈의 화면이 그대로 보일 수 있어 높임말이다
 */
export const DOCK_ERRORS = {
  OFF: { status: 404, message: '도우미를 쓰지 않습니다.' },
  AUTH: { status: 401, message: '로그인이 끝났습니다. 다시 로그인해 주세요.' },
  FORBIDDEN: { status: 403, message: '도우미를 쓸 수 없는 상태입니다. 비밀번호를 먼저 바꿔 주세요.' },
  CSRF: { status: 403, message: '이 화면에서 보낸 요청이 아니어서 받지 않았습니다.' },
  TOO_LARGE: { status: 413, message: '보내는 내용이 너무 큽니다. 20MB까지 보낼 수 있습니다.' },
  UPSTREAM_DOWN: { status: 502, message: '도우미에 연결하지 못했습니다.' },
  BAD_UPSTREAM: { status: 502, message: '도우미가 약속과 다른 답을 했습니다.' },
  UPSTREAM_TIMEOUT: { status: 504, message: '도우미가 제때 답하지 않았습니다.' },
  NOT_FOUND: { status: 404, message: '없는 주소입니다.' },
  BAD_PATH: { status: 400, message: '주소가 올바르지 않습니다.' },
  METHOD: { status: 405, message: '받지 않는 요청 방식입니다.' },
  INTERNAL: { status: 500, message: '잠시 뒤에 다시 해 주세요.' },
  TOO_MANY: { status: 429, message: '도우미를 너무 많이 열어 두었습니다. 다른 탭을 닫고 다시 해 주세요.' },
} as const;
export type DockErrorCode = keyof typeof DOCK_ERRORS;

/** 이 주소가 도킹의 것인가 — `/dock`과 `/dock/…`. 대소문자·인코딩을 풀지 않는다: 다른 모양은 도킹이 아니라 호스트의 화면이 답한다(모듈에 가지 않는다) */
export function isDockUrl(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return path === DOCK.prefix || path.startsWith(`${DOCK.prefix}/`);
}

export type DockTarget = { ok: true; /** 모듈에 보낼 주소(질의까지) */ url: string; /** 질의를 뺀 주소 */ rest: string } | { ok: false; error: 'NOT_FOUND' | 'BAD_PATH' };

/** 되풀이해 푸는 횟수의 상한 — 정상 주소는 한 번이면 끝난다 */
const MAX_DECODES = 5;

/** 깨진 `%`는 글자로 두고 나머지만 푼다 — 너그러운 해석기가 읽을 모양이다 */
function decodeLoosely(form: string): string {
  return form.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run.replace(/%[0-7][0-9a-f]/gi, (c) => String.fromCharCode(parseInt(c.slice(1), 16)));
    }
  });
}

/**
 * 주소를 푼 모양 전부 — 모듈(이나 그 앞의 무엇)이 몇 번을 풀든 판정이 같게. 처음부터 깨졌거나 끝없이 풀리면 `null`이다.
 * 둘째부터 깨진 것은 거절하지 않는다 — `100%25`는 글자 `100%`다. **거기서 멈추지도 않는다**: 깨진 조각 하나를 섞어 `%255fdock`을 숨길 수 있다
 */
function decodedForms(rest: string): string[] | null {
  const forms = [rest];
  for (let i = 0; i < MAX_DECODES; i++) {
    const last = forms[forms.length - 1];
    let next: string;
    try {
      next = decodeURIComponent(last);
    } catch {
      if (i === 0) return null;
      next = decodeLoosely(last);
    }
    if (next === last) return forms;
    forms.push(next);
  }
  return null;
}

/** 조각마다 `;` 뒤를 뗀 모양을 더한다 — `..;x`를 `..`로 읽는 서버가 있다(경로 매개변수) */
function withoutParams(forms: readonly string[]): string[] {
  return forms.flatMap((f) => (f.includes(';') ? [f, f.replace(/;[^/]*/g, '')] : [f]));
}

/** 이 모양이 모듈의 다른 자리로 새는가 — 역슬래시·제어 글자·`.`/`..` 조각, 그리고 `//호스트/…`(주소 해석이 첫 조각을 호스트로 읽어 뒤의 `/_dock`이 드러난다) */
function escapes(form: string): boolean {
  // eslint-disable-next-line no-control-regex -- 제어 글자를 막는 것이 이 판정이다
  if (/[\\\u0000-\u001F\u007F]/.test(form)) return true;
  if (form.startsWith('//')) return true;
  return form.split('/').some((s) => s === '.' || s === '..');
}

/**
 * `/dock/<나머지>?<질의>` → 모듈의 `/<나머지>?<질의>` (규격 4절 — H-01·H-06). **정규화되지 않은 원래 주소**(`req.url`)를 넘긴다 — 라우터가 접거나 푼 주소로
 * 판정하면 모듈이 받는 것과 다르다. 넘길 때는 앞머리만 떼고 나머지는 글자 그대로다
 */
export function dockTarget(url: string): DockTarget {
  const at = url.indexOf('?');
  const path = at < 0 ? url : url.slice(0, at);
  const query = at < 0 ? '' : url.slice(at);
  if (!path.startsWith(`${DOCK.prefix}/`)) return { ok: false, error: 'NOT_FOUND' };
  const rest = path.slice(DOCK.prefix.length);
  // 빈칸·제어 글자·조각(#)은 주소에 올 수 없다 — Node의 요청이 던지거나 모듈이 거기서 주소를 자른다
  if (!/^[\u0021-\u00FF]*$/.test(url) || path.includes('#') || query.includes('#')) return { ok: false, error: 'BAD_PATH' };
  const decoded = decodedForms(rest);
  if (!decoded) return { ok: false, error: 'BAD_PATH' };
  const forms = withoutParams(decoded);
  // **관리 주소는 대소문자·인코딩·앞의 빈 조각을 가리지 않고 막는다** — 넘기지 않는 것이 규칙이라 넓게 잡는다
  const admin = forms.some((f) => /^\/+_dock/i.test(f));
  if (forms.some((f) => escapes(admin ? f.replace(/^\/+/, '/') : f))) return { ok: false, error: 'BAD_PATH' };
  if (admin) return { ok: false, error: 'NOT_FOUND' };
  return { ok: true, url: rest + query, rest };
}

/**
 * 질문을 보내는 주소인가 — `POST api/sessions/{번호}/prompt` (규격 4절 6, 감사용). 맞으면 그 대화의 번호, 아니면 `null`.
 * **넓게 본다**: 인코딩·겹친 빗금·끝의 빗금·대소문자가 달라도 질문으로 친다 — 모듈이 같은 주소로 읽으면 기록 없이 묻는 길이 된다. 모듈이 몇 번 풀지 모르므로
 * **어느 모양 하나라도** 맞으면 질문이다(다 푼 모양만 보면 번호에 든 `%2F`가 조각을 갈라 놓친다). 적는 번호는 가장 많이 푼 것이고 보이는 ASCII로만 적는다
 */
export function askSessionId(method: string, rest: string): string | null {
  if (method !== 'POST') return null;
  for (const form of withoutParams(decodedForms(rest) ?? [rest]).reverse()) {
    const id = /^\/api\/sessions\/([^/]+)\/prompt\/?$/i.exec(form.replace(/\/{2,}/g, '/'))?.[1];
    if (id) return id.replace(/[^\u0021-\u007E]+/g, (c) => encodeURIComponent(c));
  }
  return null;
}

export function isAskPath(method: string, rest: string): boolean {
  return askSessionId(method, rest) !== null;
}

type RawHeaders = Readonly<Record<string, string | string[] | undefined>>;

function pick(headers: RawHeaders, names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const v = headers[name];
    // 같은 이름이 여럿이면 어느 것이 맞는지 모른다 — 버린다
    if (typeof v === 'string') out[name] = v;
  }
  return out;
}

/** 브라우저의 요청 머리말에서 넘길 것만 (규격 5.2, H-03). 이름은 Node가 주는 대로 소문자다 */
export function filterRequestHeaders(headers: RawHeaders): Record<string, string> {
  return pick(headers, DOCK.requestHeaders);
}

/** 모듈의 응답 머리말에서 넘길 것만 (규격 5.3, H-09) */
export function filterResponseHeaders(headers: RawHeaders): Record<string, string> {
  return pick(headers, DOCK.responseHeaders);
}

/** 표시 이름을 퍼센트 인코딩한다 — 600바이트까지 (규격 5.2). 글자 가운데서 자르지 않는다. 비면 `null`(머리말을 붙이지 않는다) */
export function encodeDockUserName(name: string): string | null {
  let out = '';
  for (const ch of name) {
    let enc: string;
    try {
      enc = encodeURIComponent(ch);
    } catch {
      continue; // 짝 없는 대리 글자
    }
    if (out.length + enc.length > DOCK.userNameMaxBytes) break;
    out += enc;
  }
  return out || null;
}

/** 모듈의 주소(`WF_DOCK_URL`)가 틀렸으면 까닭, 맞으면 `null`. `http(s)`의 호스트와 포트까지만 — 앞머리를 뗀 주소를 그 뒤에 그대로 붙인다 */
export function dockUrlProblem(raw: string): string | null {
  const value = raw.trim();
  if (/[?#\\]/.test(value)) return '주소에 질의(?)·조각(#)·역슬래시를 넣지 않는다 — http://호스트:포트까지만 적는다';
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return '주소 형식이 아니다 — http://호스트:포트 모양으로 적는다';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '주소는 http 또는 https여야 한다';
  if (u.username || u.password) return '주소에 사용자 정보(아이디·비밀번호)를 넣지 않는다 — 비밀 글은 WF_DOCK_SECRET에 적는다';
  if (u.pathname !== '/') return '주소에 경로를 붙이지 않는다 — http://호스트:포트까지만 적는다';
  return null;
}

/** 비밀 글(`WF_DOCK_SECRET`)이 틀렸으면 까닭 — 요청 머리말로 나가므로 보이는 ASCII만. **까닭에 값을 싣지 않는다** */
export function dockSecretProblem(value: string): string | null {
  if (value.length < DOCK.secretMinChars) return `${DOCK.secretMinChars}자 이상 (openssl rand -hex 32)`;
  if (!/^[\u0021-\u007E]+$/.test(value)) return '빈칸 없는 영문·숫자·기호만 쓴다 (openssl rand -hex 32)';
  return null;
}

/** 남이 준 글을 화면에 보일 한 줄로 — 제어 글자를 빼고 앞뒤 빈칸을 떼고 글자 수로 자른다 */
function shownText(value: string, max: number): string {
  // eslint-disable-next-line no-control-regex -- 제어 글자를 지우는 것이 이 함수다
  const one = value.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]+/g, ' ').trim();
  return [...one].slice(0, max).join('').trim();
}

/**
 * 모듈의 살핌 답(`GET /_dock/health`, 규격 6절)을 읽는다. 모양이 아니면 `null`(닿지 않은 것과 같다), 판이 다르면 `contract: false`.
 * 모르는 칸은 버린다 — 더하기만 하는 변화는 판을 올리지 않는다(규격 11절)
 */
export function parseDockHealth(data: unknown): { contract: true; name: string | null } | { contract: false } | null {
  const r = z.object({ ok: z.literal(true), contract: z.unknown().optional(), name: z.unknown().optional() }).safeParse(data);
  if (!r.success) return null;
  if (r.data.contract !== DOCK.contract) return { contract: false };
  const name = typeof r.data.name === 'string' ? shownText(r.data.name, DOCK.nameMaxChars) : '';
  return { contract: true, name: name || null };
}

export const DOCK_STATUS_REASONS = ['ok', 'down', 'contract'] as const;

/**
 * `GET /api/dock/status`의 답 (FR-2806). 모듈의 주소·판 번호는 싣지 않는다.
 * - `enabled` 도킹을 켠 설치인가. **거짓이면 예전 'LLM 질문'을 그린다** — 그때 `ok`는 거짓, `reason`은 `down`이고 뜻이 없다
 * - `name` 메뉴·제목에 보일 이름. 모듈이 알린 이름이고, 닿지 않거나 판이 다르면 설정의 `WF_DOCK_NAME`이다
 * - `reason` `ok`(칸을 넣는다) · `down`(닿지 않는다) · `contract`(규격 판이 다르다 — 칸을 넣지 않는다)
 */
export const dockStatusSchema = z.object({
  enabled: z.boolean(),
  ok: z.boolean(),
  name: z.string(),
  reason: z.enum(DOCK_STATUS_REASONS),
});
export type DockStatus = z.infer<typeof dockStatusSchema>;

export type DockTheme = 'light' | 'dark';

const base = { dock: z.literal(DOCK.contract) };
const dockMessageSchema = z.discriminatedUnion('type', [
  // 이름·판이 빠졌다고 "불러오지 못했다"로 만들지 않는다 — `ready`는 왔다는 것이 뜻이다
  z.object({ ...base, type: z.literal('ready'), name: z.string().optional(), version: z.string().optional() }),
  z.object({ ...base, type: z.literal('title'), title: z.string().transform((v) => shownText(v, DOCK.titleMaxChars)) }),
  z.object({ ...base, type: z.literal('login') }),
]);
/** 모듈 → 호스트의 글 (규격 7.3) */
export type DockMessage = z.infer<typeof dockMessageSchema>;

/**
 * 칸에서 온 글을 읽는다. 판이 다르거나 모르는 `type`이면 `null` — 버린다(오류가 아니다).
 * **보낸 곳은 여기서 보지 않는다** — `event.origin`과 `event.source`는 부르는 쪽이 먼저 본다(H-15)
 */
export function parseDockMessage(data: unknown): DockMessage | null {
  const r = dockMessageSchema.safeParse(data);
  return r.success ? r.data : null;
}

/** 호스트 → 모듈의 글 — 밝게·어둡게 (규격 7.3) */
export function dockThemeMessage(theme: DockTheme): { dock: 1; type: 'theme'; theme: DockTheme } {
  return { dock: DOCK.contract, type: 'theme', theme };
}

/** 칸의 주소 (규격 4절 5) */
export function dockFrameSrc(theme: DockTheme): string {
  return `${DOCK.prefix}/?theme=${theme}`;
}
