import type { DocDiff } from './diff';
import { z } from 'zod';
import {
  API_TOKEN_LIMITS,
  API_TOKEN_SCOPES,
  type ApiTokenScope,
  ASSIGNABLE_MEMBER_ROLES,
  CATEGORY_NAME_MAX,
  COLLAB_LIMITS,
  LIST_PAGE_LIMIT,
  LIST_SEARCH_MAX,
  LLM_LIMITS,
  PAGE_RESTRICTIONS,
  PAGE_RESTRICTION_PEOPLE_MAX,
  REQUEST_ID_PATTERN,
  ROLES,
  SPACE_KINDS,
  SPACE_LIST_MAX,
  SPACE_MEMBER_ROLES,
  SPACE_STATUSES,
  USER_LIST_MAX,
  USER_LIST_PAGE,
  USER_STATUSES,
  type NotificationKind,
  type PageRestriction,
} from './constants';
import { normalizeScopes } from './api-token';
import { validateDocument, type DocNode } from './document';
import { normalizeLlmBaseUrl, type LlmStreamStatus } from './llm';
import { DELEGABLE_ACTIONS, type CategoryAccess, type DelegableAction, type PageAccess, type SpaceAccess } from './permissions';
import { POLICY_FLOOR } from './policy';

/** API 요청·응답 계약. 서버(zod 파이프)와 클라이언트(타입)가 같은 정의를 쓴다. */

export const documentSchema = z
  .unknown()
  .superRefine((v, ctx) => {
    const r = validateDocument(v);
    if (!r.ok) ctx.addIssue({ code: 'custom', message: `본문 검증 실패: ${r.errors.join('; ')}` });
  })
  .transform((v) => v as DocNode);

/**
 * 비밀번호 **계약**. 바닥(8자)만 본다.
 *
 * 세기(최소 길이·문자 종류)는 운영이 조절하는 값이라 **서비스가 살아 있는 정책값으로**
 * 판정한다 (`users.service.ts`의 `assertPasswordStrength`). 여기서 현재 정책을 강제하면
 * 파싱 시점에 굳어, 관리자가 기준을 **낮춰도** 영영 안 먹는다 (P4 자체 점검 2).
 */
export const passwordSchema = z.string().min(POLICY_FLOOR.passwordMinLength, `${POLICY_FLOOR.passwordMinLength}자 이상`);

export const usernameSchema = z.string().trim().regex(/^[a-z0-9._-]{2,64}$/, '소문자·숫자·._- 2~64자');
// zod 4의 z.email()은 검증만 하므로 정규화(trim·소문자)를 먼저 하고 파이프한다. TLD는 2자 이상이어야 통과한다
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('올바른 email 형식이 아니다'));
/**
 * **줄바꿈을 막는다.** 이 값은 멘션 메일의 제목에 들어간다 (P6 FR-753). 지금 발송은
 * JSON이라 무해하지만, 사내 메일 API가 제목을 SMTP 헤더로 옮기는 순간 헤더 인젝션이
 * 된다 (보류 18). **그 날 코드를 고칠 사람이 이 연결을 기억할 것이라고 기대하지 않는다**
 * (P6 보안 검토 참고 3).
 */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((v) => !/[\r\n]/.test(v), { message: '표시 이름에 줄바꿈을 넣을 수 없다' });

// ---- 인증·계정 ----

/**
 * **식별자 칸** — uuid 모양이면 대문자도 받고 **소문자로 돌려준다** (P14 반영분 점검 2). DB가 돌려주는 uuid는 소문자라, 받은 값을 그대로 두면
 * JS 비교·잠금 이름·방 이름에서 같은 것이 다른 값이 된다 — 대문자로 보낸 옮기기가 순환 판정(`checkMove`)을 지나 고리를 만들었다. 경계에서 한 번
 * 맞추고 안쪽은 소문자만 본다
 */
export const idSchema = z.uuid().toLowerCase();

export const loginDto = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
});
export type LoginDto = z.infer<typeof loginDto>;

export const signupDto = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export type SignupDto = z.infer<typeof signupDto>;

/** ID 찾기: email만으로는 계정 열거가 가능하므로 이름도 함께 요구한다 (prototype-v2 2절 3번) */
export const findIdDto = z.object({
  email: emailSchema,
  displayName: displayNameSchema,
});
export type FindIdDto = z.infer<typeof findIdDto>;

