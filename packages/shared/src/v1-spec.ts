import { z } from 'zod';
import { requiredScopes } from './api-token';
import { API_RATE_LIMITS, API_TOKEN_LIMITS } from './constants';
import { policyRangeOf, V1_FIELD_DOCS, V1_RESPONSE_DOCS } from './v1-field-docs';
import {
  chatMessageSchema,
  chatMessagesQueryDto,
  chatReadSchema,
  chatRoomCreatedSchema,
  chatRoomSchema,
  chatSentSchema,
  chatUserSchema,
  chatUserSearchDto,
  createChatRoomDto,
  inviteChatMembersDto,
  markChatReadDto,
  sendChatMessageDto,
} from './chat';
import {
  auditQueryDto,
  createUserDto,
  listLimitDto,
  listUsersDto,
  policyPatchDto,
  updateUserRoleDto,
  userGrantsDto,
} from './schemas';
import {
  V1_DEFAULTS,
  v1AddMemberDto,
  v1CategoryDto,
  v1CommentDto,
  v1CommentUpdateDto,
  v1CreatePageDto,
  v1CreateSpaceDto,
  v1DownloadQuery,
  v1LabelDto,
  v1MemberRoleDto,
  v1MovePageDto,
  v1ExportQuery, v1PageQuery, v1PageTreeQuery,
  v1SearchQuery,
  v1LabelPagesQuery,
  v1CommentListQuery,
  v1SpaceListQuery,
  v1SpaceStatusDto,
  v1TemplateDto,
  v1TemplateUpdateDto,
  v1UpdatePageDto,
  v1UpdateSpaceDto,
  v1UploadDto,
  V1_VERSION_NO_MAX,
} from './v1';
import {
  v1Attachment,
  v1AuditEvent,
  v1Category,
  v1Comment,
  v1Count,
  v1Diff,
  v1ErrorSchema,
  v1Items,
  v1Label,
  v1Member,
  v1MovedPage,
  v1Notification,
  v1Ok,
  v1Page,
  v1PageRestored,
  v1PageTree,
  v1Truncated,
  v1Policy,
  v1SearchHit,
  v1Space,
  v1Template,
  v1TrashPage,
  v1TrashSpace,
  v1User,
  v1UserList,
  v1Version,
  v1VersionSummary,
} from './v1-responses';


/**
 * 공개 API v1의 **OpenAPI 명세** (A등급, docs/spinoff/public-api 설계서 FR-2220·2221·2224 · 계획서 4.3절).
 *
 * 두 가지로 이루어진다. ① `V1_OPERATIONS` — 경로마다 한 줄: 메서드·경로·설명과 **이미 있는 zod 스키마**(요청 `v1.ts`·`schemas.ts`, 응답 `v1-responses.ts`).
 * ② `buildOpenApi` — 그것을 OpenAPI 3.1 문서로 바꾸는 순수 함수. 요청·응답 모양을 손으로 다시 쓰지 않으므로 코드와 명세가 어긋나지 않고, 기본값(`default`)도
 * `V1_DEFAULTS` 한 곳에서 나온다(FR-2224). 경로 표가 실제 컨트롤러와 같은지는 api의 계약 시험이 양방향으로 본다(FR-2221).
 *
 * 이 명세를 읽는 쪽은 사람과 **사내 LLM 서비스(에이전트)** 다 — 그래서 요약·설명은 "어느 경로를 언제 쓰나"를 말한다.
 */

export type V1Op = {
  /** `모듈.동작` — 도구 이름으로 쓰기 좋다 */
  id: string;
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  /** `/api/v1`을 뺀 경로. 칸은 `{이름}`(컨트롤러의 `:이름`과 같다) */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** 토큰에 `admin` scope가 더 필요하다 */
  admin?: boolean;
  /** 토큰이 필요 없다 */
  public?: boolean;
  /** 이 동작이 409를 줄 수 있는 까닭 — 없으면 읽기는 409가 없고, 쓰기는 일반 문구를 쓴다 */
  conflict?: string;
  params?: Record<string, { kind: 'uuid' | 'integer' | 'string'; description: string }>;
  query?: z.ZodType;
  body?: z.ZodType;
  /** 파일 올리기(multipart) — 파일 칸(`file`)은 늘 필수다. `body`도 있으면 JSON으로도 올릴 수 있다 */
  multipart?: z.ZodType;
  response: z.ZodType | { contentType: string; description: string };
};

export type OpenApiInfo = { title: string; version: string; description: string };

type Json = Record<string, unknown>;

/** zod → JSON Schema. 입력은 받는 모양(변환 전)을, 출력은 내보내는 모양을 말한다. `$schema`는 뗀다(문서 한 곳에만 있으면 된다) */
function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): Json {
  const s = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json;
  delete s.$schema;
  return s;
}

/** 칸의 설명 — 코드가 붙인 것이 먼저, 없으면 칸 설명 표(`V1_FIELD_DOCS`)에서 `동작id.칸`, `칸` 차례로 */
const fieldDoc = (opId: string, field: string): string | undefined => V1_FIELD_DOCS[`${opId}.${field}`] ?? V1_FIELD_DOCS[field];

/** 요청 본문의 칸마다 빠진 설명을 채운다. 정책 정수 칸은 진짜 허용 범위도 적는다 */
function describeFields(schema: Json, opId: string, mode: 'body' | 'response' = 'body'): void {
  const root = schema as { items?: Json; allOf?: Json[]; anyOf?: Json[]; oneOf?: Json[] };
  if (root.items) describeFields(root.items, opId, mode);
  for (const list of [root.allOf, root.anyOf, root.oneOf]) for (const sub of list ?? []) describeFields(sub, opId, mode);
  const props = (schema as { properties?: Record<string, Json> }).properties;
  for (const [name, p] of Object.entries(props ?? {})) {
    if (!p.description) {
      const d = mode === 'response' ? V1_RESPONSE_DOCS[name] : (V1_FIELD_DOCS[`${opId}.body.${name}`] ?? V1_FIELD_DOCS[`body.${name}`] ?? fieldDoc(opId, name));
      if (d) p.description = d;
    }
    const range = opId === 'settings.update' ? policyRangeOf(name) : undefined;
    if (range && p.type === 'integer') {
      p.minimum = range.min;
      p.maximum = range.max;
    }
    describeFields(p, opId, mode);
    if (p.items) describeFields(p.items as Json, opId, mode);
  }
}

