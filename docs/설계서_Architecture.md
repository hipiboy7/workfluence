# 설계서_Architecture — 시스템 아키텍처 (v1)

- 상위 문서: [`docs/scope-definition.md`](scope-definition.md) — 무엇을·왜
- 규칙: [`CLAUDE.md`](../CLAUDE.md) — 어떤 규칙으로
- 요청 기록: [`docs/prompts/`](prompts) 아래 사용자 요청 원문 (`CLAUDE.md` 11절)
- 작성일: 2026-09-16 / 작성 LLM: Claude Opus 5
- 상태: **Phase 25까지 구현 완료** (2026-12-31). Phase 21(채팅, F-016과 보완 F-017~F-024)은 2026-12-31에 `main`에 병합했다. Phase 22(본문의 그림·안내 상자·목차·할 일, F-027)도 같은 날 병합했다. Phase 24(화면의 색·글·모양과 어둡게 보기, F-031)는 `impl-phase24`에서, Phase 25(도킹, F-032)는 그 위의 `impl-phase25`에서 만들어 같은 날 병합했고, Phase 23(페이지 제한, F-028)을 그다음에 병합했다. Phase별 상세는 `P{N}_설계서_*.md`에 있다

## 0. 범위 문서와의 경계

같은 표를 두 문서에 두면 한쪽만 고쳐졌을 때 어느 것이 맞는지 알 수 없다. 그래서 **범위 문서는 결정과 기준, 설계서는 구현 방법**으로 나눈다.

| 내용 | 위치 |
|---|---|
| 기능 범위, In/Out of Scope, Phase 인수 기준, 비기능 목표, 결정의 이유 | `scope-definition.md` |
| 모듈 구조, 데이터 모델, 인터페이스, API 계약, 배포 경로, 테스트 전략 | **본 문서** |
| 코딩 규칙, TDD 등급, 하드코딩 금지, Git·보안 규칙 | `CLAUDE.md` |

## 1. 시스템 구성

```
[브라우저]
    │ HTTPS
    ▼
[nginx]  TLS 종단 · X-Forwarded-* 전달 · WebSocket 프록시(실시간 편집·채팅) · 업로드 상한
         흐름 응답(LLM 질문)은 앱이 `X-Accel-Buffering: no`로 버퍼링을 끈다. `/dock/`은 nginx가 모으지 않는다(P25)
    │ HTTP (컨테이너 네트워크)
    ▼
[api]    NestJS. REST API + 빌드된 SPA 정적 서빙 (한 프로세스)
    │                                   │
    │ SQL                               │ OIDC · 메일 발송 · LLM 질문 (HTTP)
    ▼                                   ▼
[postgres]  문서·사용자·감사로그       [사내 IdP]  외부. Discovery·JWKS
                                       [사내 메일 API]  외부. 멘션 알림·비밀번호 재설정 링크(P19) — 요청 모양은 사용자가 준 설명대로(P18), 실연동은 현장에서 (보류 18)
                                       [사내 LLM (vLLM)]  외부. OpenAI 호환. 관리자가 등록한 주소 (보류 29)
                                       [대화 모듈]  선택. 안쪽 망의 다른 컨테이너. api가 `/dock/`을 중계한다 (P25, 보류 41)
    │
    ▼
[볼륨]  postgres_data · attachments(Phase 3)
```

### 1.1 왜 api가 SPA를 함께 서빙하는가

배포물을 한 프로세스로 줄이면 반입·기동·헬스체크가 단순해진다. 정적 서버를 따로 두면 컨테이너가 하나 늘고, SPA 딥링크 폴백 규칙을 두 곳(정적 서버·nginx)에서 맞춰야 한다. 개발 중에는 Vite 개발 서버가 `/api`를 api로 프록시하므로 두 모드가 공존한다.

- 정적 자산 캐시: 해시 파일명(`assets/<name>-<hash>.<ext>`)만 `immutable`, 나머지와 API 응답은 `no-store` (`CLAUDE.md` 7절).

### 1.2 왜 단일 앱 서버인가

300명·동시 수십 세션 규모에서 이중화는 세션·파일·검색 동기화 비용을 먼저 지불하게 만든다. 세션을 처음부터 PostgreSQL에 두어 **나중에 대수를 늘려도 코드가 바뀌지 않게** 해 둔다. ~~판단은 Phase 5 부하 실측~~ → **하지 않는다** (보류 6 닫음 2026-09-22. p95 602ms / 목표 1,000ms).

## 2. 코드 구조

```
workfluence/
├── apps/
│   ├── api/                      NestJS
│   │   ├── src/
│   │   │   ├── config/           [P0] .env 로딩·검증 (WF_* strict)
│   │   │   ├── db/               [P0] Drizzle 연결·스키마·마이그레이션·시드 / [P10] order.ts (이름 정렬 — `COLLATE "C"`, T-046) /
│   │   │   │                     [P13] app-role.ts (앱 DB 계정과 권한 — 마이그레이션이 준다)
│   │   │   ├── cli/              [P13] 월간 작업의 본문(휴지통·감사로그 정리·재색인) — 앱 이미지 안에서 `tools`로 돈다. [P18] mail-test(사내 메일 시험 한 통)
│   │   │   ├── common/           [P0] ZodPipe · 로거 · rate limit 가드 / [P7] revocation.bus.ts /
│   │   │   │                     [P10] error-text.ts (로그에 적는 오류 한 줄 — drizzle 문장의 매개변수를 싣지 않는다) /
│   │   │   │                     [P11] request-context.ts · request-log.middleware.ts · log-line.ts · domain/{request-id,access-log}.ts
│   │   │   │                     (요청 번호·요청 문맥·접근 로그·event 줄) / [P13] like.ts · domain/scram.ts (SCRAM 확인값)
│   │   │   ├── health/           [P0] /api/health (DB까지 확인)
│   │   │   ├── auth/             [P1] 로컬 로그인·OIDC·세션·가드 / [P13] domain/{keyed-serial,concurrency-gate,argon-slots}.ts
│   │   │   │                     (한 계정씩 줄 세우기·argon2 동시 실행 상한) / [P19] recovery.service.ts · domain/reset-link.ts
│   │   │   │                     (메일 재설정 링크 — 값은 해시만·30분·한 번, email 확인 요청)
│   │   │   ├── users/            [P1] 가입·승인·초기화·역할 / [P13] password.ts (해시·확인을 트랜잭션 밖에서) · 정지·찾기
│   │   │   ├── audit/            [P1] append-only 기록·조회
│   │   │   ├── settings/         [P0 테이블 / P4 화면] 운영 정책값 (세 겹 출처 · 캐시)
│   │   │   ├── spaces/           [P2] 스페이스·카테고리·Crew
│   │   │   ├── pages/            [P2] 페이지·버전 / [P6] collab/(WebSocket 게이트웨이) ·
│   │   │   │                     domain/{realtime,ydoc}.ts / [P7] domain/liveness.ts / [P8] domain/makers.ts /
│   │   │   │                     [P9] domain/{gate,presence}.ts (실시간 편집의 관문) / [P13] domain/received.ts /
│   │   │   │                     [P14] domain/tree.ts의 placeAt (옮긴 자리 = 형제 가운데 몇 번째) · tree-lock.ts (트리를 바꾸는 일의 줄 세우기) /
│   │   │   │                     [P23] page-access.service.ts (페이지를 다루는 길의 창구) · hidden-pages.ts (목록에서 가려진 페이지를 빼는 질의 조각) ·
│   │   │   │                     page-restriction.{controller,usecases,service}.ts · restriction-rows.ts (제한을 걸고 푼다)
│   │   │   ├── search/           [P3] 검색
│   │   │   ├── attachments/      [P3] 첨부 (domain 판정 · storage 경계)
│   │   │   ├── comments/         [P3] 댓글
│   │   │   ├── notifications/    [P4] 멘션 알림 (domain 추출 · 채널 경계) / [P8] scanMentions·callerFor /
│   │   │   │                     [P17] 비밀번호 초기화 요청 알림 / [P19] email 확인 요청 알림 · 계정 찾기 알림 읽음(resolveRecoveryRequests)
│   │   │   ├── trash/            [P4] 휴지통·되살리기
│   │   │   ├── labels/           [P4] 라벨
│   │   │   ├── templates/        [P6] 페이지 템플릿
│   │   │   ├── import/           [P26] Confluence 내보내기 읽기 — domain/{entities,storage-format,inventory,report}.ts · 본문 변환 domain/{convert-body,body-tree,flow,table-grid,html-entities}.ts · export-zip.ts · sample/(합성 내보내기)
│   │   │   ├── mail/             [P6] 메일 발송 경계 (MAIL_SENDER · mock/http). [P18] domain/{request,compose}(요청 모양·메일 글) · post(보내는 길 — 앱과 시험 명령이 함께) /
│   │   │   │                     [P19] compose의 재설정 메일
│   │   │   ├── llm/              [P10] 사내 LLM 질문 — domain/{secret,openai,think,conversation}.ts ·
│   │   │   │                     LLM_CLIENT 경계(OpenAI 호환 어댑터) · NDJSON 중계 · 보관 규칙 · 만료 정리
│   │   │   ├── dock/             [P25] 도킹 — 중계(dock.relay, 본문 처리기 앞에서 시작해 거기서 끝난다) · 살핌(dock.health) · 멈춤 · 감사. 배선은 bootstrap.ts
│   │   │   └── chat/             [P21] 채팅 — ChatService(방·메시지·읽음) · ChatHub(사건 → 연결) · ChatGateway(WebSocket, 화면·headless 두 입구) ·
│   │   │                         chat.controller.ts(화면용 REST) · chat-api-rate.guard.ts · domain/{ws-path,send-rate,send-limiter}.ts  (headless용 REST는 v1/v1-chat.controller.ts)
│   │   └── drizzle/              마이그레이션 SQL (커밋)
│   └── web/                      React + Vite SPA
│       └── src/{components,layout,pages,api.ts,auth.tsx,styles.css}   api.ts = 모든 API 호출이 지나는 한 곳(CSRF 머리말 · [P10] 경로의 `.`·`..` 조각 막기) ·
│                                 [P21] pages/ChatPage.tsx · components/{chatLink,chatState}.ts (연결 상태 기계·상태 계산 — React 밖) · components/Chat{SideNav,NewRoom,Invite}.tsx
│                                 [P10] components/RequireUuidParam.tsx (주소의 id가 식별자 모양일 때만 화면을 그린다)
│                                 [P14] components/pageTree.ts (트리 펼치기 하나 — 트리·위치 고르기·옮기기) · components/{MovePage,SpaceManage}.tsx ·
│                                 pages/admin/AdminSpacesPage.tsx (모든 스페이스 + 분류)
│                                 [P15] components/CategoryList.tsx (분류의 이름 바꾸기·지우기 — 관리 칸과 관리 콘솔이 같이 쓴다)
│                                 [P17] styles.css (토큰·요소 기본값·부품 — 화면별 CSS 없음) · layout/{AppLayout,AuthLayout,SpaceSideNav}.tsx
│                                 (한 틀 = 위 막대·왼쪽 칸(SideSlot)·본문, 카드 틀, 스페이스 문맥의 왼쪽 칸과 페이지 트리) ·
│                                 components/{ui,ConfirmDialog,icons,labels,LlmSideNav,NotificationBell,auditNames,policyNames}.ts(x)
│                                 [P19] components/{formatActions.ts,FormatToolbar,LinkDialog}.tsx (서식 단추 줄 — 단추 목록·판정·실행은 React 밖) ·
│                                 pages/{ResetPasswordPage,EmailHelpPage}.tsx (링크로 새 비밀번호 · email 확인 요청)
│                                 [P23] components/{RestrictDialog.tsx,restrictionText.ts} (제한 대화상자 · 자물쇠와 물려받은 상위를 말하는 글)
├── packages/shared/              [P0] 서버·클라이언트 공유 계약
│   └── src/{env,constants,document,permissions,policy,security,schemas,release,diff,html,llm,markdown,mail}.ts
├── e2e/                          Playwright
├── scripts/                      check-env · setup-env · dev-db · verify-docs · e2e · check-licenses
│                                 reindex · trash-purge · audit-purge · backup-create · backup-restore
│                                 release-bundle · release-verify · load-test · mail-test   (전부 tsx, OS 무관)
├── deploy/                       Dockerfile · compose · nginx.conf
└── docs/                         산출물 / docs/internal 작업 기록 / docs/prompts 요청 기록
```