/**
 * **비밀번호 찾기** — 관리자에게 초기화 요청과 내 email로 재설정 링크가 **같은 두 칸**을 받는다 (P19 FR-2000 — 사용자 원문 3번 "사용자의 이름과 처음에
 * 입력한 이메일", 답 "이름은 표시 이름"). 예전(P1 FR-209a·P17)의 초기화 요청은 아이디+email이었다. email은 겹치지 않아 둘이 맞는 계정은 하나다
 */
export const recoverPasswordDto = z.object({
  displayName: displayNameSchema,
  email: emailSchema,
});
export type RecoverPasswordDto = z.infer<typeof recoverPasswordDto>;

/** **email이 기억나지 않을 때** 시스템 관리자에게 확인 요청 — 아이디 + 표시 이름 (P19 FR-2009, 착수 쟁점 2) */
export const emailHelpDto = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
});
export type EmailHelpDto = z.infer<typeof emailHelpDto>;

/** 재설정 링크의 값 — `PASSWORD_RESET.tokenBytes`(32)바이트의 base64url, 채움(`=`) 없이 43자 (P19 C.3) */
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** **링크로 새 비밀번호 정하기** (P19 FR-2006). 모양이 아닌 값은 DB에 가 보지도 않는다. 새 비밀번호의 바닥만 계약이 보고 세기는 서비스가 본다(FR-521) */
export const resetPasswordDto = z.object({
  token: z.string().regex(RESET_TOKEN_PATTERN, '링크가 맞지 않는다'),
  newPassword: passwordSchema.max(256),
});
export type ResetPasswordDto = z.infer<typeof resetPasswordDto>;

export const changePasswordDto = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, { message: '새 비밀번호가 현재 비밀번호와 같다', path: ['newPassword'] });
export type ChangePasswordDto = z.infer<typeof changePasswordDto>;

// ---- 사용자 관리 ----

export const createUserDto = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  email: emailSchema,
  password: passwordSchema,
  role: z.enum(ROLES),
});
export type CreateUserDto = z.infer<typeof createUserDto>;

export const updateUserRoleDto = z.object({ role: z.enum(ROLES) });
export type UpdateUserRoleDto = z.infer<typeof updateUserRoleDto>;

// ---- 카테고리·스페이스 ----

export const createCategoryDto = z.object({ name: z.string().trim().min(1).max(CATEGORY_NAME_MAX) });
export type CreateCategoryDto = z.infer<typeof createCategoryDto>;

export const createSpaceDto = z.object({
  name: z.string().trim().min(1).max(200),
  kind: z.enum(SPACE_KINDS),
  categoryId: idSchema.nullable().default(null),
  description: z.string().trim().max(2000).default(''),
});
export type CreateSpaceDto = z.infer<typeof createSpaceDto>;

export const updateSpaceDto = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  categoryId: idSchema.nullable().optional(),
});
export type UpdateSpaceDto = z.infer<typeof updateSpaceDto>;

/**
 * 상태 바꾸기 (FR-306 · P15 C.2). `takeover`는 **화면이 본 상태**다 — "주인이 건 중지"를 보고 넘겨받으려 한다. 그 사이 주인이 풀었으면 서버는 새 중지로
 * 만들지 않고 409다(편집 중인 사람을 끊는 일을 모르고 하지 않게 — 좁은 재검토 12). 중지에만 붙는다
 */
export const spaceStatusDto = z.union([
  z.object({ status: z.literal('suspended'), takeover: z.literal(true) }).strict(),
  z.object({ status: z.enum(SPACE_STATUSES) }).strict(),
]);
export type SpaceStatusDto = z.infer<typeof spaceStatusDto>;

export const addMemberDto = z.object({
  username: usernameSchema,
  role: z.enum(ASSIGNABLE_MEMBER_ROLES),
});
export type AddMemberDto = z.infer<typeof addMemberDto>;

export const updateMemberRoleDto = z.object({ role: z.enum(ASSIGNABLE_MEMBER_ROLES) });
export type UpdateMemberRoleDto = z.infer<typeof updateMemberRoleDto>;

/**
 * 스페이스 목록의 조건. `q`는 이름·키의 부분 일치, `status`는 상태 — **서버가 찾고 거른다** (P14 FR-1514, P4 FR-537 상한 + 검색). 화면에서만 거르면
 * 상한 밖의 스페이스를 찾지 못한다(T-051). 빈 찾기는 찾지 않는 것이다
 */