const PATH_CALLS = /\{(\w+)\}/g;
const ERROR_REF = { $ref: '#/components/schemas/Error' };
const ERRORS: Record<string, string> = {
  '400': '입력이 틀렸다 — `error.code`와 `error.message`가 까닭을 말한다',
  '401': '토큰이 없거나 쓸 수 없다(만료·폐기·정지) — `TOKEN_*`',
  '403': 'scope가 모자라거나(`INSUFFICIENT_SCOPE`) 사람의 권한이 없다(`FORBIDDEN`) — 토큰은 사람보다 더 할 수 없다',
  '404': '없거나 볼 수 없다 — 둘을 구별하지 않는다',
  '429': '토큰별 빈도 제한을 넘었다 — `Retry-After`(초)만큼 기다린다',
};
const CONFLICT_GENERIC = '요청이 지금의 상태와 맞지 않는다 — `error.code`와 `error.message`가 까닭을 말한다(다시 읽어 상태를 확인한 뒤 고쳐서 보낸다)';
const CONFLICTS = {
  update: '`VERSION_CONFLICT` — `baseVersionNo`가 지금 버전과 다르다(그 사이 누가 고쳤다). `error.details.currentVersionNo`가 지금 버전이다: 페이지를 다시 읽어 내 고침을 합친 뒤 그 버전을 `baseVersionNo`로 다시 보낸다. `PAGE_BEING_EDITED` — 사람이 실시간으로 편집 중이다: 잠시 뒤 다시 시도한다',
  editing: '`PAGE_BEING_EDITED` — 사람이 이 페이지를 실시간으로 편집 중이라 건드리지 않는다. 잠시 뒤 다시 시도한다',
  space: '`SPACE_AMBIGUOUS` — 같은 이름의 스페이스가 여럿이다. `error.details.candidates`의 id로 다시 부른다',
  grants: '`expected`가 서버의 지금 위임 목록과 다르다(그 사이 누가 바꿨다) — 다시 읽어 보고 보낸다',
} as const;

const errorResponses = (op: V1Op): Json => {
  const out: Json = {};
  for (const [code, description] of Object.entries(ERRORS)) out[code] = { description, content: { 'application/json': { schema: ERROR_REF } } };
  const conflict = op.conflict ?? (op.method !== 'get' ? CONFLICT_GENERIC : undefined);
  if (conflict) out['409'] = { description: conflict, content: { 'application/json': { schema: ERROR_REF } } };
  return out;
};

const PARAM_SCHEMA = {
  uuid: { type: 'string', format: 'uuid' },
  // 정수 경로 칸은 버전 번호뿐이다 — 서버가 보는 범위(`v1VersionNo`)와 같게
  integer: { type: 'integer', minimum: 1, maximum: V1_VERSION_NO_MAX },
  string: { type: 'string' },
} as const;

function parametersOf(op: V1Op): Json[] {
  const named = [...op.path.matchAll(PATH_CALLS)].map((m) => m[1]!);
  const declared = Object.keys(op.params ?? {});
  for (const n of named) if (!declared.includes(n)) throw new Error(`${op.id}: 경로의 {${n}}를 params에 설명하지 않았다`);
  for (const n of declared) if (!named.includes(n)) throw new Error(`${op.id}: params의 ${n}가 경로에 없다`);

  const out: Json[] = named.map((n) => {
    const p = op.params![n]!;
    return { name: n, in: 'path', required: true, description: p.description, schema: { ...PARAM_SCHEMA[p.kind] } };
  });
  if (op.query) {
    const s = jsonSchema(op.query, 'input') as { properties?: Record<string, Json>; required?: string[] };
    for (const [name, schema] of Object.entries(s.properties ?? {})) {
      const { description, ...rest } = schema as { description?: string };
      const doc = description ?? fieldDoc(op.id, name);
      out.push({ name, in: 'query', required: (s.required ?? []).includes(name), ...(doc ? { description: doc } : {}), schema: rest });
    }
  }
  return out;
}

function requestBodyOf(op: V1Op): Json | undefined {
  const content: Json = {};
  if (op.body) {
    const schema = jsonSchema(op.body, 'input');
    describeFields(schema, op.id);
    content['application/json'] = { schema };
  }
  if (op.multipart) {
    const s = jsonSchema(op.multipart, 'input') as { properties?: Json; required?: string[] };
    describeFields(s as Json, op.id);
    content['multipart/form-data'] = {
      schema: { type: 'object', properties: { file: { type: 'string', format: 'binary', description: '올릴 파일 — 이름은 파일 부분의 이름을 쓴다. 허용 확장자·크기는 `GET /settings/policy`' }, ...(s.properties ?? {}) }, required: ['file', ...(s.required ?? [])] },
    };
  }
  return Object.keys(content).length > 0 ? { required: true, content } : undefined;
}

function responseOf(op: V1Op): Json {
  const r = op.response;
  if (r instanceof z.ZodType) {
    const schema = jsonSchema(r, 'output');
    describeFields(schema, op.id, 'response');
    return { description: '성공', content: { 'application/json': { schema } } };
  }
  return { description: r.description, content: { [r.contentType]: { schema: { type: 'string' } } } };
}

/** 경로 표를 OpenAPI 3.1 문서로. 칸이 어긋나거나 같은 경로·operationId가 둘이면 만들지 않는다 — 조용히 하나가 가려지면 에이전트가 못 부르는 경로가 생긴다 */
export function buildOpenApi(ops: readonly V1Op[], info: OpenApiInfo): object {
  const paths: Record<string, Record<string, Json>> = {};
  const ids = new Set<string>();
  for (const op of ops) {
    if (ids.has(op.id)) throw new Error(`operationId가 겹친다: ${op.id}`);
    ids.add(op.id);
    if (paths[op.path]?.[op.method]) throw new Error(`같은 경로·메서드가 둘이다: ${op.method.toUpperCase()} ${op.path}`);

    const parameters = parametersOf(op);
    const requestBody = requestBodyOf(op);
    const entry: Json = {
      operationId: op.id,
      tags: [op.tag],
      summary: op.summary,
      ...(op.description ? { description: op.description } : {}),
      security: op.public ? [] : [{ bearerAuth: requiredScopes(op.method, op.admin === true) }],
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      // 성공 코드는 서버와 같게 — Nest는 POST에 201, 나머지에 200을 준다(v1에는 `@HttpCode`로 바꾸는 곳이 없다)
      responses: { [op.method === 'post' ? '201' : '200']: responseOf(op), ...(op.public ? {} : errorResponses(op)) },
    };
    (paths[op.path] ??= {})[op.method] = entry;
  }
  return {
    openapi: '3.1.0',
    info,
    servers: [{ url: '/api/v1' }],
    tags: [...new Set(ops.map((o) => o.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: '화면의 내 정보에서 발급한 API 토큰. `Authorization: Bearer <토큰>`' } },
      schemas: { Error: jsonSchema(v1ErrorSchema, 'output') },
    },
  };
}

// ---- 경로 표 ----