`[P0]`는 Phase 0에서 만드는 것, `[P1]`~`[P25]`는 해당 Phase에서 추가한다.

### 2.1 의존 방향

```
shared  ←  api(config → db → common → 기능 모듈)
  ↑
 web
```

- **`shared`는 아무것도 import하지 않는다** (zod 외). 서버·클라이언트 양쪽이 쓰므로 Node 전용 API를 넣지 않는다.
- api의 기능 모듈은 `config`·`db`·`common`에 의존하고, 기능 모듈끼리는 **인터페이스나 서비스 export를 통해서만** 의존한다.
- **순환 import를 만들지 않는다.** CommonJS에서 순환이 생기면 타입 검사는 통과하지만 런타임에 클래스가 `undefined`가 되어 의존성 주입이 실패한다. 실제로 프로토타입에서 `pages.service ↔ spaces.module` 순환이 기동 실패를 냈다. **두 모듈이 함께 쓰는 변환 함수·타입은 제3의 파일로 뺀다** (예: `pages/page-view.ts`).

### 2.2 공유 계약 (`packages/shared`)

| 파일 | 내용 | 왜 공유인가 |
|---|---|---|
| `env.ts` | `WF_*` 환경 스키마(strict), 파싱, `.env.example` 키 추출 | 서버가 쓰고, 테스트가 `.env.example`과 대조한다 |
| `constants.ts` | 역할·상태·Crew 역할·감사 이벤트·문서 스키마 버전·정책 기본값·CSRF 헤더 | 화면 문구와 서버 판정이 같은 목록을 봐야 한다 |
| `document.ts` | 문서 JSON 허용 목록(노드·속성·마크·자식·노드별 마크), 검증, 속성·마크 판정 함수, 텍스트 추출 | **서버 검증 · 실시간 편집의 관문 · 편집기가 같은 목록을 본다.** 편집기 쪽은 대조 테스트(`apps/web/src/components/extensions.spec.ts`)가 강제한다 — 어긋나면 편집기가 만든 문서를 서버가 받지 않는다 (P9 D.7) |
| `permissions.ts` | `can()`·`spaceAccess()`·`pageAccess()`(페이지 하나의 판정 — 제한은 스페이스의 판정을 좁히기만 한다, P23)·`categoryAccess()`·위임 규칙표(`DELEGATION` — 받는 역할과 주는 사람, `canGrant`)·역할과 위임의 우열(`canManageUser` — Phase 11부터 위임도 본다)·메일 재설정을 받는 계정(`canResetPasswordByMail`, P19)·비밀번호 정책 판정 | 화면의 버튼 노출과 서버의 403이 같은 규칙이어야 한다 |
| `security.ts` | ID·email 마스킹, 임시 비밀번호·식별자 생성 (난수 소스 주입) | 난수를 주입받아 순수 함수로 두면 테스트가 결정적이다 |
| `schemas.ts` | API 요청 DTO(zod) + 응답 뷰 타입 | 서버 검증과 클라이언트 타입이 한 정의에서 나온다 |
| `release.ts` | 반입 묶음의 필수 구성 목록 | 문서가 아니라 코드가 단일 출처다 (`CLAUDE.md` 8.3절) |
| `diff.ts` | 두 문서 JSON의 블록·단어 비교 (LCS) | 화면이 그리고 서버가 같은 결과를 내야 한다 |
| `html.ts` | 문서 JSON → HTML 렌더링·이스케이프·인쇄 CSS | 허용 노드 목록이 `document.ts`와 한 곳에서 나와야 한다 |
| `llm.ts` | LLM 질문의 흐름 줄(NDJSON) 모양·줄 나누기·줄 읽기, LLM 주소 판정 | 서버가 쓰고 화면이 읽는다. 주소 판정은 관리 화면과 서버가 같아야 한다 |
| `markdown.ts` | 문서 JSON → 마크다운·텍스트(페이지 복사), 마크다운 안에 넣을 글자(`markdownText`)·링크 주소(`markdownLinkTarget`) | 허용 목록이 `document.ts`와 한 곳에서 나와야 한다. 평문 추출은 검색 인덱스와 같은 함수다. 메일(P18)도 같은 이스케이프 규칙을 쓴다 |
| `mail.ts` | 사내 메일 API 설정의 판정 — 보내는 주소·인증 헤더 이름과 값, 본문 형식 (P18) | 기동 검사(`env.ts`)가 쓴다. 비밀은 인증 헤더로만 받는다 |
| `dock.ts` | 도킹 규격 판 1의 우리 쪽 — 주소·머리말·주고받는 글·health의 판정과 상수 (P25) | 서버(중계)와 화면(칸)이 같은 규격을 읽는다. 가짜 모듈과의 시험도 이 값을 쓴다 |
| `chat.ts` | 채팅의 규칙 — 본문 판정, 클라이언트·서버 프레임 모양과 파서(모르는 칸·type은 받지 않는다), 1:1 쌍 열쇠, 초대 판정, 쪽 나누기, 요청 본문(zod)·응답 스키마(공개 API 명세가 그대로 싣는다), 연결 닫힘 코드(`CHAT_CLOSE`) (P21) | 서버(`apps/api/src/chat/`)·화면·공개 API 명세가 같은 것을 쓴다 |