export const spaceListQueryDto = z.object({
  scope: z.enum(['personal', 'team', 'all']).default('personal'),
  limit: z.coerce.number().int().min(1).max(SPACE_LIST_MAX).default(LIST_PAGE_LIMIT),
  q: z
    .string()
    .trim()
    .max(LIST_SEARCH_MAX)
    .optional()
    .transform((v) => (v ? v : undefined)),
  status: z.enum(SPACE_STATUSES).optional(),
});
export type SpaceListQueryDto = z.infer<typeof spaceListQueryDto>;

/**
 * 감사로그 조회 조건 (FR-531).
 *
 * **거를 수 없으면 "추적한다"가 성립하지 않는다** — 수만 건에서 눈으로 찾을 수는 없다.
 */
export const auditQueryDto = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(200),
  action: z.string().trim().max(60).optional(),
  actorId: idSchema.optional(),
  /** 포함. 날짜만 주면 그날 00:00부터 */
  from: z.coerce.date().optional(),
  /** 제외. 날짜만 주면 그날 00:00까지 */
  to: z.coerce.date().optional(),
  /** 요청 번호 — 로그 한 줄의 `requestId`로 그 요청의 감사 행을 찾는다 (P11 FR-1212). 로그에서 복사해 붙인 앞뒤 공백은 뗀다 */
  requestId: z.string().trim().regex(REQUEST_ID_PATTERN).optional(),
});
export type AuditQueryDto = z.infer<typeof auditQueryDto>;

export const listLimitDto = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

// ---- 페이지 ----

export const createPageDto = z.object({
  spaceId: idSchema,
  parentId: idSchema.nullable().default(null),
  title: z.string().trim().min(1).max(300),
  content: documentSchema,
});
export type CreatePageDto = z.infer<typeof createPageDto>;

/** baseVersionNo: 편집을 시작한 시점의 버전. 서버의 현재 버전과 다르면 409 (CLAUDE.md 6절 충돌 감지) */
export const updatePageDto = z.object({
  title: z.string().trim().min(1).max(300),
  content: documentSchema,
  baseVersionNo: z.number().int().positive(),
  /** 고친 화면이 아는 문서 판(`DOCUMENT_SCHEMA_VERSION`). 없으면 이 값을 보내기 전의 옛 화면이다 — 새 노드가 든 페이지는 받지 않는다 (P22 H절) */
  editorSchema: z.number().int().positive().optional(),
});
export type UpdatePageDto = z.infer<typeof updatePageDto>;

/** 옮기기 (P2 FR-346). `position`은 **새 부모 아래 형제 가운데 몇 번째**(0부터)다 — 서버가 새 자리 값을 정한다(틈이 없을 때만 형제를 다시 매긴다). 형제 수보다 크면 맨 뒤 (P14 FR-1502) */
export const movePageDto = z.object({
  parentId: idSchema.nullable(),
  position: z.number().int().min(0),
});
export type MovePageDto = z.infer<typeof movePageDto>;

/**
 * 페이지 제한을 걸고 바꾸고 푼다 (P23_설계서_Restrict D.2). `none`이면 목록을 보지 않고, `edit`이면 `canEdit`과 무관하게 모두 고칠 사람이다
 * (`restrictionToStore`). 같은 사람을 두 번 적으면 어느 줄이 뜻인지 모르므로 받지 않는다. **`expected`는 화면이 본 제한**이다 — 그 사이 남이 바꿨으면
 * 409다(위임의 `expected`와 같다). 옛 화면의 저장이 남이 건 보기 제한을 말없이 풀지 않는다
 */
const restrictionPeople = z
  .array(z.object({ userId: idSchema, canEdit: z.boolean() }).strict())
  .max(PAGE_RESTRICTION_PEOPLE_MAX, `제한 목록은 거는 사람까지 ${PAGE_RESTRICTION_PEOPLE_MAX}명이다`)
  .refine((a) => new Set(a.map((p) => p.userId)).size === a.length, '같은 사람을 두 번 적었다');
export const pageRestrictionDto = z
  .object({
    level: z.enum(PAGE_RESTRICTIONS),
    people: restrictionPeople.default([]),
    expected: z.object({ level: z.enum(PAGE_RESTRICTIONS), people: restrictionPeople }).strict().optional(),
  })
  .strict();
export type PageRestrictionDto = z.infer<typeof pageRestrictionDto>;