const id = (description: string) => ({ kind: 'uuid' as const, description });
const text = (description: string) => ({ kind: 'string' as const, description });
const int = (description: string) => ({ kind: 'integer' as const, description });
const array = <T extends z.ZodType>(t: T) => z.array(t);
const pageId = { pageId: id('페이지의 id') };
const pid = { id: id('페이지의 id') };
const sid = { id: id('스페이스의 id') };
const uid = { id: id('사용자의 id') };
const formatNote = '`format`(쿼리)으로 본문 형식을 고른다 — markdown(기본)·json·text.';

const exportQuery = v1ExportQuery;

export const V1_OPERATIONS: V1Op[] = [
  // ---- 페이지 ----
  { id: 'pages.tree', method: 'get', path: '/pages', tag: 'pages', conflict: CONFLICTS.space, summary: '스페이스의 페이지 목록(트리)', description: '스페이스 하나의 페이지를 본문 없이 돌려준다. 각 항목의 `parentId`·`position`으로 트리를 그린다. 많으면 `limit`에서 잘리고 `truncated`가 true다(`total`은 전체 수) — 잘린 목록의 일부 항목은 부모가 빠져 있을 수 있다. 본문은 `GET /pages/{id}`로 읽는다. 항목마다 만든 사람·마지막으로 고친 사람(id·아이디·이름)과 만든 때가 온다. 만든 사람(`createdBy`)·마지막으로 고친 사람(`updatedBy`)을 아이디(username)나 id로 주면 그 사람의 페이지만 — 없는 사람은 404 `USER_NOT_FOUND`.', query: v1PageTreeQuery, response: v1PageTree },
  { id: 'pages.get', method: 'get', path: '/pages/{id}', tag: 'pages', summary: '페이지 읽기', description: `페이지 하나를 본문과 함께 읽는다. 조상 경로(\`ancestors\`)와 지금 버전 번호(\`currentVersionNo\`)가 함께 온다 — 고칠 때 기준 버전으로 쓴다. 만든 사람·마지막으로 고친 사람(id·아이디·이름)과 이 페이지에 건 제한의 단계(\`restriction\`)도 온다. 제한은 읽기만 한다 — 거는 것은 화면에서 한다. ${formatNote}`, params: pid, query: v1PageQuery, response: v1Page },
  { id: 'pages.create', method: 'post', path: '/pages', tag: 'pages', conflict: CONFLICTS.space, summary: '페이지 만들기', description: '필수는 `space`(이름이나 id)·`title`·`body`뿐이다. 부모를 안 주면 맨 위, 위치는 맨 끝에 만들고 서버가 정한 값을 응답이 말한다. 본문은 마크다운이 기본이다(`format`=json이면 문서 객체). 원시 HTML·이 위키의 첨부가 아닌 그림·허용 밖 링크는 400이다.', body: v1CreatePageDto, query: v1PageQuery, response: v1Page },
  { id: 'pages.update', method: 'patch', path: '/pages/{id}', tag: 'pages', conflict: CONFLICTS.update, summary: '페이지 고치기', description: '고칠 것(`title`·`body`)만 보낸다 — 안 보낸 것은 그대로다. 기준 버전(`baseVersionNo`)은 **꼭** 보낸다 — 페이지를 읽을 때 받은 `currentVersionNo`다. 사람이 그 페이지를 실시간으로 편집 중이면 409 `PAGE_BEING_EDITED` — 편집이 끝난 뒤 다시 시도한다. 기준 버전이 어긋나면 409 `VERSION_CONFLICT`.', params: pid, body: v1UpdatePageDto, query: v1PageQuery, response: v1Page },
  { id: 'pages.move', method: 'patch', path: '/pages/{id}/move', tag: 'pages', conflict: CONFLICTS.editing, summary: '페이지 옮기기', description: '부모(`parentId`, null이면 맨 위)만 있으면 된다. 위치를 안 주면 형제의 맨 끝이다.', params: pid, body: v1MovePageDto, response: v1MovedPage },
  { id: 'pages.delete', method: 'delete', path: '/pages/{id}', tag: 'pages', conflict: CONFLICTS.editing, summary: '페이지 지우기(휴지통으로)', description: '휴지통으로 보낸다 — 보존 기간 안에는 `POST /trash/pages/{id}/restore`로 되살린다.', params: pid, response: v1Ok },
  { id: 'pages.versions', method: 'get', path: '/pages/{id}/versions', tag: 'pages', summary: '버전 이력', description: '버전 번호·제목·고친 사람·시각의 목록(본문 없이). 본문은 버전 하나를 읽어 본다.', params: pid, response: array(v1VersionSummary) },
  { id: 'pages.version', method: 'get', path: '/pages/{id}/versions/{no}', tag: 'pages', summary: '옛 버전 읽기', description: `버전 하나의 본문을 읽는다. ${formatNote}`, params: { ...pid, no: int('버전 번호') }, query: v1PageQuery, response: v1Version },
  { id: 'pages.restoreVersion', method: 'post', path: '/pages/{id}/versions/{no}/restore', tag: 'pages', conflict: CONFLICTS.editing, summary: '옛 버전으로 되돌리기', description: '그 버전의 내용을 새 버전으로 더한다(이력은 지워지지 않는다). 편집 중이면 409 `PAGE_BEING_EDITED`.', params: { ...pid, no: int('되돌릴 버전 번호') }, query: v1PageQuery, response: v1Page },
  { id: 'pages.diff', method: 'get', path: '/pages/{id}/versions/{a}/diff/{b}', tag: 'pages', summary: '두 버전 비교', description: '`a` 버전에서 `b` 버전으로 무엇이 바뀌었는지 블록 단위로 돌려준다(추가·삭제·수정 수와 블록별 차이).', params: { ...pid, a: int('앞 버전 번호'), b: int('뒤 버전 번호') }, response: v1Diff },
  { id: 'pages.export', method: 'get', path: '/pages/{id}/export', tag: 'pages', summary: '페이지를 HTML 한 파일로 내보내기', description: '내려받는 파일(`Content-Disposition: attachment`)이다. 감사로그에 남는다.', params: pid, query: exportQuery, response: { contentType: 'text/html', description: 'HTML 한 파일' } },

  // ---- 스페이스·Crew ----
  { id: 'spaces.list', method: 'get', path: '/spaces', tag: 'spaces', summary: '스페이스 목록', description: '내가 볼 수 있는 스페이스. `q`로 이름을 찾고 `limit`으로 자른다 — 잘렸으면 `truncated`가 true다. 항목마다 만든 사람(id·아이디·이름)과 만든 때가 온다. `createdBy`(만든 사람)·`member`(든 사람)를 아이디(username)나 id로 주면 그 사람의 스페이스만 — 없는 사람은 404 `USER_NOT_FOUND`.', query: v1SpaceListQuery, response: v1Items(v1Space).extend({ truncated: v1Truncated }) },
  { id: 'spaces.get', method: 'get', path: '/spaces/{id}', tag: 'spaces', summary: '스페이스 하나', description: '내 역할(`myRole`)과 할 수 있는 일(`canWrite`·`canManageMembers`)이 함께 온다.', params: sid, response: v1Space },
  { id: 'spaces.create', method: 'post', path: '/spaces', tag: 'spaces', summary: '팀 스페이스 만들기', description: '필수는 `name`뿐이다. 종류는 팀, 설명은 빈 글, 분류는 없음이 기본이다. 분류는 **이름으로** 고르고 없는 이름이면 404와 고를 수 있는 이름을 돌려준다.', body: v1CreateSpaceDto, response: v1Space },
  { id: 'spaces.update', method: 'patch', path: '/spaces/{id}', tag: 'spaces', summary: '스페이스 이름·설명·분류 고치기', description: '고칠 것만 보낸다. 분류는 null이면 지운다.', params: sid, body: v1UpdateSpaceDto, response: v1Space },
  { id: 'spaces.setStatus', method: 'patch', path: '/spaces/{id}/status', tag: 'spaces', summary: '스페이스 중지·다시 쓰기', description: '`status`가 suspended면 중지, active면 다시 쓰기. 관리자가 건 중지는 권한을 받은 주인만 푼다. `takeover`는 주인이 건 중지를 관리자가 넘겨받을 때만(중지에만).', params: sid, body: v1SpaceStatusDto, response: v1Space },
  { id: 'spaces.delete', method: 'delete', path: '/spaces/{id}', tag: 'spaces', summary: '스페이스 지우기(휴지통으로)', description: '휴지통으로 보낸다. Crew가 둘 이상이면 주인도 못 지우고, 중지된 스페이스는 관리자(와 "스페이스 관리 전체"를 받은 사람)만 지운다 — 403. 그 사이 상태가 바뀌었으면 409. 되살리기는 `POST /trash/spaces/{id}/restore`(관리자만).', params: sid, response: v1Ok },
  { id: 'spaces.members', method: 'get', path: '/spaces/{id}/members', tag: 'spaces', summary: 'Crew 목록', params: sid, description: '스페이스에 들어 있는 사람과 역할(owner·editor·viewer).', response: array(v1Member) },
  { id: 'spaces.addMember', method: 'post', path: '/spaces/{id}/members', tag: 'spaces', summary: 'Crew에 사람 넣기', description: '사용자 이름(`username`)만 있으면 된다. 역할은 editor가 기본이다(owner 자리는 줄 수 없다). 바뀐 Crew 목록 전체를 돌려준다.', params: sid, body: v1AddMemberDto, response: array(v1Member) },
  { id: 'spaces.setMemberRole', method: 'patch', path: '/spaces/{id}/members/{ref}', tag: 'spaces', summary: 'Crew의 역할 바꾸기', description: '`ref`는 사람의 사용자 이름이나 id. 하나뿐인 owner는 내릴 수 없다. 바뀐 Crew 목록 전체를 돌려준다.', params: { ...sid, ref: text('사용자 이름이나 id') }, body: v1MemberRoleDto, response: array(v1Member) },
  { id: 'spaces.removeMember', method: 'delete', path: '/spaces/{id}/members/{ref}', tag: 'spaces', summary: 'Crew에서 빼기', description: '`ref`는 사용자 이름이나 id. 하나뿐인 owner는 뺄 수 없다. 바뀐 Crew 목록 전체를 돌려준다.', params: { ...sid, ref: text('사용자 이름이나 id') }, response: array(v1Member) },

  // ---- 분류 ----
  { id: 'categories.list', method: 'get', path: '/categories', tag: 'categories', summary: '분류 목록', description: '스페이스를 묶는 분류. 각 항목이 내가 이름을 바꾸거나 지울 수 있는지(`canRename`·`canDelete`)를 말한다.', response: array(v1Category) },
  { id: 'categories.create', method: 'post', path: '/categories', tag: 'categories', summary: '분류 만들기', description: '이름만 있으면 된다.', body: v1CategoryDto, response: v1Category },
  { id: 'categories.rename', method: 'patch', path: '/categories/{id}', tag: 'categories', summary: '분류 이름 바꾸기', description: '만든 사람과 관리자(남의 스페이스가 쓰면 관리자와 "분류 관리"를 받은 사람)만.', params: { id: id('분류의 id') }, body: v1CategoryDto, response: v1Category },
  { id: 'categories.delete', method: 'delete', path: '/categories/{id}', tag: 'categories', summary: '분류 지우기', description: '지우면 그 분류를 쓰던 스페이스는 분류 없음이 된다.', params: { id: id('분류의 id') }, response: v1Ok },

  // ---- 댓글 ----
  { id: 'comments.list', method: 'get', path: '/pages/{pageId}/comments', tag: 'comments', summary: '페이지의 댓글', description: `댓글과 답글(\`parentId\`)을 시간순으로. 쓴 사람은 이름(\`author\`)·id(\`authorId\`)·아이디(\`authorUsername\`)로 온다. \`author\`를 쿼리에 아이디나 id로 주면 그 사람의 댓글만 — 없는 사람은 404 \`USER_NOT_FOUND\`. ${formatNote}`, params: pageId, query: v1CommentListQuery, response: v1Items(v1Comment) },
  { id: 'comments.create', method: 'post', path: '/pages/{pageId}/comments', tag: 'comments', summary: '댓글 쓰기', description: '필수는 `body`뿐이다. 답글이면 `parentId`. 본문의 `@사용자`는 멘션이 되어 알림이 간다.', params: pageId, body: v1CommentDto, query: v1PageQuery, response: v1Comment },
  { id: 'comments.update', method: 'patch', path: '/comments/{id}', tag: 'comments', summary: '댓글 고치기', description: '내가 쓴 댓글만 고칠 수 있다. 본문 형식은 쓰기 형식(markdown·json)이다.', params: { id: id('댓글의 id') }, body: v1CommentUpdateDto, query: v1PageQuery, response: v1Comment },
  { id: 'comments.delete', method: 'delete', path: '/comments/{id}', tag: 'comments', summary: '댓글 지우기', description: '쓴 사람, 또는 그 스페이스에 쓸 수 있고 페이지를 지울 권한이 있는 사람만 지운다(중지된 스페이스에서는 아무도). 답글은 함께 지워지지 않는다.', params: { id: id('댓글의 id') }, response: v1Ok },

  // ---- 라벨 ----
  { id: 'labels.list', method: 'get', path: '/labels', tag: 'labels', summary: '모든 라벨', description: '쓰이는 라벨의 이름 목록.', query: listLimitDto, response: array(v1Label) },
  { id: 'labels.pages', method: 'get', path: '/labels/{name}/pages', tag: 'labels', summary: '라벨이 붙은 페이지', description: '그 라벨이 붙은, 내가 읽을 수 있는 페이지. 항목마다 만든 사람·마지막으로 고친 사람이 온다. 만든 사람(`createdBy`)·마지막으로 고친 사람(`updatedBy`)을 아이디(username)나 id로 주면 그 사람의 페이지만 — 없는 사람은 404 `USER_NOT_FOUND`.', params: { name: text('라벨 이름') }, query: v1LabelPagesQuery, response: v1Items(v1SearchHit) },
  { id: 'labels.forPage', method: 'get', path: '/pages/{pageId}/labels', tag: 'labels', summary: '페이지의 라벨', description: '그 페이지에 붙은 라벨.', params: pageId, response: array(v1Label) },
  { id: 'labels.attach', method: 'post', path: '/pages/{pageId}/labels', tag: 'labels', summary: '라벨 붙이기', description: '이름만 있으면 된다 — 없는 라벨이면 만든다. 이름은 소문자로 저장된다.', params: pageId, body: v1LabelDto, response: v1Label },
  { id: 'labels.detach', method: 'delete', path: '/pages/{pageId}/labels/{ref}', tag: 'labels', summary: '라벨 떼기', description: '`ref`는 라벨의 이름이나 id.', params: { ...pageId, ref: text('라벨의 이름이나 id') }, response: v1Ok },

  // ---- 첨부 ----
  { id: 'attachments.list', method: 'get', path: '/pages/{pageId}/attachments', tag: 'attachments', summary: '페이지의 첨부', description: '`href`는 본문에 넣는 주소다 — `[이름](주소)`면 사람이 눌러 받고, 그림 파일(png·jpg·gif·webp)이면 `![설명](주소)`로 본문에 그림이 보인다.', params: pageId, response: v1Items(v1Attachment) },
  { id: 'attachments.upload', method: 'post', path: '/pages/{pageId}/attachments', tag: 'attachments', summary: '첨부 올리기', description: 'JSON(`filename`·`content`·`encoding`: 글은 utf8, 바이너리는 base64)이나 multipart(`file`)로 올린다. 형식(mime)은 받지 않고 확장자에서 정한다. 종류·크기 규칙은 화면과 같다.', params: pageId, body: v1UploadDto, multipart: z.object({}), response: v1Attachment },
  { id: 'attachments.download', method: 'get', path: '/attachments/{id}', tag: 'attachments', summary: '첨부 받기', description: `기본은 바이너리 그대로다. \`format=json\`이면 글은 utf8, 바이너리는 base64로 JSON에 담는다(${V1_DEFAULTS.attachmentJsonMaxBytes}바이트까지 — 넘으면 413). 받은 일은 감사에 남는다.`, params: { id: id('첨부의 id') }, query: v1DownloadQuery, response: { contentType: 'application/octet-stream', description: '파일 내용. `format=json`이면 application/json의 { id, filename, mime, size, encoding, content }' } },
  { id: 'attachments.delete', method: 'delete', path: '/attachments/{id}', tag: 'attachments', summary: '첨부 지우기', description: '그 스페이스에 쓸 수 있는 사람, 또는 올린 사람이 지운다(중지된 스페이스에서는 아무도).', params: { id: id('첨부의 id') }, response: v1Ok },

  // ---- 검색 ----
  { id: 'search.find', method: 'get', path: '/search', tag: 'search', conflict: CONFLICTS.space, summary: '페이지 검색', description: '필수는 검색어(`q`)뿐이다 — 내가 읽을 수 있는 모든 스페이스에서 찾는다. `space`(이름이나 id)로 좁힌다. 없는 스페이스 이름은 빈 결과가 아니라 404 `SPACE_NOT_FOUND`다. 항목마다 만든 사람·마지막으로 고친 사람이 온다. 만든 사람(`createdBy`)·마지막으로 고친 사람(`updatedBy`)을 아이디(username)나 id로 주면 그 사람의 페이지만 — 없는 사람은 404 `USER_NOT_FOUND`. 모르는 쿼리 칸은 400.', query: v1SearchQuery, response: v1Items(v1SearchHit) },

  // ---- 템플릿 ----
  { id: 'templates.list', method: 'get', path: '/templates', tag: 'templates', summary: '페이지 템플릿 목록', description: `새 페이지의 본문으로 쓸 틀. 본문을 읽어 \`POST /pages\`의 \`body\`로 보내면 된다. ${formatNote}`, query: v1PageQuery, response: v1Items(v1Template) },
  { id: 'templates.create', method: 'post', path: '/templates', tag: 'templates', summary: '템플릿 만들기', description: '**관리자만.** 이름과 본문이면 된다(설명은 선택). 같은 이름·내용이면 있던 것을 돌려준다.', body: v1TemplateDto, query: v1PageQuery, response: v1Template },
  { id: 'templates.update', method: 'patch', path: '/templates/{id}', tag: 'templates', summary: '템플릿 고치기', description: '**관리자만.** 고칠 것만 보낸다. 설명은 null이면 지운다.', params: { id: id('템플릿의 id') }, body: v1TemplateUpdateDto, query: v1PageQuery, response: v1Template },
  { id: 'templates.delete', method: 'delete', path: '/templates/{id}', tag: 'templates', summary: '템플릿 지우기', description: '**관리자만** 지울 수 있다. 지운 템플릿은 되살릴 수 없다.', params: { id: id('템플릿의 id') }, response: v1Ok },

  // ---- 휴지통 ----
  { id: 'trash.pages', method: 'get', path: '/trash/pages', tag: 'trash', summary: '휴지통의 페이지', description: '내가 되살릴 수 있는 것만.', query: listLimitDto, response: v1Items(v1TrashPage) },
  { id: 'trash.restorePage', method: 'post', path: '/trash/pages/{id}/restore', tag: 'trash', summary: '페이지 되살리기', description: '부모가 없어졌으면 맨 위로 되살리고 `movedToRoot`가 참이다. 물려받던 보기 제한이 있었으면 그 페이지에 옮겨 적고 `restrictionCarried`가 참이다.', params: pid, response: v1PageRestored },
  { id: 'trash.spaces', method: 'get', path: '/trash/spaces', tag: 'trash', summary: '휴지통의 스페이스', description: '내가 되살릴 수 있는 것만.', query: listLimitDto, response: v1Items(v1TrashSpace) },
  { id: 'trash.restoreSpace', method: 'post', path: '/trash/spaces/{id}/restore', tag: 'trash', summary: '스페이스 되살리기', description: '**관리자만**(주인은 403).', params: sid, response: v1Ok },

  // ---- 알림 ----
  { id: 'notifications.list', method: 'get', path: '/notifications', tag: 'notifications', summary: '내 알림', description: '**자기 것만** 본다 — 사용자 id를 받는 경로가 없다.', query: listLimitDto, response: v1Items(v1Notification) },
  { id: 'notifications.unreadCount', method: 'get', path: '/notifications/unread-count', tag: 'notifications', summary: '안 읽은 알림 수', description: '내 안 읽은 알림의 수.', response: v1Count },
  { id: 'notifications.read', method: 'post', path: '/notifications/{id}/read', tag: 'notifications', summary: '알림 읽음 표시', description: '남의 알림이면 404.', params: { id: id('알림의 id') }, response: v1Ok },
  { id: 'notifications.readAll', method: 'post', path: '/notifications/read-all', tag: 'notifications', summary: '알림 모두 읽음', description: '읽음으로 바뀐 수를 돌려준다.', response: v1Count },

  // ---- 관리 (admin scope가 더 필요하다) ----
  { id: 'users.list', method: 'get', path: '/users', tag: 'admin', admin: true, summary: '사용자 목록', description: '이름·아이디로 찾고(`q`) 상태로 거르고(`status`) 나누어 읽는다(`limit`·`offset`, 전체 수는 `total`).', query: listUsersDto, response: v1UserList },
  { id: 'users.create', method: 'post', path: '/users', tag: 'admin', admin: true, summary: '사용자 만들기', description: '활성 계정과 개인 스페이스가 함께 생긴다(승인이 필요 없다). 비밀번호는 응답에 없다.', body: createUserDto, response: v1User },
  { id: 'users.approve', method: 'post', path: '/users/{id}/approve', tag: 'admin', admin: true, summary: '가입 승인', description: '승인 대기(`status: pending` — 가입 요청으로 생긴 계정)를 활성으로 바꾸고 개인 스페이스를 만든다. 승인 대기가 아니면 400이다 — `POST /users`로 만든 계정은 이미 활성이라 승인하지 않는다.', params: uid, response: v1User },
  { id: 'users.unlock', method: 'post', path: '/users/{id}/unlock', tag: 'admin', admin: true, summary: '잠금 해제', description: '로그인 실패로 잠긴 계정을 푼다.', params: uid, response: v1User },
  { id: 'users.suspend', method: 'post', path: '/users/{id}/suspend', tag: 'admin', admin: true, summary: '계정 정지', description: '그 사람의 세션·토큰·편집 연결이 그 자리에서 끊기고 로그인하지 못한다. 내용·감사는 남는다.', params: uid, response: v1User },
  { id: 'users.unsuspend', method: 'post', path: '/users/{id}/unsuspend', tag: 'admin', admin: true, summary: '정지 풀기', description: '정지한 계정을 활성으로 되돌린다.', params: uid, response: v1User },
  { id: 'users.terminateSessions', method: 'post', path: '/users/{id}/terminate-sessions', tag: 'admin', admin: true, summary: '세션 모두 끊기', description: '끊은 세션의 수를 돌려준다.', params: uid, response: v1Count },
  { id: 'users.setRole', method: 'patch', path: '/users/{id}/role', tag: 'admin', admin: true, summary: '역할 바꾸기', description: 'root만 root를 줄 수 있다. 자기가 할 수 없는 위임을 가진 사람은 바꾸지 못한다.', params: uid, body: updateUserRoleDto, response: v1User },
  { id: 'users.setGrants', method: 'put', path: '/users/{id}/grants', tag: 'admin', conflict: CONFLICTS.grants, admin: true, summary: '맡기는 권한 주고 거두기', description: '`grants`로 그 사람의 위임을 통째로 바꾼다. 받는 역할이 아니면 사라진다.', params: uid, body: userGrantsDto, response: v1User },
  { id: 'settings.get', method: 'get', path: '/settings/policy', tag: 'admin', admin: true, summary: '운영 정책값 읽기', description: '업로드 크기·허용 확장자·세션 시간·비밀번호 규칙·잠금·보존 기간 등. 서버의 천장(`uploadCeilingMb`)이 함께 온다.', response: v1Policy },
  { id: 'settings.update', method: 'patch', path: '/settings/policy', tag: 'admin', admin: true, summary: '운영 정책값 고치기', description: '고칠 값만 보낸다. 범위를 벗어나면 400. 감사 기록 단계는 시스템 관리자(root)만 바꾼다.', body: policyPatchDto, response: v1Ok },
  { id: 'audit.list', method: 'get', path: '/audit', tag: 'admin', admin: true, summary: '감사로그 읽기', description: '행위(`action`)·사람(`actorId`)·기간(`from`·`to`)·요청 번호(`requestId`)로 거른다. 읽기 전용이다(append-only) — 쓰는 경로는 없다. 응답을 `{items}`로 싼다(화면용은 배열).', query: auditQueryDto, response: v1Items(v1AuditEvent) },

  // ---- 명세 ----
  // ---- 채팅 (P21) ----
  { id: 'chat.rooms', method: 'get', path: '/chat/rooms', tag: 'chat', summary: '내 채팅 방 목록', description: '내가 참여한 방 — 마지막 메시지가 새로운 방이 앞이다(메시지가 없으면 만든 시각). 방마다 참여자·마지막 메시지·안 읽은 수(`unread`)가 있다. 새 메시지를 실시간으로 받으려면 머리말의 "채팅 실시간 연결"을 본다.', response: v1Items(chatRoomSchema) },
  { id: 'chat.createRoom', method: 'post', path: '/chat/rooms', tag: 'chat', conflict: '이 동작은 409를 주지 않는다(1:1 방이 이미 있으면 그 방을 `created=false`로 돌려준다)', summary: '채팅 방 만들기', description: '`kind`가 `direct`면 상대 한 사람과의 1:1 방, `group`이면 이름과 부를 사람들로 여럿 방을 만든다(만든 사람은 자동으로 든다). 1:1은 두 사람 사이에 하나뿐이라 순서와 상관없이 이미 있으면 그 방을 돌려준다. 방이 생기면 부른 사람의 연결에 `room` 프레임이 간다.', body: createChatRoomDto, response: chatRoomCreatedSchema },
  { id: 'chat.room', method: 'get', path: '/chat/rooms/{id}', tag: 'chat', summary: '채팅 방 하나', description: '참여한 방 하나 — 목록의 한 항목과 같은 모양이다. 참여자가 아니면 방이 있는지도 알려 주지 않고 404다.', params: { id: id('방의 id') }, response: chatRoomSchema },
  { id: 'chat.invite', method: 'post', path: '/chat/rooms/{id}/members', tag: 'chat', conflict: '이 동작은 409를 주지 않는다', summary: '여럿 방에 초대하기', description: '여럿 방(`group`)은 **참여자 누구나** 초대할 수 있다(만든 사람이 나가도 된다 — 참여자가 아니면 404, 1:1 방은 누구도 못 해 403 `DIRECT_ROOM`). 이미 든 사람은 그대로 두고, 부를 수 없는 사람(정지·승인 대기·없는 id)이 하나라도 있으면 404 `USER_NOT_FOUND`다. 초대된 사람의 연결에 `room` 프레임이 간다.', params: { id: id('방의 id') }, body: inviteChatMembersDto, response: chatRoomSchema },
  { id: 'chat.leave', method: 'delete', path: '/chat/rooms/{id}/members/me', tag: 'chat', conflict: '이 동작은 409를 주지 않는다', summary: '방에서 나가기', description: '내가 여럿 방에서 나간다 — 나간 뒤에는 그 방의 메시지를 읽지도 보내지도 못한다. 1:1 방은 나갈 수 없다(400 `DIRECT_ROOM`).', params: { id: id('방의 id') }, response: v1Ok },
  { id: 'chat.messages', method: 'get', path: '/chat/rooms/{id}/messages', tag: 'chat', summary: '방의 메시지 읽기', description: '결과는 늘 **번호(`seq`) 오름차순**이다. 번호를 안 주면 가장 새 메시지 `limit`개, `beforeSeq`면 그 이전, `afterSeq`면 그 이후 — 실시간 연결이 끊겼다 돌아오면 마지막으로 받은 `seq`를 `afterSeq`로 주어 놓친 것을 받는다(연결은 새 메시지만 보내 준다). 둘을 함께 주면 400.', params: { id: id('방의 id') }, query: chatMessagesQueryDto, response: v1Items(chatMessageSchema) },
  { id: 'chat.send', method: 'post', path: '/chat/rooms/{id}/messages', tag: 'chat', conflict: '이 동작은 409를 주지 않는다(같은 `clientMsgId`의 되풀이는 `duplicate=true`로 돌려준다)', summary: '메시지 보내기', description: '방에 평문 메시지를 보낸다. 방 안에서 번호가 매겨지고 참여자 모두의 실시간 연결에 `message` 프레임이 간다. 실시간 연결(`send` 프레임)을 쓸 수 없는 곳에서 쓴다. 끊겼다 다시 보낼 수 있으면 `clientMsgId`를 붙인다 — 같은 값은 한 번만 받는다. 채팅 쓰기는 공개 API의 쓰기 한도(분당 30)가 아니라 채팅 전용 한도(**사용자마다** 기본 분당 60 — 연결·토큰을 여럿 열어도 한 예산)를 쓴다. 넘으면 429 `RATE_LIMITED`와 `details.retryAfterSec`.', params: { id: id('방의 id') }, body: sendChatMessageDto, response: chatSentSchema },
  { id: 'chat.read', method: 'put', path: '/chat/rooms/{id}/read', tag: 'chat', conflict: '이 동작은 409를 주지 않는다', summary: '읽음 표시', description: '방에서 여기까지 읽었다고 표시한다 — 안 읽은 수(`unread`)가 줄어든다. 번호는 내려가지 않는다(더 작은 값을 주면 그대로 둔다). 방의 마지막 번호를 넘으면 마지막 번호로 줄인다.', params: { id: id('방의 id') }, body: markChatReadDto, response: chatReadSchema },
  { id: 'chat.users', method: 'get', path: '/chat/users', tag: 'chat', summary: '방에 부를 사람 찾기', description: '활성 사용자의 id와 표시 이름만 돌려준다(아이디·메일은 싣지 않는다). 나는 빠진다. `q`는 표시 이름의 일부, 이름 순이다. 방을 만들거나 초대할 `userId`를 여기서 얻는다.', query: chatUserSearchDto, response: v1Items(chatUserSchema) },
  { id: 'spec.openapi', method: 'get', path: '/openapi.json', tag: 'spec', public: true, summary: '이 명세(JSON)', description: '인증 없이 받는다. 이 문서 자체다. 같은 명세를 줄 단위로 읽고 비교하기 좋은 YAML로 받으려면 `GET /openapi.yaml`.', response: z.looseObject({ openapi: z.string() }) },
  { id: 'spec.openapiYaml', method: 'get', path: '/openapi.yaml', tag: 'spec', public: true, summary: '이 명세(YAML)', description: '인증 없이 받는다. 이 문서 자체를 키를 정렬한 YAML로 — 같은 코드는 늘 같은 글이라, 앞서 받은 것과 줄 단위로 비교하면 바뀐 경로·칸만 보인다. 받기 전에 `GET /openapi.sha256`으로 바뀌었는지 먼저 본다.', response: { contentType: 'application/yaml', description: '명세(YAML)' } },
  { id: 'spec.openapiHash', method: 'get', path: '/openapi.sha256', tag: 'spec', public: true, summary: '명세의 해시', description: '인증 없이 받는다. `GET /openapi.yaml` 글의 SHA-256(16진수 64자, 줄바꿈 없음)이다. 앞서 받은 값과 같으면 명세가 바뀌지 않았으니 다시 받지 않는다. 다르면 `openapi.yaml`을 받아 앞의 것과 비교한다.', response: { contentType: 'text/plain', description: 'SHA-256 16진수' } },
];