전부 **A등급**(테스트 먼저, ≥90%)이다. 입출력이 결정적이고 외부 의존이 없다.

> **Phase 0이 전 Phase의 DTO를 포함하는 이유.** 계약을 한 곳에 모아야 화면·서버가 어긋나지 않는다. 프로토타입에서 실제로 동작시켜 확인한 형태라 추측이 아니다. 다만 각 Phase에서 바뀔 수 있고, 바뀌면 그 Phase 문서에 정정 이력으로 남긴다.

## 3. 데이터 모델

전체를 여기에 그린다. **테이블이 Phase마다 따로 설계되면 관계가 어긋나기 때문**이다. 마이그레이션 파일은 각 Phase에서 추가한다.

### 3.1 테이블

| 테이블 | 핵심 컬럼 | 도입 | 비고 |
|---|---|---|---|
| `settings` | `key` PK, `value` jsonb, `updated_by`, `updated_at` | **P0** | 운영 조절값 (`CLAUDE.md` 5절 세 번째 분류) |
| `users` | `id`, `username` uq, `display_name`, `email` uq, `password_hash`, `oidc_sub` uq, `role`, `status`, `must_change_password`, `failed_attempts`, `locked_until`, `approved_at/by`, `grants`(P11 — 맡겨 받은 행위. P15부터 행위마다 받는 역할이 CHECK다: LLM 연결 관리는 admin, 셋은 member) | P1 | `status`: `pending`/`active`/`suspended`(P13 — 정지). **`잠김`은 저장하지 않고 `locked_until`로 파생**. `password_hash`와 `oidc_sub`는 각각 null 가능하지만 **둘 다 null인 행은 CHECK로 막는다** — 로컬 계정과 IdP 계정을 구분한다 |
| `sessions` | (connect-pg-simple 관리) | P1 | 서버측 세션 |
| `space_categories` | `id`, `name` uq, `created_by` | P2 | |
| `spaces` | `id`, `key` uq(자동), `name`, `description`, `kind`, `status`, `category_id`, `created_by`, `suspended_at/by`, `suspended_by_owner`(P15), `deleted_at` | P2 | `kind`: `personal`/`team`, `status`: `active`/`suspended`. `suspended_by_owner`는 중지를 건 사람이 주인이었는가 — 관리자가 건 중지는 권한을 받은 주인만 푼다(보류 32) |
| `space_members` | (`space_id`,`user_id`) PK, `role`, `added_by` | P2 | Crew. `owner`/`editor`/`viewer` |
| `pages` | `id`, `space_id`, `parent_id`, `title`, `position`, `current_version_no`, `search_text`, `created_by`, `updated_by`, `deleted_at`, `restriction`(P23) | P2 · P23(`restriction`) | `search_text`는 파생 데이터. `restriction`은 그 페이지에 직접 건 제한이다 — `none`/`edit`/`view`. 물려받은 것은 적지 않고 물을 때 구한다 |
| `page_restrictions` | (`page_id`(CASCADE), `user_id`) PK, `can_edit`, `added_by`, `created_at` | P23(`0018`) | 제한에서 고른 사람. `edit`이면 고칠 사람, `view`면 볼 사람이고 그 가운데 `can_edit`이 고칠 사람이다. `none`이면 비어 있다 |
| `page_versions` | `id`, `page_id`, `version_no`, `title`, `content_json`, `content_text`, `created_by` — (`page_id`,`version_no`) uq | P2 | **append-only** |
| `audit_events` | `id`, `action`, `actor_id`, `target_type`, `target_id`, `detail` jsonb, `ip`, `request_id`(P11), `created_at` | P1 | **append-only** (트리거로 UPDATE/DELETE 차단). `request_id`는 그 요청의 번호 — 앱 로그·nginx 로그와 잇는다 |
| `attachments` | `id`, `page_id`, `sha256`, `filename`, `mime`, `size`, `uploaded_by`, `deleted_at` | P3 | 내용 해시로 저장, 원본 파일명은 메타데이터 |
| `comments` | `id`, `page_id`, `parent_id`, `body_json`, `created_by`, `deleted_at` | P3 | |
| `labels` / `page_labels` | `id`,`name` / (`page_id`,`label_id`) | P3 | |
| `notifications` | `id`, `user_id`, `kind`, `page_id`, `comment_id`, `actor_id`, `read_at`, `created_at` | P4 | 앱 내 알림함. **`actor_id`는 P8부터 null 가능** — 같이 쓴 문서에서 부른 사람을 확실히 모를 때다 (`P8_설계서_Mention` D절) |
| `page_realtime` | `page_id` PK, `state` bytea, `version_no`, `authors` jsonb, `updated_by`, `updated_at` | P6 · P8(`authors`) | Yjs 상태. **파생 데이터**라 지워도 정본에서 다시 시작한다 (보류 4). 페이지가 지워지면 CASCADE. `authors`는 멘션을 만든 사람의 장부다 — 멘션 자리마다 만든 사람, 어느 연결이 어느 글자를 들여왔나, 옮김을 가리는 사라진 이름 (`P8_설계서_Mention` C.2절). 그 안의 `owners`(클라이언트 ID → 주인)는 P9부터 **누가 그 ID로 쓸 수 있나**도 정한다 (`P9_설계서_Gate` D.4) |
| `page_templates` | `id`, `name` uq, `content_json`, `created_by`, `updated_at` | P6 | 페이지 시작 틀. 관리자만 만든다 |
| `llm_providers` | `id`(앱이 만든다), `name` uq, `base_url`, `model`, `api_key_enc`, `created_by` | P10 | 등록한 사내 LLM. 키는 **암호문만**(`v1.…`, AAD = 행 id + 주소 — 옮겨 붙여도, 주소만 바꿔도 풀리지 않는다) — CHECK가 평문을 막는다 |
| `llm_prompts` | `id`, `user_id`, `name`, `content` — (`user_id`,`name`) uq | P10 | 사람마다의 지시문. 보존 기간이 없다 |
| `llm_conversations` | `id`, `user_id`, `title`, `provider_id`(SET NULL), `prompt_name`, `system_prompt`, `pinned_at`, `retain_from`, `updated_at` | P10 | 보관 규칙은 세 시각이다 — `updated_at`(순서)·`retain_from`(보존 기간의 기준)·`pinned_at`(고정). 지시문은 시작할 때의 복사본 |
| `llm_messages` | `id`, `seq`(차례), `conversation_id`(CASCADE), `role`, `content`, `model`, `status` | P10 | 질문과 답. 생각 과정은 넣지 않는다. 대화와 수명이 같다 |
| `password_reset_tokens` | `id`, `user_id`(CASCADE), `token_hash` uq, `password_mark`, `created_at`, `expires_at` | P19 | 메일 재설정 링크. **값은 두지 않고 SHA-256만** — DB가 새어도 링크가 되지 않는다. `password_mark`는 발급 때의 비밀번호 해시에서 뽑은 표시로, 비밀번호가 어느 길로 바뀌었든 링크를 죽인다. 한 사람에게 살아 있는 것은 하나다 (`P19_설계서_Recovery` C.3) |
| `api_tokens` | `id`(= JWT의 jti), `user_id`(CASCADE), `name`, `scopes`(read·write·admin), `created_at`, `expires_at`, `last_used_at`, `revoked_at`·`revoked_reason` | 공개 API(F-015, `0014`) | 프로그램용 토큰. **값은 두지 않고** 서명(`WF_API_JWT_SECRET`)으로 검증해 jti로 이 행을 찾는다. 요청마다 폐기·만료와 사용자 상태를 다시 본다 |
| `chat_rooms` | `id`, `kind`(direct·group), `name`(여럿 방만), `created_by`(CASCADE), `created_at`, `last_seq`, `last_message_at` | 채팅(F-016, `0015`) | 방. `last_seq`는 새 메시지의 번호를 매기는 곳(행 잠금). 스페이스에 속하지 않는다 |
| `chat_members` | `room_id`·`user_id`(복합 키, CASCADE), `joined_at`, `last_read_seq` | 채팅(`0015`) | 참여자. 판정은 이 표에 행이 있는가 하나 — 없으면 방이 있는지도 알려 주지 않는 404 |
| `chat_direct_pairs` | `user_a`·`user_b`(`user_a < user_b`, 복합 키), `room_id`(유일) | 채팅(`0015`) | 1:1 방의 쌍 — 두 사람 사이에 방 하나 |
| `chat_messages` | `id`, `room_id`(CASCADE), `seq`, `sender_id`, `body`(평문), `kind`(`user`·`join`·`leave` — 안내 줄), `client_msg_id`, `created_at` | 채팅(`0015`, `kind`는 `0016`, 나간 사람 조회 인덱스는 `0017`) | 고치지도 지우지도 않는 모양(보류 39). 유일 키 `(room_id, seq)`·`(room_id, sender_id, client_msg_id)` |