/** 댓글 (P3_설계서_Content 5절, FR-420·421). 본문은 페이지와 같은 문서 검증을 쓴다 */
export const createCommentDto = z.object({
  parentId: idSchema.nullable().optional(),
  body: documentSchema,
});
export type CreateCommentDto = z.infer<typeof createCommentDto>;

export const updateCommentDto = z.object({ body: documentSchema });
export type UpdateCommentDto = z.infer<typeof updateCommentDto>;

/** 정책값 변경. **모양만** 본다 — 범위·허용값 판정은 `validatePolicyPatch`(A등급)가 한다 */
export const policyPatchDto = z
  .object({
    uploadMaxMb: z.number().int().optional(),
    allowedExtensions: z.array(z.string()).optional(),
    sessionIdleMinutes: z.number().int().optional(),
    sessionAbsoluteHours: z.number().int().optional(),
    passwordMinLength: z.number().int().optional(),
    // 감사 기록 단계 — 시스템 관리자만 바꾼다(`PolicyController.update`, P17 FR-1841)
    auditLevel: z.number().int().optional(),
    passwordMinCharClasses: z.number().int().optional(),
    lockoutThreshold: z.number().int().optional(),
    lockoutMinutes: z.number().int().optional(),
    trashRetentionDays: z.number().int().optional(),
    auditRetentionDays: z.number().int().optional(),
    llmRetentionDays: z.number().int().optional(),
    llmConversationMax: z.number().int().optional(),
    llmPinnedMax: z.number().int().optional(),
    // 메일 재설정 켜기·끄기 — 0 끔 · 1 켬 (P19 FR-2008)
    passwordResetMail: z.number().int().optional(),
  })
  .strict();
export type PolicyPatchDto = z.infer<typeof policyPatchDto>;

/**
 * **식별자 모양인가** — 서버의 경로 검증(`UuidPipe`)과 화면의 경로 지킴(`RequireUuidParam`)이 같은 판정을 쓴다. 화면은 주소의 id를
 * API 경로에 넣는데, 라우터가 주소의 `%2F`를 풀어 넘기므로 id 모양이 아닌 것은 경로의 하위 조각이 된다 (P10 종료 루틴 — 경로 조작)
 */
export function isUuid(v: unknown): v is string {
  return z.uuid().safeParse(v).success;
}

/**
 * **경로의 식별자** — 모양이 아니면 `null`, 맞으면 소문자(`idSchema`). 서버의 경로 검증(`UuidPipe`)과 실시간 편집의 방 이름이 쓴다
 */
export function parseId(v: unknown): string | null {
  const r = idSchema.safeParse(v);
  return r.success ? r.data : null;
}

/**
 * 라벨 이름. **`.`·`..`은 받지 않는다** — 라벨 페이지는 이름을 API 경로에 넣고(`/api/labels/{이름}/pages`), `encodeURIComponent`는
 * 점을 싸지 않아 URL 해석이 그 조각을 점 조각으로 읽는다(다른 API를 가리킨다). 화면의 `api()`도 그런 경로를 보내지 않는다 (P10 종료 루틴)
 */
export const attachLabelDto = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .refine((v) => v !== '.' && v !== '..', '라벨 이름은 "."이나 ".."일 수 없다'),
});
export type AttachLabelDto = z.infer<typeof attachLabelDto>;

/**
 * 위임 목록 전체 (P11 F절) — 켜고 끄는 두 상태뿐이라 목록을 통째로 보낸다(멱등). 위임할 수 있는 행위만, 겹치지 않게
 */
const delegableList = z.array(z.enum(DELEGABLE_ACTIONS)).refine((a) => new Set(a).size === a.length, '같은 위임을 두 번 적었다');

/**
 * 위임 목록 (P11 F절 · P15 F절). 목록 전체를 받는다. **`expected`는 화면이 본 목록**이다 — 서버의 목록과 다르면 409(그 사이 누가 바꿨다). 목록
 * 전체를 보내므로, 옛 화면이 방금 거둔 위임을 조용히 되살리는 길을 막는다(병합 전 보안 검토 2). 없으면 보지 않는다(목록 전체를 바꾸는 호출)
 */
export const userGrantsDto = z
  .object({
    grants: delegableList,
    expected: delegableList.optional(),
  })
  .strict();
export type UserGrantsDto = z.infer<typeof userGrantsDto>;