export const V1_OPENAPI_INFO: OpenApiInfo = {
  title: '워크플루언스 공개 API',
  version: '1.0.0',
  description: [
    '사내 위키(워크플루언스)의 기능을 프로그램·에이전트가 쓰는 REST API다. 화면과 같은 서비스·권한을 쓴다 — **토큰은 그 주인이 화면에서 할 수 있는 일을 넘지 못한다.**',
    '',
    '인증: 화면의 내 정보에서 토큰을 발급해 `Authorization: Bearer <토큰>`으로 보낸다(쿠키·CSRF 헤더는 필요 없다). scope는 read(읽기)·write(쓰기, read 포함)·admin(관리 경로에 **더** 필요).',
    `빈도 제한: 토큰마다 읽기 ${API_RATE_LIMITS.read.max}번·쓰기 ${API_RATE_LIMITS.write.max}번 / ${API_RATE_LIMITS.read.windowSec}초. 넘으면 429와 \`Retry-After\`.`,
    '오류: 모두 `{ "error": { "code", "message", "requestId" } }` 한 모양이다. 분기는 문장이 아니라 `code`로 한다. `requestId`를 알려 주면 운영자가 로그·감사에서 그 요청을 찾는다.',
    `본문: 읽기는 markdown(기본)·json·text, 쓰기는 markdown(기본)·json. 만들 때 필수는 대개 이름·제목·본문뿐이고 나머지는 서버가 기본값(예: 목록 ${V1_DEFAULTS.listLimit}개)으로 채워 응답이 그 값을 말한다.`,
    '주소: 이 명세를 받은 서버의 주소 + `/api/v1`. 경로는 모두 `/api/v1`을 뺀 꼴로 적었다.',
    `토큰: 사람이 화면(내 정보 → API 토큰)에서 발급·폐기한다 — 이 API에는 발급·폐기 경로가 없다. 유효기간은 발급할 때 고르며 기본 ${API_TOKEN_LIMITS.defaultDays}일·최대 ${API_TOKEN_LIMITS.maxDays}일, 사람마다 ${API_TOKEN_LIMITS.maxPerUser}개까지. 갱신은 없다 — 만료·폐기되면 사람이 새로 발급해 넘긴다. 비밀번호 변경·정지·강제 종료는 토큰을 모두 끊는다.`,
    '오류 코드 — 401: `TOKEN_MISSING`(헤더 없음)·`TOKEN_INVALID`(서명·형식이 틀림)·`TOKEN_UNKNOWN`(서명은 맞는데 그 번호·주인의 발급 기록이 없음)·`TOKEN_EXPIRED`(만료)·`TOKEN_REVOKED`(폐기)·`ACCOUNT_INACTIVE`(주인이 정지됨 등 활성이 아님) — 모두 사람이 새 토큰을 받거나 풀어야 하니 재시도하지 말고 멈춘다. 403: `INSUFFICIENT_SCOPE`·`FORBIDDEN`·`PASSWORD_CHANGE_REQUIRED`(주인이 화면에서 비밀번호를 바꿔야 토큰을 쓸 수 있음). 400: `INVALID_REQUEST`(`message`가 칸과 까닭을 말한다)·`INVALID_JSON`. 404: `NOT_FOUND`·`SPACE_NOT_FOUND` 등. 409: 각 동작의 409 설명을 본다. 413: `PAYLOAD_TOO_LARGE`·`TOO_LARGE_FOR_JSON`. 429: `RATE_LIMITED`. 503: `API_DISABLED`(서버에서 공개 API를 꺼 둠). 500: `INTERNAL` — `requestId`를 운영자에게 알린다.',
    '고칠 때: 페이지 고치기는 본문 **전체 교체**다(부분 수정이 없다). 읽은 `currentVersionNo`를 `baseVersionNo`로 꼭 보낸다 — 그래야 그 사이 남의 고침을 덮지 않는다(안 보내면 400). 같은 요청을 되풀이해도 중복을 막는 키는 없다: 만들기(POST)는 실패해도 만들어졌을 수 있으니 다시 보내기 전에 목록으로 확인한다.',
    '`format`: 쿼리의 `format`은 **응답**에 실을 본문 형식이고, 요청 본문의 `format`은 **보내는** `body`의 형식이다(둘은 따로 정한다). 마크다운은 원시 HTML·허용 밖 링크를 받지 않고 400이다. 그림 `![설명](주소)`은 첨부의 `href`만 받는다 — 그 첨부가 달린 페이지를 볼 수 있는 사람에게만 보인다. 할 일은 `- [ ]`·`- [x]`, 안내 상자는 `> [!NOTE]`·`[!TIP]`·`[!WARNING]`·`[!CAUTION]`로 시작하는 인용, 제목에서 만드는 목차는 `[TOC]` 한 줄이다.',
    '목록: 쪽 나누기가 없다. 모두 `limit`까지만 돌려주고(동작마다 최대값이 다르다) 넘는 것은 잘린다 — 많으면 스페이스·검색어·기간으로 조건을 좁혀 나누어 받는다. `GET /users`만 `offset`·`total`을 쓴다.',
    '채팅 실시간 연결: 사람 없이 도는 클라이언트(에이전트)는 WebSocket `GET /api/v1/chat/ws`(wss)로 새 메시지를 받고 보낸다 — OpenAPI가 WebSocket을 표현하지 못해 여기 적는다. 업그레이드 요청에 `Authorization: Bearer <토큰>`을 보낸다(토큰을 주소의 질의로 주면 401 — 주소는 로그에 남는다). 연결 하나로 내가 참여한 **모든 방**의 새 메시지가 온다. 토큰의 read가 있어야 연결되고(없으면 403), 메시지를 보내려면 write가 더 있어야 한다. 모든 프레임은 JSON 글 한 덩어리다.',
    '서버가 보내는 프레임(`type`): `hello`(연결 직후 한 번 — `userId`, 참여한 방 `roomIds`) · `message`(방의 새 메시지 — `roomId`·`seq`·`senderId`·`body`·`createdAt`, 내가 보낸 것도 온다) · `ack`(내가 보낸 `send`의 결과 — `clientMsgId`·`roomId`·`seq`·`createdAt`) · `room`(내가 방에 들었거나 나갔다(`change`=joined|left), 또는 내가 든 방의 참여자가 바뀌었다(`members`) — `roomId`와 `change`. 방이 새로 생기면 연결을 다시 열지 않아도 이 프레임이 온다) · `error`(보낸 것 하나를 거절 — `code`·`roomId`·`clientMsgId`, 연결은 그대로). 클라이언트가 보내는 프레임은 하나다: `{"type":"send","roomId":"…","body":"…","clientMsgId":"(선택)"}`. `error.code`: `EMPTY`·`TOO_LONG`·`BAD_CHAR`(본문) · `ROOM_NOT_FOUND`(참여하지 않은 방) · `INSUFFICIENT_SCOPE`(read 토큰) · `RATE_LIMITED`(사용자마다 분당 한도 — 기본 60. 연결·토큰을 여럿 열어도, REST로 보내도 한 예산).',
    '채팅 연결의 규칙: 모르는 `type`·모르는 칸·JSON이 아닌 글·바이너리·너무 큰 프레임(기본 64KiB)은 서버가 연결을 닫는다(close 코드 4400, 큰 것은 1009) — 같은 것을 다시 보내지 말고 프레임을 고친다. 토큰이 폐기·만료되거나 주인이 정지되거나 비밀번호 변경·강제 종료가 있으면 연결이 닫히고(4401) 다시 붙지 말고 새 토큰을 받는다. 같은 사용자의 연결이 상한(기본 5개)을 넘으면 가장 오래된 연결이 닫힌다(4409). 서버가 30초마다 ping을 보내니 WebSocket 라이브러리의 pong 자동 응답을 끄지 않는다. **연결은 새 메시지만 보낸다** — 끊겼다 돌아오면 방마다 마지막으로 받은 `seq` 이후를 `GET /chat/rooms/{id}/messages?afterSeq=<seq>&limit=200`으로 받아 메우되 **`limit`개가 다 오면 마지막 `seq`로 이어서 받고**(한 번에 `limit`개까지만 온다 — 아니면 가운데 구멍이 남는다), 같은 메시지가 둘 올 수 있으니 `(roomId, seq)`로 거른다. 연달아 보낸 `send`는 보낸 순서대로 번호를 받는다.',
    '이 API는 더하기만 한다(필드·경로 추가). 빼거나 뜻을 바꾸면 v2다.',
  ].join('\n'),
};