### 3.2 규약

- 모든 시각은 UTC `timestamptz`. 표시만 KST로 변환한다. 서버가 여러 대가 되거나 서머타임 지역이 섞여도 비교가 깨지지 않는다.
- 식별자는 `uuid` (`gen_random_uuid()`). 순번 노출을 피하고 병합·이관이 쉽다.
- 삭제는 `deleted_at` soft delete. 물리 삭제는 보존 기간 뒤 배치로, 감사로그에 남긴다.
- **append-only 강제는 두 겹이다** — 트리거와 권한. 기동 중인 앱은 앱 계정(`workfluence_app`)으로 붙고, 그 계정에는 `audit_events`의 `UPDATE`·`DELETE`·`TRUNCATE`가 없다(Phase 13 — 보류 12 닫음. 두 번 미뤘다가 반입 전에 했다). 보존 정리는 소유 계정의 `tools`만 한다.
- **`page_versions`는 UPDATE만 막는다.** DELETE는 허용한다 — 페이지가 물리 삭제되면 버전도 함께 사라져야 한다. `audit_events`(UPDATE·DELETE 모두 차단, 보존 정리만 예외)와 뜻이 다르다 (`0006_constraints`).
- 파생 데이터(`search_text`)는 언제든 재생성 가능해야 한다. 재생성은 `pnpm search:reindex`다. **무엇을 골라 무엇을 쓰는지는 `apps/api/src/pages/reindex.ts` 한 곳에 있고**, 앱(`PagesService.reindexAll`)과 명령(`apps/api/src/cli/reindex.ts` — 개발은 `scripts/reindex.ts`가 감싸 `pnpm search:reindex`, 운영은 `tools`로 `node dist/cli/reindex.js`)이 그것을 쓴다 — 실행 방법만 다르다.

### 3.3 마이그레이션

**손으로 쓴 SQL 파일을 커밋**한다 (보류 17 판정 2026-09-22 — 생성기는 스냅샷 사슬이 0004에서 끊겨 이미 있는 표를 다시 만드는 파일을 낸다). forward-only이며 되돌리는 스크립트를 두지 않는다. 되돌림은 백업 복원으로 처리한다 — 폐쇄망에서 롤백 스크립트를 신뢰하기 어렵고, 잘못된 롤백이 데이터를 잃게 만든다.

| 환경 | 적용 방법 |
|---|---|
| 개발 | `WF_DB_AUTO_MIGRATE=true`면 기동 시 자동 |
| 운영 | **자동 적용 금지.** 배포 절차의 명시적 단계 — compose의 `tools`로 `node dist/db/migrate.js`(소유 계정으로 붙어 앱 계정과 권한도 준다). `api` 컨테이너로는 못 한다 — 앱 계정은 DDL이 없다 (Phase 13). 저장소가 있는 곳은 `pnpm db:migrate` |

환경 스키마가 운영에서 `WF_DB_AUTO_MIGRATE=true`를 **거부**한다. 설정 실수로 운영 DB가 조용히 바뀌는 것을 막는다.

## 4. 권한 판정

```
요청 → AuthGuard (세션 확인 · 사용자 적재 · 비밀번호 변경 강제 확인)
         │
         ├─ 시스템 행위 판정:  shared.can(user, action)          → 403
         ├─ 스페이스 판정:     shared.spaceAccess(user, space, membership, memberCount)
         │                       → { canRead, canWrite, canManageMembers, canEditInfo(P15), canChangeStatus, canDelete, isOwner, crewFrozen(P16) }
         ├─ 페이지 판정(P23):  shared.pageAccess(user, { kind, spaceAccess }, 자기부터 뿌리까지의 제한)
         │                       → { canRead, canWrite, canComment, canRestrict }
         │                       (창구는 PageAccessService 하나 — 볼 수 없으면 없는 페이지와 같은 404 "페이지를 찾을 수 없다")
         └─ 분류 판정(P15):    shared.categoryAccess(user, category, usage) → { canRename, canDelete }
                                 (가드는 로그인만 — 서비스가 분류 행을 잠그고 쓰임을 센 뒤에 판정한다)
```

- **가드는 판정하지 않는다.** 데이터를 모아 공유 함수에 넘기고 결과만 쓴다. 판정 규칙이 한 곳에 있어야 화면과 서버가 어긋나지 않는다.
- 응답의 스페이스 객체에 `access`를 실어 보낸다. 화면이 같은 규칙을 다시 구현하지 않고 버튼 노출을 결정한다.
- 기본 거부. **로그인은 언제나 요구한다** — 예외는 `@Public`을 명시한 핸들러(로그인·가입·계정 찾기(P19부터 메일 재설정 요청·링크로 새 비밀번호·email 확인 요청도)·화면 설정(`config`)·비밀번호 규칙(`password-rules`, P13))뿐이다.
- 그 위에 `@RequireAction`으로 행위를 선언하면 `can()`으로 한 번 더 건다. **행위를 선언하지 않은 핸들러는 "로그인한 사람이면 누구나"의 뜻이다** — 데이터 범위를 스스로 좁히는 핸들러(`/api/auth/me` 등)가 여기 해당한다. 남의 데이터를 다루는 핸들러에 선언을 빼면 그것은 결함이다. **예외는 판정이 대상의 상태에 달린 핸들러**다 — 스페이스의 상태 바꾸기·지우기(`spaceAccess`), 분류의 이름 바꾸기·지우기(`categoryAccess`, P15)는 행위를 선언하지 않고 서비스가 대상을 읽어(분류는 잠가) 공유 함수로 판정한다. 선언을 두면 판정할 수 있는 사람까지 가드가 먼저 막는다.

## 5. 문서(본문) 계약

- 저장 형식은 **ProseMirror JSON**. 서버는 HTML을 받지 않는다.
- `shared/document.ts`의 허용 목록(노드·속성·마크·자식·노드별 마크)과 값 규칙(링크 주소·제목 단계·표 칸 정렬·열 너비), 깊이·노드 수 한도 밖이면 400. 링크는 `http(s)`·내부 경로·앵커만 허용한다.
- **편집기 스키마와 서버 허용 목록은 같다** — `apps/web/src/components/extensions.spec.ts`가 노드·속성·마크·자식·노드별 마크를 양쪽으로 대조한다(P9 D.7). 편집기 확장을 추가할 때 허용 목록도 같은 커밋에서 넓히고, 문서 스키마 버전을 올린다. 편집기도 서버와 **같은 식**으로만 링크를 만든다(이메일은 글자로 남는다).
- **실시간 편집의 변경도 적용하기 전에 같은 목록으로 본다** (`apps/api/src/pages/domain/gate.ts`). 어긋나면 받지 않고 그 연결을 끊는다 — REST의 400에 해당한다. 서버에서 보류될 조각과 남의 클라이언트 ID로 쓴 조각도 받지 않는다 (P9 D.3·D.4). 노드 수 한도는 문 앞에서 세지 않는다 — 넘기면 자동 저장이 멈추고 서버가 방의 화면에 그 까닭을 알린다 (P9 D.9).
- 검색용 평문은 서버가 JSON에서 추출한다. 클라이언트가 보낸 텍스트를 믿지 않는다.

## 6. 교체 가능성 (DIP 경계)