export const searchQueryDto = z.object({
  q: z.string().trim().min(1).max(200),
  spaceId: idSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchQueryDto = z.infer<typeof searchQueryDto>;

// ---- 설정 ----

export const contactSettingsDto = z.object({ message: z.string().trim().max(2000) });
export type ContactSettingsDto = z.infer<typeof contactSettingsDto>;

// ---- 응답 타입 (클라이언트용) ----

export type UserStatusView = (typeof USER_STATUSES)[number] | 'locked';

export type UserView = {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: (typeof ROLES)[number];
  status: UserStatusView;
  mustChangePassword: boolean;
  /** 맡긴 행위 — 받는 역할의 것만 싣는다(관리자는 LLM 연결 관리, member는 셋 — P11 D.1 · P15 D.1) */
  grants: DelegableAction[];
  createdAt: string;
};

/** 사용자 목록에서 거를 수 있는 상태 — 잠김은 저장값이 아니라 파생값이다(FR-230) */
export const USER_LIST_FILTERS = ['pending', 'active', 'locked', 'suspended'] as const;
export type UserListFilter = (typeof USER_LIST_FILTERS)[number];

/** 사용자 목록의 찾기·거르기·나누기 (P13 C.6, FR-1450~1452) — 기본 100명에서 조용히 끊겼다 */
export const listUsersDto = z.object({
  q: z.string().trim().max(LIST_SEARCH_MAX).optional(),
  status: z.enum(USER_LIST_FILTERS).optional(),
  limit: z.coerce.number().int().min(1).max(USER_LIST_MAX).default(USER_LIST_PAGE),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListUsersDto = z.infer<typeof listUsersDto>;

/** 목록 한 조각과 전체 수 */
export type UserListView = { items: UserView[]; total: number };

export type MeView = {
  id: string;
  username: string;
  displayName: string;
  role: (typeof ROLES)[number];
  mustChangePassword: boolean;
  /** 맡긴 행위 — 화면이 `can()`에 함께 넘긴다 (P11 D.1 · P15 D.1) */
  grants: DelegableAction[];
  /** 비밀번호로 로그인하는 계정인가 — 사내 계정은 아니다. 화면이 **비밀번호 변경**을 보일지 정한다 (P13 FR-1471) */
  hasPassword: boolean;
};

/** 로그인 전에도 읽는 비밀번호 규칙 — 길이와 문자 종류 수만 (P13 FR-1472). 잠금 기준·세션 시간은 주지 않는다 */
export type PasswordRulesView = { minLength: number; minCharClasses: number };

/**
 * 분류 (FR-308 · P15 FR-1623). 줄마다 **할 수 있는 일**(`categoryAccess` — 이름 바꾸기·지우기)과 **쓰임**(휴지통을 포함한 공간 수, 그 가운데
 * 만든 사람이 주인이 아닌 공간 수)을 싣는다 — 화면은 규칙을 다시 만들지 않는다
 */
export type CategoryView = {
  id: string;
  name: string;
  createdBy: string;
  createdAt: string;
  access: CategoryAccess;
  /** 바꿀 수 있는 사람과 만든 사람에게만 — 다른 사람에게는 `null`이다(남의 비공개 공간·휴지통까지 센 수라서, P15 병합 전 검토) */
  usage: { spaces: number; otherSpaces: number } | null;
};

export type SpaceView = {
  id: string;
  key: string;
  name: string;
  /** 읽지 못하는 사람(스페이스 관리 전체로 모든 스페이스를 보는 member)에게는 빈 글이다 (P15 A.1-1) */
  description: string;
  kind: (typeof SPACE_KINDS)[number];
  status: (typeof SPACE_STATUSES)[number];
  /** 중지를 건 사람이 그 공간의 주인이었는가 (P15 FR-1612) — 중지일 때만 참일 수 있다. 거짓인 중지는 관리자가 건 것이다 */
  suspendedByOwner: boolean;
  categoryId: string | null;
  categoryName: string | null;
  createdBy: string;
  createdByUsername: string;
  createdByName: string;
  memberCount: number;
  myRole: (typeof SPACE_MEMBER_ROLES)[number] | null;
  access: SpaceAccess;
  createdAt: string;
  updatedAt: string;
};

export type SpaceMemberView = {
  userId: string;
  username: string;
  displayName: string;
  role: (typeof SPACE_MEMBER_ROLES)[number];
  createdAt: string;
};

export type PageSummary = {
  id: string;
  spaceId: string;
  parentId: string | null;
  title: string;
  position: number;
  currentVersionNo: number;
  updatedAt: string;
  /** 이 페이지에 **직접 건** 단계. 상위에서 물려받은 보기 제한은 여기 나오지 않는다 (P23) */
  restriction: PageRestriction;
};
/** 물려받는 보기 제한 — 가까운 상위부터. 그 페이지를 읽을 수 있으면 상위도 읽을 수 있으므로 제목을 싣는다 (P23 C.2) */
export type RestrictionSource = { id: string; title: string };
export type PageView = PageSummary & {
  content: DocNode;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  /** 이 사람이 이 페이지에서 할 수 있는 일 — 화면이 규칙을 다시 구현하지 않게 판정 결과를 싣는다 (P23 E절) */
  access: PageAccess;
  inheritedFrom: RestrictionSource[];
};
/** 페이지의 제한 (P23 D.2). `people`은 제한을 바꿀 수 있는 사람(`canRestrict`)에게만 온다 — 아니면 `null` */
export type PageRestrictionView = {
  level: PageRestriction;
  inheritedFrom: RestrictionSource[];
  canRestrict: boolean;
  people: { userId: string; username: string; displayName: string; canEdit: boolean }[] | null;
};
export type PageVersionView = {
  versionNo: number;
  title: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
};
/** 실시간 편집을 **지금 바로** 버전으로 남긴다 (P6_설계서_Collab). 제목도 함께 온다 */
/**
 * 저장하고 보기로 (P6, P13 D.7 · FR-1462·1463). `snapshot`은 화면 문서의 **스냅숏**(`Y.encodeSnapshot` — 상태 벡터와 지운 기록, base64)이다 —
 * 서버가 그만큼 받았는지 본다. 끊긴 줄 모르는 연결에서 누르면 서버는 "이미 남아 있다"로 답하고 화면은 보기로 넘어가, 보내지 못한 입력이
 * 사라졌다(병합 전 자체 점검 8). 처음에는 상태 벡터(`sv`)만 실었는데 지우기는 상태 벡터를 올리지 않아 **지우기만 한 입력**을 놓쳤다(좁은
 * 자체 점검 2) — `sv`는 더 읽지 않는다. 없으면 보지 않는다
 */
export const flushCollabDto = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  snapshot: z.string().max(COLLAB_LIMITS.maxFlushSnapshotChars).regex(/^[A-Za-z0-9+/]*={0,2}$/, 'base64가 아니다').optional(),
});
/** 실시간 편집의 제목 — 입력을 멈추면 방에 알린다 (P13 FR-1460). 제목 칸과 같은 규칙이다 */
export const collabTitleDto = z.object({ title: z.string().trim().min(1).max(300) });
export type CollabTitleDto = z.infer<typeof collabTitleDto>;
export type FlushCollabDto = z.infer<typeof flushCollabDto>;

/** 페이지 템플릿 (P6_설계서_Collab FR-740) */
export type PageTemplateView = {
  id: string;
  name: string;
  description: string | null;
  content: DocNode;
  updatedAt: string;
};

export const createTemplateDto = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).nullish(),
  content: documentSchema,
});
export type CreateTemplateDto = z.infer<typeof createTemplateDto>;