| 축 | 지금 | 경계 | 교체 시나리오 |
|---|---|---|---|
| 인증 제공자 | 로컬 + OIDC | `AuthProvider` 주입 토큰 | SAML·다른 IdP·인증서 |
| 파일 스토리지 | 로컬 디스크(볼륨) | `StorageProvider` | MinIO·S3 호환·NAS |
| 검색 | PostgreSQL ILIKE + pg_trgm | `SearchProvider` | pg_bigm·외부 엔진 |
| 실시간 상태 | Yjs (`page_realtime`). **JSON이 정본이고 이것은 파생** | 게이트웨이가 상태를 읽고 쓰는 지점 | 다른 CRDT, 또는 실시간 편집을 끄는 것(`WF_COLLAB_ENABLED=false`) |
| 알림 발송 | 앱 안 알림함 + 사내 메일 API | `MAIL_SENDER` 토큰 (`mock`/`http`) — 요청 모양은 `apps/api/src/mail/domain/request.ts` 한 곳(P18) | 사내 메신저, 다른 메일 게이트웨이 |
| LLM 질문 | 사내 LLM의 OpenAI 호환 API (vLLM) | `LLM_CLIENT` 토큰 (`openai.client.ts`) | 다른 형식의 사내 LLM 게이트웨이. 형식 읽기는 `domain/openai.ts` |
| 대화 도우미 | 없음(예전 LLM 질문) 또는 도킹 모듈 하나 | 규격 `docs/P25_규격_Dock.md` — 주입 토큰이 아니라 HTTP와 주고받는 글이 경계다. 판정은 공유 `dock.ts` | 다른 모듈, 규격의 다음 판 |

테스트에서는 이 인터페이스의 대역(fake)을 쓴다. 단 **PostgreSQL은 대역을 쓰지 않는다** — SQL·제약·트랜잭션이 곧 로직이라 대역으로 검증하면 실패를 놓친다.

## 7. 환경과 명령

| 환경 | 런타임 | DB | 비고 |
|---|---|---|---|
| 개발·빌드 (Linux) | Node 24 직접 실행 + Docker | 임베디드 PostgreSQL (`.local/pgdata`) | 2026-09-21 통합. 데이터는 저장소 안 `.local/`, 이미지 빌드 → `docker save` |
| 운영 (폐쇄망) | Docker compose | postgres 컨테이너 | 인터넷 없음 |

명령은 **`pnpm <script>` 형태로만** 문서에 적는다. 구현은 `tsx` 스크립트라 OS가 바뀌어도 같게 동작한다 (`CLAUDE.md` 4.1절). 개발과 빌드가 한 호스트가 됐어도 **컨테이너에서 되는지는 따로 확인한다** — 운영은 컨테이너다 (`CLAUDE.md` 0.3절).

| 스크립트 | 하는 일 |
|---|---|
| `check:env` | Node·pnpm·`.env`·DB·마이그레이션·데이터 경로·디스크 여유 → `READY` |
| `dev:db` | 임베디드 PostgreSQL 기동 |
| `db:migrate` / `db:seed` | 마이그레이션 적용 / 시드. **생성은 쓰지 않는다** (보류 17) |
| `dev` / `build` / `start` | 개발 서버 / 빌드 / 실행 |
| `search:reindex` | 검색 인덱스 재생성 (본문 JSON → `pages.search_text`) |
| `trash:purge` | 보존 기간을 넘긴 휴지통 항목 물리 삭제 (첨부 파일 실체까지) |
| `audit:purge` | 보존 기간을 넘긴 감사기록 삭제. `0005`의 예외를 열어 그 구간만 지운다 |
| `backup:create` / `backup:restore` | 백업(DB 덤프 + 첨부) 만들기 / 되살리기. 복원은 **빈 볼륨에만** |
| `release:bundle` / `release:verify` | 반입 묶음 만들기 / 필수 파일·체크섬·매니페스트 검사 |
| `load:test` | 동시 N세션 읽기 시나리오. p50·p95·max와 오류 수 |
| `mail:test <받는 주소>` | 사내 메일 API로 시험 메일 한 통 — 설정을 말하고 결과와 까닭을 말한다(운영은 `tools`의 `node dist/cli/mail-test.js`, P18) |
| `lint` / `typecheck` / `test` / `test:cov` / `test:e2e` / `verify:docs` | 검사 |
| `check` | lint + typecheck + test + verify:docs (CI와 동일) |

## 8. 테스트 전략

| 등급 | 대상 | 방법 | 관문 |
|---|---|---|---|
| A | `packages/shared/**`, `apps/api/src/**/domain/**` | 테스트 먼저 (Red→Green→Refactor) | 라인·브랜치 ≥90% |
| B | api 나머지, web 컴포넌트 | 구현 후. api는 **실제 PostgreSQL**(테스트 DB), 외부는 대역 | api ≥70%, web은 측정만 |
| C | `e2e/**` | Playwright, Phase당 핵심 흐름 1~3개 | 통과/실패 |

- **web에 커버리지 관문을 두지 않는다**: 렌더링 코드의 라인 커버리지는 품질과 상관이 약하고, 숫자를 맞추려는 테스트를 낳는다. 무시되는 관문은 없는 것보다 나쁘다.
- **skip은 통과가 아니다.** 검증기록에 skip 건수를 적는다.
- E2E는 **자기가 필요한 상태를 직접 만든다.** 사람이 화면에서 바꿀 수 있는 시드 데이터를 전제로 두지 않는다 (프로토타입에서 실제로 깨졌다).

## 9. 배포 경로

```
개발 PC ──git push──▶ GitHub ──git pull──▶ Linux 서버
                                              │ docker build (멀티스테이지)
                                              │ docker save → tar + sha256
                                              │ (대상에 Docker가 없으면) pnpm release:docker → Docker 묶음 tar + sha256
                                              ▼
                                      [반입 절차] ──▶ 폐쇄망 (RHEL 9)
                                                        │ (Docker가 없으면) 서명 판정 → dnf install(서명 검사 켬) → docker 켜기
                                                        │ docker load
                                                        │ .env 작성
                                                        │ up -d postgres
                                                        │ tools: migrate (명시적 단계 — 앱 계정·권한도)
                                                        │ tools: seed (첫 root — 빠뜨리면 아무도 로그인 못 함)
                                                        │ docker compose up -d
                                                        ▼
                                                   사후 검증 체크리스트
```

- 이미지 3종: `app`(Nest + SPA), `nginx`, `postgres`.
- 빌드 스테이지에서 의존성 설치·빌드, 런타임 스테이지에는 산출물과 production 의존성만. 베이스는 `node:24-bookworm-slim` (alpine은 네이티브 모듈 호환 위험).
- 컨테이너는 non-root, 헬스체크. `restart` 옵션은 두지 않는다 — 재부팅 뒤에는 사람이 `docker compose up -d`로 올린다(2026-10-12).
- 반입 묶음 구성의 단일 출처는 **코드**다 (`packages/shared/src/release.ts`의 `RELEASE_REQUIRED_FILES`). 반입 당일의 절차는 [`docs/guide/설치및실행가이드.md`](guide/설치및실행가이드.md)다.
- 대상은 RHEL 9다(Phase 20). 들고 갈 것은 반입 묶음 하나 — 서버에 Docker가 없으면 **Docker 묶음**(빌드 서버에 깔린 판의 Docker CE RPM과 그것이 늘 쓰는 RHEL 부품 + firewalld가 없는 서버에 모자란 RHEL 부품 + 판·라이선스 목록 + Docker 공개키 — `pnpm release:docker`, linux서버배포가이드 12-1절)도. 앱의 코드·구성은 대상에 따라 바뀌지 않는다.

## 10. Phase별 추가 지점