export const updateTemplateDto = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(200).nullish(),
    content: documentSchema.optional(),
  })
  // **빈 몸통을 거부한다.** 아무것도 안 바꾸는 요청이 200을 받으면 화면은 바뀐 줄 안다
  .refine((v) => v.name !== undefined || v.description !== undefined || v.content !== undefined, {
    message: '바꿀 것을 하나는 줘야 한다',
  });
export type UpdateTemplateDto = z.infer<typeof updateTemplateDto>;

/** 두 버전을 나란히 볼 때 화면이 받는 것 (P6_설계서_Collab FR-720) */
export type PageDiffView = {
  from: { versionNo: number; title: string; createdByName: string; createdAt: string };
  to: { versionNo: number; title: string; createdByName: string; createdAt: string };
  titleChanged: boolean;
  diff: DocDiff;
};

export type AttachmentView = {
  id: string;
  pageId: string;
  filename: string;
  mime: string;
  size: number;
  uploadedBy: string;
  uploadedByName: string;
  createdAt: string;
};
export type CommentView = {
  id: string;
  pageId: string;
  parentId: string | null;
  body: DocNode;
  createdBy: string;
  createdByName: string;
  /** 쓴 사람의 아이디 — 공개 API가 싣는다(F-023). 지워진 사용자면 빈 글 */
  createdByUsername: string;
  createdAt: string;
  updatedAt: string;
  /** 지울 수 있는지. 화면이 규칙을 다시 구현하지 않게 서버가 판정해 내려 준다 */
  canDelete: boolean;
};
export type LabelView = { id: string; name: string };
export type TrashPageView = { id: string; title: string; spaceId: string; spaceName: string; deletedAt: string; deletedByName: string };
export type TrashSpaceView = { id: string; key: string; name: string; deletedAt: string; createdByName: string };
export type NotificationView = {
  id: string;
  kind: NotificationKind;
  pageId: string | null;
  commentId: string | null;
  /**
   * 부른 사람. **`null`이면 모른다** — 실시간 편집에서 그 멘션을 누가 만들었는지 확실하지
   * 않을 때다. 틀린 이름을 적는 대신 비운다 (P8_설계서_Mention FR-901). 비밀번호 초기화 요청이면 요청한 사람이다 (P17)
   */
  actorName: string | null;
  /** 비밀번호 초기화 요청일 때만 — 관리자가 사용자 관리에서 그 사람을 찾는다. 멘션은 `null`이다(부른 사람의 아이디를 새로 내보내지 않는다) */
  actorUsername: string | null;
  /** 대상이 지워졌으면 null이다 (FR-506) — 알림은 남되 링크는 대상이 없음을 알린다 */
  pageTitle: string | null;
  readAt: string | null;
  createdAt: string;
};
export type SearchHit = { pageId: string; spaceId: string; spaceName: string; title: string; snippet: string; updatedAt: string };
export type AuditEventView = {
  id: string;
  action: string;
  actorId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown> | null;
  ip: string | null;
  /** 그 행을 남긴 요청의 번호 (P11 FR-1212). 요청 밖(한 시간마다의 정리·실시간 편집의 자동 저장)과 Phase 11 전의 행은 없다 */
  requestId: string | null;
  createdAt: string;
};
export type ContactInfoView = { message: string; admins: string[] };
export type SystemInfoView = {
  version: string;
  node: string;
  postgres: string;
  uptimeSec: number;
  counts: { users: number; pendingUsers: number; spaces: number; pages: number; auditEvents: number };
};