| Phase | 이 설계에 더해지는 것 |
|---|---|
| 1 | `auth`·`users`·`audit` 모듈, `users`·`sessions`·`audit_events` 테이블, OIDC 제공자 구현, 세션·CSRF 미들웨어 |
| 2 | `spaces`·`pages` 모듈과 테이블, 편집기, 버전·충돌 |
| 3 | `search`·`attachments`, 댓글·라벨, trigram 인덱스, 스토리지 제공자 |
| 4 | 관리 화면, 권한 세분화, 휴지통, 알림, `settings` 관리 UI |
| 5 | 배포·운영 문서, 백업·복원, 부하·보안 점검 |
| 6 | 실시간 편집(JSON 정본 + Yjs 파생, 보류 4), 버전 비교, HTML 내보내기, 템플릿, 멘션 메일. PDF·가져오기는 하지 않는다 |
| 7 | 반입 전 강화 — 살아 있는 연결의 권한 재판정·하트비트, 이미지 군살 제거 |
| 8 | 멘션 귀속 — `pages/domain/makers.ts`(멘션을 만든 사람의 장부: 새로 생긴 멘션 자리 · 어느 연결이 어느 글자를 들여왔나 · 옮김을 가리는 사라진 이름), `page_realtime.authors`, `notifications.actor_id` null 허용 (`0008`) |
| 9 | 실시간 편집의 관문 — `pages/domain/gate.ts`(되풀이 검사·완결·구조·주인 규칙), `pages/domain/presence.ts`(사람 표시 거르기), 허용 목록의 자식·노드별 마크·값 규칙, 편집기 확장 목록 하나(`apps/web/src/components/extensions.ts`)와 대조 테스트, 감사 종류 `page.collab.reject`, 서버만 보내는 저장 상태 알림 `COLLAB_MSG.status`(P9 D.9), 화면의 연결 상태 기계 `apps/web/src/components/collabLink.ts`. 화면의 동기화 라이브러리는 `@tiptap/y-tiptap`이다(P9 B.1). 마이그레이션 없음 |
| 10 | 사내 LLM 질문 — `llm/` 모듈(등록 root만·키 암호화·NDJSON 중계·보관 규칙·한 시간마다 만료 정리), 표 넷(`0009_llm`), 정책값 셋(`llmRetentionDays`·`llmConversationMax`·`llmPinnedMax`), 환경변수 둘(`WF_LLM_MASTER_KEY`·`WF_LLM_TIMEOUT_MS`), 감사 종류 넷, 공유 계약 `llm.ts`·`markdown.ts`, 교체 축 `LLM_CLIENT`, 화면 셋과 페이지 복사 버튼, web 컴포넌트 시험 틀(`happy-dom`, 보류 28) |
| 11 | 운영 로그·위임·반입 설정 — 요청 번호(nginx `$request_id` → `X-Request-Id`)·요청 문맥(`AsyncLocalStorage`)·앱 접근 로그·event 코드(`LOG_EVENTS`, 장애대응가이드와 대조)·감사 `request_id`, `users.grants`와 `can()`의 위임(`llm.manage`), compose 로그 순환·nginx JSON 로그·사내 CA 시작 스크립트(`0010_ops`) |
| 12 | 답을 기다리는 표시·문서 모양의 한계 — LLM 질문 화면의 기다린 초와 "답변이 늦어지고 있습니다."(흐름 상태 기계 `waitingSince`), 편집기 스키마의 순서·개수 규칙(`NON_EMPTY_NODES`·`FIRST_CHILD` — 정본 검증과 실시간 상태의 변환, 대조 시험이 증명. 목록 항목의 첫 자식은 관문 `gate.ts`가 적용한 뒤로 본다), 실시간 편집 프레임 16MiB(`COLLAB_LIMITS`, 넘으면 1009와 감사)·표 칸 값의 범위(`TABLE_LIMITS`, 편집기가 붙여 넣은 값을 줄이고 범위를 넘는 표 명령은 하지 않는다) |
| 13 | 반입 준비 — 로그인 경로(한 계정씩 줄 `KeyedSerial`, 비밀번호 확인·해시는 트랜잭션 밖 · 프로세스의 argon2 동시 실행 상한 `ConcurrencyGate`, 실패 횟수는 한 문장으로), 계정 정지(`users.status` = `suspended`, 정지하면 세션·편집 연결을 끊는다), 사용자 목록의 찾기·거르기·나누기, DB 계정 둘(앱 `workfluence_app` — 마이그레이션이 만들고 권한을 준다 `apps/api/src/db/app-role.ts`), compose `tools`(마이그레이션·시드·월간 작업 `apps/api/src/cli`), 반입 묶음의 운영 문서와 이미지의 커밋 라벨 |
| 14 | 페이지 트리와 스페이스를 화면에서(F-007·F-008) — 옮기기의 자리를 형제 가운데 몇 번째로 굳히고 서버가 새 자리 값을 정한다(`placeAt` — 자리에 틈 `PAGE_POSITION_GAP`을 두어 보통 한 줄만, 틈이 없을 때만 한 문장으로 다시 매긴다), 트리를 바꾸는 네 길(옮기기·만들기·지우기·휴지통 되살리기)이 스페이스마다 잠금(`page-tree:<스페이스>`, 대기 2초 뒤 409 — `tree-lock.ts`)을 쓰고 잠근 뒤 대상을 다시 읽는다, 식별자는 경계에서 소문자로(`idSchema`·`parseId`), 모든 스페이스 목록을 DB가 찾고 거른다(`q`·`status`, `SPACE_LIST_MAX`, 보기는 질의 넷), 화면 넷(트리 펼치기 · 옮기기 칸 · 관리 칸 · 관리 콘솔의 스페이스). 마이그레이션 없음 |
| 15 | 맡기는 권한(보류 32·33) — 위임 규칙표(`DELEGATION`: LLM 연결 관리는 root가 관리자에게, 분류 관리·관리자가 건 중지 풀기·스페이스 관리 전체는 관리자·root가 member에게)와 `canGrant`, 받는 역할의 CHECK와 `spaces.suspended_by_owner`(`0012_grants`), `spaceAccess`의 `canEditInfo`·지금 상태에서 바꿀 수 있는가(`canChangeStatus`), 읽지 못해도 중지·지우기(`manageContext`), `categoryAccess`와 분류의 쓰임·지우면 분류 없음, 공용 `CategoryList` |
| 16 | 관리자가 건 중지 동안 Crew를 얼린다(보류 35) — `spaceAccess.canManageMembers`에 중지를 건 사람을 넣고(주인은 관리자가 건 중지면 거짓) `crewFrozen`(막힌 주인 — 서버의 까닭과 화면의 안내가 이것 하나를 본다)을 더한다. Crew 쓰기는 판정하고 공간 행을 잠그고 다시 판정한다(`FOR NO KEY UPDATE` — 판정한 상태에서만 쓴다, 권한 없는 사람은 줄에 서지 않는다). 데이터·마이그레이션 없음 |
| 17 | PC 화면과 한 체계의 UI(F-010) — 한 틀(`AppLayout`: 위 막대·왼쪽 칸·본문, 화면이 `SideSlot`으로 왼쪽 칸을 채운다 — 스페이스 안은 페이지 트리, LLM은 대화 목록)과 카드 틀(`AuthLayout`)을 중첩 경로가 씌운다, 토큰·요소 기본값·부품은 `styles.css` 한 파일(화면별 CSS 없음), 공통 부품(`ui.tsx` — 머리·알림띠·Field·구획 폼·거르기 줄·빈 상태·배지)과 확인 대화(`<dialog>`), 역할·운영 설정·감사 행위의 한글 이름. 비밀번호 초기화 요청을 관리자의 알림으로(`password.reset.request` — 받는 사람은 `canManageUser`), 모든 화면의 알림 영역, 감사 기록 단계(운영 설정 `auditLevel`, `AUDIT_MIN_LEVEL` — 필수 기록은 늘). 새 의존성·마이그레이션 없음 |
| 18 | 사내 메일 API 설정(F-012) — 요청 모양을 사용자가 준 사내 API 설명(`subject`·`content`·`receivers`·`sender_name`)으로 한 곳(`apps/api/src/mail/domain/request.ts`)에 두고, 주소·형식(평문·마크다운)·보내는 이름·인증 헤더를 `WF_MAIL_*` 설정으로(기동 검사는 공유 `mail.ts`·`env.ts`). 메일 글은 `domain/compose.ts`(평문·마크다운 — 마크다운은 공유 `markdownText`로 이스케이프), 제목은 보내는 경계에서 한 줄로. 시험 명령 `apps/api/src/cli/mail-test.ts`(compose `tools`) |
| 19 | 비밀번호를 잊었을 때 두 길·서식 단추 줄(F-011·F-013) — 두 길의 조건을 표시 이름+email로, 메일 재설정 링크(`auth/recovery.service.ts` · `domain/reset-link.ts` — 32바이트 값의 해시만·30분·한 번·5분에 한 통, 받는 계정은 공유 `canResetPasswordByMail`, 쓰기는 로그인 줄 안에서 세션·링크를 지운다), email 확인 요청(`email.confirm.request` — 받는 사람은 root), 운영 설정 `passwordResetMail`, 표 `password_reset_tokens`(`0013_recovery`). 편집기와 댓글 칸의 서식 단추 줄(`formatActions.ts` — 허용 목록·편집기 스키마는 그대로). 새 `WF_` 키·의존성 없음 |
| 20 | RHEL 9에 반입(F-014) — 들고 갈 것의 목록(설치및실행가이드 0.1절 — 반입 묶음, 서버에 Docker가 없으면 Docker 묶음), Docker 묶음(`pnpm release:docker` — `scripts/docker-bundle.ts`, 빌드 서버에 깔린 판의 RPM·`PACKAGES.txt`·Docker 공개키·지문. 판정은 공유 `release.ts`의 `DOCKER_BUNDLE_RPMS`·`dockerKeyProblem`·`rpmSignatureProblems`·`formatPackages`), RHEL 9 준비(설치및실행가이드 0.3·0.4절 — 서명은 임시 RPM DB로 판정하고 dnf도 보게 한다·부딪히는 패키지·망 대역·SELinux를 끄지 않는다·firewalld는 Docker가 연 포트를 거르지 않는다). 앱의 동작·구성·설정 키·의존성 변경 없음 |
| 21 | 채팅과 headless 접속(F-016) — `chat/` 모듈(방·메시지·읽음·사람 찾기 `ChatService`, 사건을 연결로 알리는 `ChatHub`, 한 서버에 편집 게이트웨이와 **경로로 나눠 붙는** WebSocket `ChatGateway`: 화면은 세션 쿠키+같은 출처, headless는 `Authorization: Bearer`), 표 넷(`0015_chat` — 안내 줄 `0016_chat_notices`, 나간 사람 조회 인덱스 `0017_chat_leave_idx`), 방 정보의 `pastMembers`·`members[].username`(F-021·F-022), 환경변수 7개(`WF_CHAT_*`), 로그 event `chat.*` 9개, 공유 계약 `chat.ts`, `RevocationBus.revokeToken`(토큰 하나의 폐기를 그 토큰의 연결에), 공개 API 명세에 채팅 REST 9개와 실시간 연결 규칙, 화면 `ChatPage`(연결 상태 기계 `chatLink.ts`·상태 계산 `chatState.ts`) |
| 22 | 본문의 그림·안내 상자·목차·할 일(F-027) — 문서 스키마 3(허용 목록에 `image`·`callout`·`toc`·`taskList`·`taskItem`, 필수 속성 `REQUIRED_ATTRS`, 빈 문서 판정 `isBlankDocument`), 그림 보기 `GET /api/attachments/:id/image`(첨부가 달린 페이지의 읽기 권한을 판정하고 다운로드로 감사하지 않는다), 내보내기가 그림을 파일 안에 담는다(합계 `EXPORT_LIMITS`), 편집기 노드 `richNodes.ts`·올리기 `imageUpload.ts`. 표·새 `WF_` 키 없음 |
| 23 | 페이지 제한(F-028) — 판정 `pageAccess`(공유 `permissions.ts`), 페이지를 다루는 길의 창구 `pages/page-access.service.ts`(볼 수 없으면 없는 페이지와 같은 404 — 보류 34), 목록 질의에서 거르는 `pages/hidden-pages.ts`(트리·검색·라벨·휴지통·알림), `GET`·`PUT /api/pages/:id/restriction`, `pages.restriction`과 `page_restrictions`(`0018`), 감사 `page.restrict`, 열린 편집 연결을 곧바로 다시 보는 `RevocationBus`의 `recheckPages`·`recheckSpace`, 화면 `RestrictDialog`·자물쇠·옮기기 전의 알림. 새 `WF_` 키 없음 |
| 24 | 화면의 색·글·모양과 어둡게 보기(F-031) — 토큰 두 묶음(`styles.css` 맨 위 — 첫 묶음은 받은 값이라 통째로만 바꾼다, 둘째는 우리 보정), 테마 판정 `apps/web/src/theme.ts`(React 밖, `wf:theme-change`를 낸다), 첫 그림 전에 붙이는 `themeStart.ts`. 박힌 색과 대비는 `styles.spec.ts`가 본다. API·DB·설정 키·의존성 변경 없음 |
| 25 | 도킹(F-032) — `dock/` 모듈(중계·살핌·멈춤·감사), 배선을 `main.ts`와 시험이 같이 쓰는 `bootstrap.ts`, 세션 판정을 가드와 중계가 같이 쓰는 `auth/session-check.ts`, 예전 LLM의 쓰기를 409로 막는 `llm/llm-write.guard.ts`, 공유 계약 `dock.ts`, 환경변수 넷(`WF_DOCK_*`), 감사 `dock.ask`, 로그 event `dock.*`, 화면 `DockPage`·`LlmBasicPage`·`dock.tsx`(상태)·`dockFrame.ts`(주고받는 글). compose의 모듈 자리는 고르지 않으면 없다. 표·의존성 변경 없음 |
| 26 | Confluence에서 옮겨 오기(F-026, 진행 중) — `import/` 폴더: `domain/{entities,storage-format,inventory,report}.ts`(내보내기의 XML을 흘려 읽어 건수만 센다), `domain/{convert-body,body-tree,flow,table-grid,html-entities}.ts`(본문을 우리 문서로 바꾼다), `export-zip.ts`(ZIP을 풀지 않고 읽는다), `sample/`(합성 내보내기와 제한 케이스 — 시험과 예시가 함께 쓴다), 명령 `cli/confluence-inspect.ts`. 앱 모듈이 아니라 명령줄이고 DB를 쓰지 않는다. 의존성 `saxes`·`yauzl` |