// ---- 사내 LLM (P10_설계서_Llm F절) ----

/**
 * **U+0000을 받지 않는다** (검토 반영 — 보안 검토 3). PostgreSQL text가 거부해 저장이 실패하고, 그 오류 문장(drizzle)에는 질의의
 * 매개변수 — 곧 본문 — 이 그대로 있어 로그로 샌다. 받는 자리에서 막는다
 */
const noNul = (v: string) => !v.includes('\u0000');
const NUL_MESSAGE = '글자 U+0000은 넣을 수 없다';

/** 이름 — 줄바꿈을 막는다. 화면 목록과 감사로그에 한 줄로 들어간다 */
const llmNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(LLM_LIMITS.nameMaxChars)
  .refine((v) => !/[\r\n]/.test(v), { message: '이름에 줄바꿈을 넣을 수 없다' })
  .refine(noNul, { message: NUL_MESSAGE });

/**
 * LLM 등록 (FR-1100·1104). **주소는 판정한 모양으로 바꿔 받는다** — 화면과 서버가 같은 함수(`normalizeLlmBaseUrl`)를 쓴다.
 * API 키는 없어도 된다. 빈 키는 없는 키다. **키에 줄바꿈을 막는다** — 요청 머리말(`Authorization`)에 들어간다.
 */
export const createLlmProviderDto = z.object({
  name: llmNameSchema,
  baseUrl: z.string().transform((v, ctx) => {
    const r = normalizeLlmBaseUrl(v);
    if (!r.ok) {
      ctx.addIssue({ code: 'custom', message: r.reason });
      return z.NEVER;
    }
    return r.url;
  }),
  model: z.string().trim().min(1).max(LLM_LIMITS.modelMaxChars).refine(noNul, { message: NUL_MESSAGE }),
  // **보이는 ASCII만** (검토 반영 — 코드 리뷰 15). 요청 머리말(`Authorization`)에 들어가므로 줄바꿈은 머리말 주입이 되고, 폭 없는
  // 빈칸·한글·NUL이 섞인 키는 요청이 나가기도 전에 막혀 모든 질문이 "닿지 않는다"로 오진된다 — 키는 다시 볼 수 없어 찾을 수도 없다
  apiKey: z
    .string()
    .max(LLM_LIMITS.apiKeyMaxChars)
    .nullish()
    .transform((v) => (v && v.trim() ? v.trim() : null))
    .refine((v) => v === null || /^[\x21-\x7e]+$/.test(v), { message: 'API 키는 빈칸 없는 영문·숫자·기호(보이는 ASCII)여야 한다' }),
});
export type CreateLlmProviderDto = z.infer<typeof createLlmProviderDto>;