## 11. 확장점 — 기능 하나를 더하려면 어디를 만지나

기능 추가 절차는 `CLAUDE.md` 1.4절, 요청 기록은 [`docs/기능백로그.md`](기능백로그.md)다. 이 절은 **비용을 미리 아는 것**이 목적이다. 만지는 층의 수가 곧 크기다.

### 11.1 층과 순서

```
① 계약      packages/shared/src/{constants,schemas,permissions,document}.ts
② 데이터     apps/api/src/db/schema.ts + apps/api/drizzle/ 마이그레이션 SQL
③ 서버      apps/api/src/<모듈>/ (컨트롤러 → 서비스 → 리포지토리)
④ 화면      apps/web/src/{pages,components,layout} — 공통 부품(ui.tsx)과 styles.css의 부품 클래스만 쓴다(P17 NFR-171)
⑤ 검증      각 층의 *.spec.ts + e2e/
⑥ 문서      P{N}_설계서 설정·API 표 → 학습가이드 → 운영가이드
```

**항상 ①부터 간다.** 계약을 먼저 고치면 서버와 화면이 같은 정의를 보므로 "버튼은 보이는데 누르면 거부"가 생기지 않는다. 화면부터 만들면 그 화면에 맞춰 서버를 끼워 넣게 되고, 규칙이 두 곳으로 갈라진다.

### 11.2 요청 유형별 비용