/** 지시문 — 시스템 프롬프트 (FR-1125·1129) */
const promptContentSchema = z.string().trim().min(1).max(LLM_LIMITS.promptMaxChars).refine(noNul, { message: NUL_MESSAGE });

export const createLlmPromptDto = z.object({
  name: llmNameSchema,
  content: promptContentSchema,
});
export type CreateLlmPromptDto = z.infer<typeof createLlmPromptDto>;

export const updateLlmPromptDto = z
  .object({
    name: llmNameSchema.optional(),
    content: promptContentSchema.optional(),
  })
  // **빈 몸통을 거부한다** — 템플릿 고치기와 같은 판단
  .refine((v) => v.name !== undefined || v.content !== undefined, { message: '바꿀 것을 하나는 줘야 한다' });
export type UpdateLlmPromptDto = z.infer<typeof updateLlmPromptDto>;

/**
 * 질문 (FR-1110·1116·1127). `promptId`는 **새 대화에서만** 받는다 — 이어 묻는 대화의 지시문은 시작할 때 복사된 것이다.
 */
export const llmAskDto = z
  .object({
    providerId: idSchema,
    conversationId: idSchema.optional(),
    promptId: idSchema.optional(),
    question: z.string().trim().min(1).max(LLM_LIMITS.questionMaxChars).refine(noNul, { message: NUL_MESSAGE }),
  })
  .refine((v) => !(v.conversationId && v.promptId), {
    message: '지시문은 새 대화를 시작할 때만 고른다',
    path: ['promptId'],
  });
export type LlmAskDto = z.infer<typeof llmAskDto>;

/** 일반 사용자가 보는 LLM — 이름과 모델만 (FR-1107) */
export type LlmProviderView = { id: string; name: string; model: string };

/** 관리 화면이 보는 LLM. **키는 있다·없다만** (FR-1102) */
export type LlmProviderAdminView = LlmProviderView & {
  baseUrl: string;
  hasKey: boolean;
  createdByName: string;
  createdAt: string;
};

/** 연결 확인 (FR-1105) */
export type LlmCheckView = { ok: true; models: string[]; modelFound: boolean } | { ok: false; message: string };

export type LlmPromptView = { id: string; name: string; content: string; updatedAt: string };

export type LlmConversationSummary = {
  id: string;
  title: string;
  /** 지운 LLM이면 null이다 (FR-1101) */
  providerId: string | null;
  providerName: string | null;
  promptName: string | null;
  pinned: boolean;
  updatedAt: string;
  /** 고정한 대화는 null — 풀 때까지 지워지지 않는다 (FR-1133) */
  expiresAt: string | null;
};

export type LlmMessageView = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model: string | null;
  status: LlmStreamStatus;
  createdAt: string;
};

export type LlmConversationView = LlmConversationSummary & { systemPrompt: string | null; messages: LlmMessageView[] };

/** 목록 + 이 사람이 지켜야 할 상한 (G절). 상한은 운영 설정의 값이다 */
export type LlmConversationList = {
  items: LlmConversationSummary[];
  limits: { retentionDays: number; conversationMax: number; pinnedMax: number };
};

/** API 토큰 발급 (docs/spinoff/public-api 계획서 4.1절). 날 수의 운영 상한은 서버가 `resolveTokenExpiry`로 다시 본다 — 여기는 설계 상한까지 */
export const createApiTokenDto = z.object({
  name: z.string().trim().min(1).max(API_TOKEN_LIMITS.nameMaxChars),
  scopes: z
    .array(z.enum(API_TOKEN_SCOPES))
    .min(1)
    .transform((s) => normalizeScopes(s)),
  expiresInDays: z.number().int().min(1).max(API_TOKEN_LIMITS.maxDays).optional(),
});
export type CreateApiTokenDto = z.infer<typeof createApiTokenDto>;

/** API 토큰 목록·발급 응답. **값은 싣지 않는다** — 발급 응답의 `token` 하나만 값이고 다시 보이지 않는다 */
export type ApiTokenView = {
  id: string;
  name: string;
  scopes: ApiTokenScope[];
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};