| 원하는 것 | 만지는 층 | 크기 | 주의 |
|---|---|---|---|
| 화면 문구·버튼 위치·정렬 순서 | ④ | S | 문구가 판정에 쓰이면 ①의 상수로 |
| 목록에 열 하나 추가 (이미 있는 값) | ①③④ | S | 응답 뷰 타입이 ①에 있으므로 거기도 넓힌다 |
| 새 화면 (기존 데이터를 다르게 보여줌) | ③④⑤ | M | 권한 판정을 새로 만들지 말고 기존 함수를 쓴다 |
| 입력 항목 하나 추가 | ①②③④⑤ | L | 기존 행의 빈 값을 시드가 채우는지 확인 |
| 새 개체 (예: 문서 템플릿) | 전부 | L | 감사 이벤트 종류와 권한 행위를 ①에 먼저 등재 |
| 정책값 조절 (세션 시간·업로드 상한) | 설정만 | S | `CLAUDE.md` 5절 세 갈래 중 어디인지 먼저 판정 |
| 권한 규칙 변경 | ① + 그 테스트 | M | `permissions.ts` 한 곳만 고친다. 화면·서버가 따라온다. **페이지의 보기 제한만 예외다**(P23) — 목록은 질의에서 걸러야 해서 `apps/api/src/pages/hidden-pages.ts`의 조각도 함께 고친다. 둘이 같은 답인지는 무작위 트리로 견주는 통합 시험(`apps/api/src/pages/hidden-pages.integration.spec.ts`)이 본다 |
| 편집기 기능 추가 (표·각주 등) | ① + ④ | M | **허용 목록과 편집기 확장을 같은 커밋에서 넓히고 문서 스키마 버전을 올린다.** 빠뜨리면 대조 테스트가 먼저 깨진다 — 넘어가면 그 기능을 쓰는 순간 실시간 편집이 끊긴다(관문) |
| 인증 방식 추가 (SAML 등) | 6절 축 | M | 주입 토큰 뒤에 구현을 더한다. 상위 로직은 안 바뀐다 |
| 첨부 저장 위치 변경 (NAS·S3) | 6절 축 | M | 같음 |
| 검색 엔진 교체 | 6절 축 | M | 같음. 색인은 파생 데이터라 재생성 가능하다 |
| 외부 시스템 알림 (메일·메신저) | ③ + 설정 | M | 폐쇄망에서 닿는 곳인지 먼저 확인 |
| 사내 LLM의 형식이 다르다 (다른 게이트웨이) | 6절 축 | M | `LLM_CLIENT` 뒤의 어댑터(`apps/api/src/llm/openai.client.ts`)와 형식 읽기(`domain/openai.ts`)만 바꾼다 |
| 대화 모듈을 바꾸거나 규격의 판이 오른다 | 6절 축 | S · M | 같은 판의 다른 모듈은 설정만 바꾼다. 판이 오르면 공유 `dock.ts`와 `apps/api/src/dock/`·화면의 `dockFrame.ts`를 고치고 H-번호 시험을 다시 본다 |
| 사내 메일 API의 형식이 다르다 (현장의 API가 다른 필드·성공 판정) | 6절 축 | S | 요청 모양(`apps/api/src/mail/domain/request.ts`)과 그 시험만 바꾼다. 주소·형식·보내는 이름·인증 헤더는 이미 설정이다(P18) |
| 사람에게 **다른 행위도** 맡긴다 | 권한 판정 | L | `DELEGABLE_ACTIONS`와 규칙표 `DELEGATION`(`packages/shared/src/permissions.ts` — 받는 역할과 주는 사람)에 하나 더하고, 마이그레이션으로 `users_grants_known_chk`·`users_grants_holder_chk`를 고친다 — 잊으면 `apps/api/src/db/constraints.integration.spec.ts`가 둘이 다르다고 막는다. 사용자 관리 화면의 이름표(`GRANT_LABELS`)는 타입이 채우라고 한다. 받은 사람은 행위자가 할 수 없는 위임을 가진 셈이 되므로 관리의 우열(`canManageUser`)이 저절로 따라간다 |
| 프로그램·에이전트도 쓰게 한다(공개 API v1에 경로를 더한다) | ③ + 경로 표 | S~M | 화면용과 **같은 서비스·유스케이스**를 부르는 얇은 컨트롤러(`apps/api/src/v1/`, `@UseV1()`)를 더하고, **경로 표 `V1_OPERATIONS`**(`packages/shared/src/v1-spec.ts`)에 한 줄 + 응답 스키마(`v1-responses.ts`)를 더한다. 빠뜨리면 계약 시험(`v1-openapi.contract.integration.spec.ts`)이 막는다. 규칙을 컨트롤러에 다시 쓰지 않는다 — 유스케이스에 없으면 유스케이스로 먼저 옮긴다. 설계는 [설계서_PublicApi](spinoff/public-api/설계서_PublicApi.md), 쓰는 법은 [API 사용가이드](spinoff/public-api/API사용가이드.md) |
| 새 로그 줄을 더한다 | 로그 | S | `LOG_EVENTS`(`packages/shared/src/constants.ts`)에 코드를 더하고 `logLine()`으로 남긴다. 장애대응가이드 7.28절 표에 한 줄 — 빠뜨리면 `verify:docs`가 막는다 |

### 11.3 값을 추가할 때 함께 고쳐야 하는 짝

하나만 고치면 조용히 어긋나는 짝들이다. **같은 커밋에서** 함께 고친다.

| 고친 것 | 함께 고칠 것 | 안 하면 |
|---|---|---|
| 환경변수 추가·개명 | `.env.example` · 그 Phase 설계서의 설정 항목 표 · `deploy/compose.yml` · `scripts/win-launcher.mjs`(Windows 체험 묶음이 이름으로 쓰는 키 — 경로·DB 주소·비밀 값) | 기동 실패 또는 운영에서만 값이 빈다. 체험 묶음은 CI(Linux)로는 드러나지 않고 병합 뒤 Windows 러너에서 뜨지 않는다 — 병합 뒤 main의 Windows 묶음 실행을 본다(`CLAUDE.md` 1.1절 8-1 ⑥). 없어진 키는 여는 스크립트가 알리고 앱에 넘기지 않지만(옛 `data\` 를 옮겨 온 경우), 여는 스크립트가 이름으로 쓰는 키를 바꾸면 묶음이 깨진다 |
| 감사 이벤트 종류 추가 | `constants.ts`의 목록 · 기록하는 지점 | 기록이 안 남거나 과거 로그와 이름이 어긋난다 |
| 권한 행위 추가 | `permissions.ts`의 허용 표 · 엔드포인트 가드 | 기본 거부라 아무도 못 쓴다 |
| 편집기 확장 추가 | 문서 허용 목록(노드·속성·마크·자식·노드별 마크) · 문서 스키마 버전 | 대조 테스트가 깨진다. 넘어가면 REST는 400, 실시간 편집은 그 기능을 쓰는 사람의 연결이 끊긴다 |
| 테이블 컬럼 추가 | 마이그레이션 SQL · 시드의 빈 값 채우기 | 기존 행이 비어 있는 채로 남는다 |
| 공개 API v1의 경로·응답 모양 변경 | `V1_OPERATIONS` 한 줄 · `v1-responses.ts` · [API 사용가이드](spinoff/public-api/API사용가이드.md)의 예 | 계약 시험이 깨진다(경로 표 ↔ 컨트롤러, 실제 응답 ↔ 스키마). v1은 더하기만 한다 — 빼거나 뜻을 바꾸면 v2 |
| API 응답 모양 변경 | `schemas.ts`의 뷰 타입 · 화면 | 타입 검사는 통과하고 화면만 깨진다 |

### 11.4 확장을 싸게 유지하는 규칙

- **판정은 한 곳에서.** 권한·정책 판정을 화면에서 다시 구현하지 않는다. 서버가 응답에 판정 결과를 실어 보내고 화면은 그대로 쓴다.
- **교체 가능한 축은 인터페이스 뒤에.** 6절의 축들은 구현을 갈아도 상위 로직이 안 바뀐다. 새 기능이 그 축에 걸리면 축을 늘리지 말고 구현을 더한다.
- **파생 데이터는 재생성 가능하게.** 검색 색인처럼 원본에서 다시 만들 수 있는 것은 정본으로 취급하지 않는다.
- **새 문서 종류를 만들기 전에 기존 문서에 절을 더할 수 없는지 본다** (`CLAUDE.md` 10절).
- **순환 참조를 만들지 않는다.** 두 모듈이 함께 쓰는 변환 함수는 제3의 파일로 뺀다. CommonJS에서 순환이 생기면 타입 검사는 통과하고 기동만 실패한다 (2.1절).

### 11.5 확장을 비싸게 만드는 것 — 피할 것

| 피할 것 | 왜 |
|---|---|
| 화면에만 규칙을 넣는 것 | 서버가 막지 않으면 보안이 아니고, 서버가 따로 막으면 규칙이 둘이 된다 |
| 설정 키를 만들고 배선하지 않는 것 | 값을 바꿔도 아무 일이 없다. 로그는 "읽었다"만 보여준다 |
| 호출자 없이 계약을 미리 늘리는 것 | 검증되지 않은 계약이 쌓인다. Phase 0에서 이미 한 번 겪었다 (`CLAUDE.md` 보류 10) |
| 되돌리기 스크립트에 의존하는 것 | 잘못된 되돌리기가 데이터를 더 잃게 만든다. 되돌림은 백업 복원이다 |
| 예외 목록으로 관문을 통과시키는 것 | 증상만 지우고 원인이 남아 다음 실패를 예약한다 |

## 12. 관련 문서

| 문서 | 관계 |
|---|---|
| [`docs/scope-definition.md`](scope-definition.md) | 상위 — 무엇을·왜 |
| [`CLAUDE.md`](../CLAUDE.md) | 규칙 |
| [`docs/P0_설계서_Foundation.md`](P0_설계서_Foundation.md) | Phase 0 요구사항과 상세 설계 |
| [`docs/learnSystem/학습가이드_시스템이해.md`](learnSystem/학습가이드_시스템이해.md) | 개발 용어 없이 읽는 설명 |
| [`docs/guide/장애대응가이드.md`](guide/장애대응가이드.md) | 증상에서 조치로 |
| [`docs/기능백로그.md`](기능백로그.md) | 기능 요청 접수 상태 |
