# Confluence 개발 요구사항 체크리스트 (원문)

- 접수일: 2026-12-29
- 용도: Confluence 대체 기준 요구사항 166건의 원문 보존 ([CLAUDE.md](../../CLAUDE.md) 11절)
- 관련 문서:
  - LLM 분석·갱신용 정형 매트릭스: [confluence-matrix.yaml](../internal/confluence-matrix.yaml)
  - 사람용 요약·의사결정 분석서: [분석서_Confluence요구사항.md](../분석서_Confluence요구사항.md)
- 주의: 본 문서의 `F-002`~`F-024` ID는 기존 [기능백로그.md](../기능백로그.md)의 내부 백로그 ID와 별개다. 매트릭스에서는 혼동을 막기 위해 `CF-` 접두(`CF-F-002` 등)로 구분한다.

---

# Confluence 개발 요구사항 체크리스트

- 우선순위: P1 > P2 > P3
- ID: F=기능(116개), N=비기능(24개), I=인프라·배포(26개). 숫자는 엑셀의 No와 같음
- 본문의 C5는 F-045, G3는 F-096을 가리킴. p.xx는 원본 문서 쪽수

## 1. 기능 요구사항

### A. 스페이스

- [ ] F-002 [P1] (공간 모델) 스페이스 데이터 모델: 스페이스 엔티티(이름·Key·설명·아바타·소유자·상태·카테고리) 정의. 스페이스 하위에 페이지 트리·블로그·첨부파일·라벨이 속하는 계층 모델 설계
- [ ] F-003 [P1] (공간 모델) 사이트 스페이스(Global): 팀·프로젝트 단위 공용 스페이스 생성. 생성 시 템플릿 선택, Space name / Space key 입력, 생성 권한 통제
- [ ] F-004 [P1] (공간 모델) 개인 스페이스: 사용자별 개인 스페이스 생성(Add Personal Space), 비공개 유지 또는 공개 전환, People Directory와 개인 프로필 하위에 노출
- [ ] F-005 [P1] (공간 탐색) 스페이스 디렉터리: All / Site / Personal / My / Archived Spaces 탭과 카테고리별 목록 제공, 페이지네이션·정렬
- [ ] F-006 [P1] (권한) 스페이스 권한 설정: 스페이스 단위 권한 부여: 로그인 사용자(Licensed Users) 권한과 익명 사용자(Anonymous Access) 권한을 분리 설정. Edit Permissions 화면
- [ ] F-007 [P2] (커스터마이즈) 사이드바 구성: Space details(이름·아바타 변경), Pages/Blog 바로가기, Space shortcuts(자기 스페이스 페이지·타 스페이스 페이지·외부 URL), Navigation display options(페이지 트리 / 하위페이지 표시)
- [ ] F-008 [P3] (커스터마이즈) 테마 적용: 스페이스별 테마(기본·문서) 적용/해제. 테마를 확장 설치로 추가할 수 있는 플러그인 구조
- [ ] F-009 [P3] (커스터마이즈) 컬러 스키마: 스페이스별 커스텀 색상 지정: Top Bar, Top Bar Text, Header Button Background/Text, Top Bar Menu Item Text, Search Field Background/Text, Heading Text, Links
- [ ] F-010 [P3] (커스터마이즈) 레이아웃 정의: Site layout(머리글·바닥글 등 공통 골격), Content layout(코멘트·첨부 등 본문 외형), Export layout(HTML 내보내기 여백·모양) 3계층 정의
- [ ] F-011 [P1] (공간 관리) 스페이스 삭제: 삭제 확인 절차를 둔 스페이스 삭제, 삭제 권한 통제, 삭제 시 콘텐츠 처리 정책(연쇄 삭제 vs 휴지통)
- [ ] F-012 [P2] (공간 관리) 스페이스 아카이브: Status=Archived 설정. 아카이브 시 ① 기본 검색 제외 ② 빠른 탐색 미노출 ③ 일반 공간 목록 미노출 ④ 활동 스트림 미노출 ⑤ 대시보드 미노출. 검색에서 '아카이브 포함' 옵션으로만 노출
- [ ] F-013 [P2] (공간 관리) 스페이스 내보내기: Normal Export(권한 있는 페이지 인쇄/PDF), Full Export(XML 전체 — 백업·마이그레이션용), Custom Export(선택 페이지) 3종. PDF 옵션(표지·여백·글꼴 등)
- [ ] F-014 [P2] (공간 관리) 스페이스 오버뷰(Space tools): 스페이스 설정·삭제·아카이브·콘텐츠 도구·내보내기를 모은 관리 영역 제공

### B. 페이지·블로그

- [ ] F-015 [P1] (CRUD) 페이지 생성·수정: 빈 페이지 생성, Edit로 수정, 생성 위치(Space)와 부모(Parent) 지정, 저장/닫기
- [ ] F-016 [P2] (CRUD) 페이지 템플릿: 생성 시 템플릿 선택, 스페이스 템플릿 신규 작성(Content Tools > Templates > Create New Template), 템플릿 목록·재사용
- [ ] F-017 [P1] (CRUD) 페이지 액션 메뉴: 즐겨찾기, Watching 토글, 공유(Share), … 메뉴(이동·복사·삭제·내보내기·Word 가져오기 등) 집계
- [ ] F-018 [P1] (에디터) 에디터 골격: 제목 + WYSIWYG 본문, 에디터 내에서 라벨·권한(제한) 설정, 저장 전 Preview, Notify watchers용 변경 커멘트 입력, Save / Close(저장 없이 종료)
- [ ] F-019 [P1] (에디터) 텍스트 서식: 굵게·기울임·밑줄 등 텍스트 스타일, 들여쓰기, 텍스트 정렬(좌·중·우)
- [ ] F-020 [P1] (에디터) 삽입(Insert) 메뉴: 이미지, 링크, 첨부파일, 이모티콘, 심볼, 수평선, 매크로 삽입
- [ ] F-021 [P2] (에디터) 페이지 레이아웃(섹션): 다단 섹션 추가/삭제, 섹션 위·아래 이동, 컬럼 조합 선택
- [ ] F-022 [P1] (에디터) 테이블 편집: 반응형/고정 폭 선택, 행 삽입·삭제, 열 삽입·삭제, 행·열 잘라내기/붙여넣기, 셀 병합·분리, 행·열을 헤딩으로 지정, 셀 배경색 변경, 테이블 삭제
- [ ] F-023 [P1] (에디터) 링크: 페이지·앵커·첨부파일·외부 웹사이트·연동 이슈 대상 링크. 텍스트/이미지 링크, Ctrl+K 단축키, 삽입 창에 검색·최근 본 페이지·파일·웹링크 탭, 링크 편집/제거(Unlink)
- [ ] F-024 [P2] (에디터) 앵커: 페이지 내 특정 위치 앵커 정의 및 앵커 링크(긴 문서 내부 탐색)
- [ ] F-025 [P1] (구조) 페이지 이동: 스페이스 간·트리 위치 간 페이지 이동(Move), 대상 부모 선택 UI, 이동 시 하위 페이지 및 incoming 링크 처리
- [ ] F-026 [P2] (구조) 페이지 순서 배열: 기본 제목(알파벳)순 정렬, 드래그&드롭 수동 순서 지정(Reorder pages), 순서 값 영속화
- [ ] F-027 [P1] (구조) 페이지 복사: 페이지 복사 및 복사본 생성, 위치·제목 지정
- [ ] F-028 [P1] (구조) 휴지통·복원: 삭제 페이지 보관(Trash), Restore, 개별 Purge / Purge All(영구 삭제), 보관 기간 정책
- [ ] F-029 [P1] (구조) 라벨(태그): 페이지 라벨 추가·제거, 첨부파일 라벨 추가·제거, 라벨 기반 분류·식별·북마크·검색, 라벨 자동완성
- [ ] F-030 [P1] (구조) 초안(Draft): 변경됐지만 배포되지 않은 버전을 초안으로 보관, 사용자별 Drafts 목록에서 열람·삭제
- [ ] F-031 [P1] (권한) 페이지 제한(Restrictions): 페이지 단위 보기/편집 제한 3단계: No restrictions / Editing restricted(전체 보기·편집 불가) / Viewing and editing restricted(지정 사용자만). 잠금 아이콘으로 제한 상태 표시
- [ ] F-032 [P2] (에디터) 자동완성 트리거: [ 페이지 링크, ! 이미지·비디오·오디오 첨부, { 매크로, @ 사용자 맨션, // 날짜 삽입
- [ ] F-033 [P2] (이관) Word 문서 가져오기: .docx 업로드 후 페이지 생성. 설정: Root page title, Where to import(위치), Title conflicts(제목 충돌 해결), Split by heading(제목 레벨별 페이지 분할)
- [ ] F-034 [P2] (정보) 페이지 정보 패널: Page details(제목·작성자·생성일·최종 수정일·링크), Page hierarchy(부모·자식), Incoming links, Outgoing links, Labels, Page Permissions, Recent Changes
- [ ] F-035 [P1] (이력) 버전 히스토리: 버전 목록(버전번호·작성자·날짜·커멘트), 임의 두 버전 차이(diff) 비교, 이전 버전 복원
- [ ] F-036 [P1] (협업) 태스크 목록(Task List): 페이지 내 할 일 삽입, @로 담당자 할당, //로 마감일(Due Date) 입력, 완료 체크
- [ ] F-037 [P1] (협업) 태스크 조회: 내 작업 화면: Assigned to me / Created by me, 완료·미완료 목록 필터
- [ ] F-038 [P2] (블로그) 블로그 포스트: 스페이스별 블로그 포스트 작성·목록, 날짜/작성자 기반 탐색, 블로그 구독(p.80에 구독 설정 존재)
- [ ] F-039 [P1] (개인화) 즐겨찾기: 페이지·스페이스 즐겨찾기 등록/해제, 프로필 Favorites 목록
- [ ] F-040 [P2] (개인화) 최근 본 페이지: Recently Viewed 목록 제공

### C. 파일

- [ ] F-041 [P1] (업로드) 파일 업로드: 에디터에서 파일·이미지 업로드, 로컬 파일의 드래그&드롭 첨부
- [ ] F-042 [P2] (업로드) 첨부 표시 옵션: 삽입 후 미리보기 옵션: 사이즈(크기), 링크 방식, 윤곽선(테두리)
- [ ] F-043 [P1] (버전) 파일 자동 버전 관리: 동일 파일명 재업로드 시 버전 자동 증가, Attachments 목록에서 전체 파일·버전 확인
- [ ] F-044 [P2] (미리보기) 파일 뷰어: 클릭 시 미리보기: 버전 보기, 다운로드, 새 버전 업로드, 파일 코멘트 작성, 확대/축소, 슬라이드쇼, 전체화면
- [ ] F-045 [P1] (검색) 첨부 본문 색인: 업로드 파일 본문을 색인해 검색 가능(Word / Excel / PowerPoint / PDF / Text / HTML)
- [ ] F-046 [P1] (권한) 파일 접근 권한: 첨부파일에 대한 사용 권한 적용(페이지·스페이스 권한 상속, 다운로드/미리보기 분리)
- [ ] F-047 [P2] (리뷰) 파일 기반 토론: 미리보기 지원 파일에 위치 지정 코멘트(핀을 드래그해 좌표 지정) 작성, 파일 리뷰 스레드
- [ ] F-048 [P3] (편집) Office 파일 편집: Attachments에서 Edit in Office — 첨부된 Office 문서를 편집해 버전에 즉시 반영

### D. 매크로

- [ ] F-049 [P1] (프레임워크) 매크로 엔진: 매크로 등록·검색·삽입(+ > Other macros), 파라미터 설정 다이얼로그, 본문 내 매크로 직렬화/렌더링, 사용자 정의 매크로 확장 구조
- [ ] F-050 [P1] (문서 보조) Table of Contents: 스타일 기반 목차 자동 생성. 파라미터: Output Type(list/flat), Display Section Numbering, List Style(disc/circle/square), Heading Indent, Separator, Minimum/Maximum Heading Level
- [ ] F-051 [P1] (문서 보조) Info / Tip / Note / Warning: 강조 박스 4종(일반·초록·노랑·빨강)으로 콘텐츠 강조
- [ ] F-052 [P2] (문서 보조) Expand: 긴 콘텐츠 또는 즉시 확인할 필요 없는 콘텐츠의 접기/펼치기
- [ ] F-053 [P2] (문서 보조) Code Block: 코드 블록 삽입. 파라미터: Syntax highlighting 언어, Title, Collapsible, Show line number, Theme
- [ ] F-054 [P2] (목록·집계) Attachments Macro: 첨부 목록 표시. Filename patterns, Attachment labels, Include old attachment versions, Show previews, Sort by / Sort order, Allow upload
- [ ] F-055 [P2] (목록·집계) Change History Macro: 페이지 업데이트 기록(버전 번호·작성자·날짜·댓글) 표시
- [ ] F-056 [P2] (목록·집계) Children Display Macro: 하위 페이지 목록 출력. Show Descendants, Parent Page, Number of Children, Depth of Descendants, Heading Style, Excerpt Display, Sort Children By
- [ ] F-057 [P2] (목록·집계) Page Tree Macro: 지정 루트에서 시작하는 동적 계층 페이지 트리
- [ ] F-058 [P3] (목록·집계) Page Index Macro: 현재 스페이스 전체 페이지 제목 링크를 알파벳 순으로 나열
- [ ] F-059 [P3] (목록·집계) Labels List Macro: 현재 스페이스의 모든 레이블 목록 표시
- [ ] F-060 [P3] (목록·집계) Contributors Macro: 작성자/기여자 목록. Contribution Type(authors·comments), Sort By, Maximum Number of Contributors, Display Format(List/Inline), Show Anonymous Contributions, Show Count, Show (원본 사진에서 문장 잘림, 확인 필요)
- [ ] F-061 [P3] (목록·집계) User List Macro: 사용자 목록 표시
- [ ] F-062 [P2] (목록·집계) Task Report Macro: 스페이스·페이지·사용자·라벨 단위로 태스크를 필터해 작업 목록/리포트 표시
- [ ] F-063 [P2] (시각화) Chart Macro: 표 데이터 기반 차트 8종: Pie, Bar, 3D Bar, Time Series, XY Line, XY Area, Area, Gantt. 파라미터: Type, Display Orientation, Show in 3D, Stacked Values, Show shapes, Opacity
- [ ] F-064 [P3] (시각화) Roadmap Planner Macro: 프로젝트·소프트웨어 릴리스 계획을 위한 시각적 타임라인
- [ ] F-065 [P3] (시각화) Navigation Map Macro: 페이지에 태그된 라벨의 탐색 가능한 맵 제공
- [ ] F-066 [P2] (임베드) Office Macro: 본문에 Excel / PowerPoint / Word 문서 삽입·표시
- [ ] F-067 [P2] (임베드) PDF Macro: 본문에 PDF 문서 콘텐츠 표시
- [ ] F-068 [P2] (임베드) Multimedia Macro: 비디오·애니메이션 등 멀티미디어 파일 삽입·재생
- [ ] F-069 [P3] (임베드) Panel Macro: 커스터마이즈 가능한 패널을 가진 텍스트 블록 출력
- [ ] F-070 [P3] (검색·활동) Livesearch Macro: 페이지에 라이브 검색 창 삽입
- [ ] F-071 [P3] (검색·활동) Network Macro: 게시물의 네트워크 활동 목록 표시
- [ ] F-072 [P3] (외부 연동) JIRA Issue Macro: 이슈 트래커 연동 시 페이지에서 이슈 생성·표시
- [ ] F-073 [P3] (외부 연동) JIRA Chart Macro: 연동 이슈 데이터를 차트 형태로 페이지에 표시

### E. 프로필·설정

- [ ] F-074 [P1] (프로필) 프로필 영역: 프로필 화면 6개 탭: Profile / Network / Favorites / Watches / Drafts / Settings
- [ ] F-075 [P1] (프로필) 프로필 조회·수정: 수정 가능 항목 9종: Full Name, Email, Phone, IM, Website, About Me, Position, Department, Location
- [ ] F-076 [P1] (프로필) 프로필 이미지: Picture 메뉴에서 이미지 업로드로 변경, 기본 아바타 처리
- [ ] F-077 [P1] (계정) 패스워드 변경: 로컬 계정 대상 현재/신규 비밀번호 입력 후 변경. 외부 디렉터리(LDAP/AD) 인증 사용 시 변경 불가 처리
- [ ] F-078 [P1] (환경설정) 사용자 환경설정: Site Homepage(대시보드 또는 특정 스페이스), Language, Time Zone, Keyboard Shortcuts 활성 여부, Text select 시 옵션 패널 표시 여부
- [ ] F-079 [P1] (알림) 이메일 알림 설정: Autowatch(내가 작성한 페이지·블로그 자동 워치), Subscribe to daily updates(데일리 리포트), Subscribe to all blog posts, Subscribe to network, Subscribe to new follower notifications, (원본 사진에서 문장 잘림, 확인 필요)
- [ ] F-080 [P3] (환경설정) 에디터 설정: Disable Autocomplete, Disable Autoformatting
- [ ] F-081 [P1] (국제화) 다국어·시간대: 언어 선택에 따른 메시지 리소스 전환, 사용자 시간대 기준 표시 및 알림 발송

### F. 협업

- [ ] F-082 [P2] (활동) 활동 스트림(Network): 팔로우한 사용자의 최근 활동 피드(페이지 작성, 블로그 포스트, 댓글, 작업 추가)
- [ ] F-083 [P2] (활동) 팔로우 / 팔로워: 사용자 Follow/Unfollow, Following·Follower 목록, 내 네트워크 현황 화면
- [ ] F-084 [P1] (반응) Like: 페이지·블로그·코멘트 좋아요 등록/취소, 카운트 표시
- [ ] F-085 [P2] (반응) 인기(Popular) 콘텐츠: Like·활동 기반 인기 페이지 집계 및 대시보드 노출
- [ ] F-086 [P1] (알림) 맨션(Mention): @ 사용자명 자동완성, 에디터 + 메뉴의 User mention 삽입, 맨션된 사용자에게 워크박스·이메일 알림 발송
- [ ] F-087 [P2] (공유) 페이지 공유: Share로 특정 사용자에게 페이지 공유(링크/메일)
- [ ] F-088 [P2] (코멘트) 인라인 코멘트: 본문 텍스트를 드래그해 블록 지정 후 코멘트 작성, Resolve 시 기본 보기에서 숨김, 문서 리뷰 용도
- [ ] F-089 [P1] (코멘트) 페이지 코멘트: 페이지 하단 코멘트 작성, 코멘트 Rich Text(Bold, Underline, Italics, Bulleted, Numbered List, Link, @mentions)
- [ ] F-090 [P1] (알림) Watch: 페이지·블로그·스페이스 워치 등록. 수정/삭제/첨부파일/코멘트 4종 이벤트 알림. Watch page / Watch all content in this space
- [ ] F-091 [P2] (알림) Watcher 관리: 관리 권한 보유 시 Manage Watchers로 페이지·스페이스 워처 추가/삭제
- [ ] F-092 [P1] (알림) 워크박스(알림센터): 페이지 워치·공유·맨션·작업에서 수집한 모든 알림 통합함. 미읽음 카운트, 알림에서 댓글 답장·해당 페이지/게시물 바로 열기
- [ ] F-093 [P1] (대시보드) 대시보드: 로그인 홈: 최근 활동, Popular 페이지, 내 태스크, 최근 변경 등 위젯 조합. 사용자별 홈 선택(p.79) 지원

### G. 검색

- [ ] F-094 [P1] (검색) Quick Search: 전 화면 상단 검색 필드, '/' 키 포커스 이동, 페이지·블로그·사람·파일·공간 대상 즉석 결과
- [ ] F-095 [P1] (검색) Full Search: 모든 스페이스·메일·프로파일·첨부파일 대상 전체 검색 및 결과 페이지
- [ ] F-096 [P1] (검색) 첨부 파일 내용 검색: Word / Excel / Text / PDF / PowerPoint / HTML 첨부에서 결과 검색(C5 색인과 연계)
- [ ] F-097 [P2] (검색) 검색 필터: Contributor(특정 사람 수정분), In Space(스페이스/스페이스 목록), Last modified(기간), Of type(문서 타입)
- [ ] F-098 [P2] (검색) 검색 질의 언어(CQL 상당): Label, Contributor, Creator, Mentioning, In space, With title, Of type 필드 질의. 일부 매크로에서도 재사용
- [ ] F-099 [P1] (검색) 검색 연산자: "구문" 일치, OR, AND, NOT, ( ) 그룹화, ? 단일 와일드카드, * 다중 와일드카드, 와일드카드 조합, 근접 검색(~N), TO 범위, Fuzzy(~), 복수 조건 병합
- [ ] F-100 [P1] (검색) 권한 반영 검색: 검색 결과가 사용자별 보기 권한(스페이스 권한 + 페이지 제한 + 아카이브 상태)을 반드시 반영
- [ ] F-101 [P1] (검색) 아카이브·삭제 콘텐츠 검색 정책: 아카이브 스페이스는 '아카이브 포함' 선택 시에만 검색, 빠른 탐색 미노출, 휴지통·영구삭제 대상 미노출
- [ ] F-102 [P1] (검색) 색인 운영: 생성·수정·삭제·권한 변경 시 근실시간 색인, 전체 재색인 배치, 아카이브 전환 반영
- [ ] F-103 [P2] (사용자) People Directory: 사용자 디렉터리 검색·목록, 사용자별 Profile(Activity / Personal / Company) 및 Network(Following / Follower) 조회

### H. 관리·운영

- [ ] F-104 [P1] (계정) 사용자 관리: 계정 생성·수정·비활성·정지, 사용자 검색·정렬, 대량 등록/임포트
- [ ] F-105 [P1] (계정) 그룹·부서 관리: 그룹/부서 단위 권한 부여, 사용자-그룹 소속 관리(페이지 제한·스페이스 권한의 부여 단위로 필요)
- [ ] F-106 [P1] (권한) 전역 권한 체계: 사이트 관리자 / 스페이스 관리자 / 일반 사용자 / 익명 4계층 역할 정의, 권한 코드 체계, 권한 진단 도구
- [ ] F-107 [P1] (계정) 외부 인증 연동: LDAP / AD 인증 연동, SSO(SAML·OIDC) 옵션, 계정 자동 프로비저닝·동기화
- [ ] F-108 [P2] (계정) 라이선스/사용자 수 정책: 라이선스 사용자 수 제한, 초과 시 접근 차단 정책, 비라이선스(익명) 접근 범위
- [ ] F-109 [P1] (시스템) 사이트 기본 설정: 사이트 이름·로고·기본 URL, 회원가입/초대 정책, 기본 언어·시간대, 기본 테마
- [ ] F-110 [P2] (콘텐츠) 전역 콘텐츠 관리: 전체 페이지/라벨/첨부파일 통합 관리, 미사용·중복·스팸 콘텐츠 정리, 대량 이동/삭제
- [ ] F-111 [P1] (운영) 감사·접속 로그: 로그인/로그아웃, 권한 변경, 문서 열람·다운로드·삭제 이력 보존 및 조회
- [ ] F-112 [P1] (운영) 백업·복원: DB + 첨부 스토리지 백업/복원, 복구 절차·리허설. 콘텐츠 이관 포맷(Full Export XML) 활용
- [ ] F-113 [P3] (운영) 플러그인/확장 관리: 확장(테마·매크로) 설치·활성·비활성·제거, 확장 간 충돌/권한 격리
- [ ] F-114 [P2] (운영) 공지·유지보수 모드: 전역 배너/공지, 점검 모드 진입, 서비스 안내 페이지
- [ ] F-115 [P1] (운영) SMTP 메일 설정: 발신 서버·계정 설정, 발송 큐·재시도, 수신 도메인 제한
- [ ] F-116 [P3] (커스터마이즈) 커스텀 CSS/스크립트: 사이트·스페이스 단위 커스텀 스타일/스크립트 주입 및 안전 격리
- [ ] F-117 [P2] (연계) REST API: 페이지·스페이스·검색·사용자 CRUD API 및 토큰 인증

## 2. 비기능 요구사항

### 성능

- [ ] N-01 [P1] 페이지 응답: 일반 페이지 열람 2초 이내, 검색 결과 3초 이내, 에디터 저장 3초 이내(동시 사용자 기준은 용량 산정 후 확정)
- [ ] N-02 [P1] 에디터: 대용량 페이지(수백 개 매크로·표·첨부)에서도 편집 지연 체감 최소화, 자동 저장
- [ ] N-03 [P1] 첨부 처리: 대용량 업로드/다운로드 스트리밍·분할 업로드, 미리보기는 비동기 생성

### 확장성

- [ ] N-04 [P1] 계층 분리: 웹/앱/검색/DB/스토리지/워커 분리, 앱 서버 무상태(stateless)화 후 수평 확장
- [ ] N-05 [P2] 캐시: 페이지 렌더 캐시, 권한 캐시, 색인 캐시. 권한 변경 시 즉시 무효화

### 가용성

- [ ] N-06 [P2] 이중화: 앱 서버 N대 + 로드밸런서, DB 장애조치, 검색 클러스터
- [ ] N-07 [P1] 백업/복구: RPO·RTO 수치 확정, DB + 첨부 스토리지 동시 복구 지점 일치, 정기 복구 리허설

### 보안

- [ ] N-08 [P1] 인증: 세션/토큰 관리, 비활성 계정 즉시 차단, 동시 세션·비활성 타임아웃, 비밀번호 정책(로컬 계정)
- [ ] N-09 [P1] 인가: 3계층 권한 판정: 스페이스 권한 → 페이지 제한 → 첨부 권한. API·검색·미리보기·내보내기·알림 링크에서도 동일 판정 적용
- [ ] N-10 [P1] XSS/콘텐츠 주입: 위키 본문은 HTML/매크로/스크립트를 포함하므로 렌더링 시 살균(sanitizing) 필수. 커스텀 CSS/스크립트 허용 범위 정책
- [ ] N-11 [P1] 업로드 검증: 확장자/MIME/콘텐츠 검증, 실행 파일 차단, 용량 제한, 파일명 정규화, 스토리지 직접 접근 불가(서버 프록시 다운로드)
- [ ] N-12 [P1] 전송/저장: 전 구간 TLS, 첨부·백업 암호화, 개인정보(이메일·연락처·부서) 최소 노출
- [ ] N-13 [P1] 취약점 관리: 의존성 SBOM·상시 스캔, 정기 모의해킹, 보안 패치 SLA

### 데이터

- [ ] N-14 [P1] 무결성: 링크 참조 무결성(페이지 삭제·이동 시 incoming 링크 처리 정책), 라벨 중복/대소문자 정책, 페이지 Key/경로 유일성
- [ ] N-15 [P2] 이력 보존: 페이지 버전·파일 버전·코멘트·감사로그 보존 기간 정책
- [ ] N-16 [P1] 이관 포맷: Full Export XML 스키마 정의(자체 백업 + 기존 Confluence 유입 + 타 시스템 유출)

### 품질

- [ ] N-17 [P1] 테스트: 권한 시나리오 회귀 테스트 자동화(역할 × 스페이스 × 페이지 제한 조합), 에디터 E2E, 검색 정확도 평가셋
- [ ] N-18 [P2] 접근성/호환: 최신 Chrome·Edge·Firefox 지원, 반응형(태블릿), 키보드 내비게이션

### 사용성

- [ ] N-19 [P2] 단축키: '/' 검색 이동, Ctrl+K 링크 등 문서에 명시된 단축키 지원 및 on/off 설정
- [ ] N-20 [P2] 온보딩: 첫 로그인 가이드, 템플릿 갤러리, 기존 문서 Word 임포트 안내

### 운영

- [ ] N-21 [P1] 모니터링: 헬스체크, 애플리케이션/검색/큐 지표 수집, 에러 추적, 알림 채널
- [ ] N-22 [P1] 로그: 접속·권한변경·문서열람 감사로그, 앱/접근 로그 중앙 수집, 보존 기간 준수

### 연계

- [ ] N-23 [P2] 외부 시스템: LDAP/AD 인증, SMTP 발송, Office 미리보기/편집 서버, 이슈 트래커(Jira)
- [ ] N-24 [P2] API: REST API + 토큰 인증, 웹훅(페이지 변경 이벤트)

## 3. 인프라·배포 (리눅스 서버)

### 서버

- [ ] I-01 [P1] 운영체제
  - 권장(1안): RHEL / Oracle Linux 8~9 (사내 표준)
  - 대안: Rocky Linux, Ubuntu Server 22.04/24.04 LTS
  - 결정 필요: 사내 표준 OS·승인 버전 확인
- [ ] I-02 [P1] 서버 사양(안)
  - 권장(1안): 앱 4vCPU/16GB × 2, DB 8vCPU/32GB, 검색 4vCPU/16GB × 2, 스토리지 별도
  - 대안: 단일 서버 올인원(파일럿)
  - 결정 필요: 사용자 수·동시 접속·첨부 용량 입력 후 산정
- [ ] I-03 [P1] 아키텍처
  - 권장(1안): 리버스 프록시(nginx) → 앱 서버 N → PostgreSQL / OpenSearch / 스토리지 / Redis / 워커
  - 대안: 컨테이너 기반(K8s)
  - 결정 필요: 단일 서버 vs 분리, 파일럿→본 전환 경로

### 런타임

- [ ] I-04 [P1] 애플리케이션 런타임
  - 권장(1안): Java 21 + Spring Boot
  - 대안: Node.js(NestJS), Python(Django/FastAPI)
  - 결정 필요: 팀 보유 역량·유지보수 인력 기준 확정
- [ ] I-05 [P1] 프론트엔드
  - 권장(1안): React/TypeScript + 커스텀 에디터 계층
  - 대안: Vue, Svelte
  - 결정 필요: 에디터 벤더링 vs 자체 개발이 최대 분기점

### 에디터

- [ ] I-06 [P1] WYSIWYG 엔진
  - 권장(1안): TipTap(ProseMirror) 기반 커스텀 — 매크로·태스크·맨션·앵커·인라인 코멘트 요구에 맞춤
  - 대안: CKEditor 5(상업), TinyMCE
  - 결정 필요: 매크로/인라인 코멘트/자동완성 트리거(p.40) 지원 여부 PoC 필수

### DB

- [ ] I-07 [P1] 관계형 DB
  - 권장(1안): PostgreSQL 16
  - 대안: MySQL 8, MariaDB
  - 결정 필요: 페이지 트리 표현(ltree / closure table / recursive CTE), 전문검색 활용 범위
- [ ] I-08 [P1] 마이그레이션
  - 권장(1안): Flyway / Alembic 버전 관리, 무중단 마이그레이션 규칙
  - 결정 필요: 롤백 정책

### 검색

- [ ] I-09 [P1] 검색 엔진
  - 권장(1안): OpenSearch(nori 한국어 형태소 분석기)
  - 대안: Elasticsearch, PostgreSQL pg_trgm + FTS
  - 결정 필요: p.102 연산자 10종(와일드카드·근접~N·TO·Fuzzy)과 p.101 필드 질의를 DB FTS로 충당 가능한지 검증 후 결정
- [ ] I-10 [P1] 색인 파이프라인
  - 권장(1안): 비동기 워커(근실시간) + 전체 재색인 배치 + 권한 태깅
  - 결정 필요: 권한 변경 시 재색인 비용

### 스토리지

- [ ] I-11 [P1] 첨부 스토리지
  - 권장(1안): S3 호환(MinIO) 또는 NFS 마운트
  - 대안: 로컬 디스크(파일럿)
  - 결정 필요: 백업 방식·이중화·용량 정책이 결정 좌우
- [ ] I-12 [P2] 이미지 처리
  - 권장(1안): 업로드 시 썸네일·리사이즈 워커, 원본 보존
  - 결정 필요: 미리보기 사이즈 옵션(p.51) 구현 방식

### 문서처리

- [ ] I-13 [P2] Office 미리보기/변환
  - 권장(1안): LibreOffice headless(변환) + OnlyOffice Document Server(표시·편집)
  - 대안: Collabora Online
  - 결정 필요: Edit in Office(p.56) 지원 범위와 라이선스 비용
- [ ] I-14 [P1] 본문 텍스트 추출
  - 권장(1안): Tika / 문서별 파서(Word·Excel·PPT·PDF·HTML·Text)
  - 결정 필요: 검색 색인(C5·G3)과 동일 모듈 재사용

### 비동기

- [ ] I-15 [P1] 큐·스케줄러
  - 권장(1안): Redis + 워커(Celery / BullMQ / Spring Batch)
  - 대안: RabbitMQ
  - 결정 필요: 색인·우편·내보내기·썸네일·백업 작업 정의
- [ ] I-16 [P2] PDF 생성
  - 권장(1안): HTML → PDF(WeasyPrint / Chromium headless) 스페이스 내보내기
  - 대안: LibreOffice 변환
  - 결정 필요: PDF Export 옵션(p.17) 범위

### 알림

- [ ] I-17 [P1] 메일
  - 권장(1안): 사내 SMTP relay, 발송 큐·재시도·실패 알림, 발신 도메인 SPF/DKIM
  - 결정 필요: 발신 계정·도메인 승인 절차

### 인증

- [ ] I-18 [P1] 디렉터리 연동
  - 권장(1안): LDAP / AD (조회·인증·그룹 동기화)
  - 대안: SAML 2.0, OIDC
  - 결정 필요: 계정 생성 주체, 비밀번호 변경 금지 정책 적용(p.78)

### 배포

- [ ] I-19 [P1] 컨테이너
  - 권장(1안): Docker 이미지 + docker-compose(단일/파일럿)
  - 대안: Kubernetes(본)
  - 결정 필요: 사내 컨테이너 플랫폼 존재 여부
- [ ] I-20 [P1] CI/CD
  - 권장(1안): GitLab CI / Jenkins — 빌드·테스트·이미지 배포, 무중단 롤링, 롤백
  - 결정 필요: 승인·배포 창 정책
- [ ] I-21 [P1] 환경 구성
  - 권장(1안): dev / stage / prod 3환경, 설정 외부화(환경변수·시크릿 관리)
  - 결정 필요: 시크릿 저장소 결정

### 운영

- [ ] I-22 [P1] 백업
  - 권장(1안): DB daily dump + WAL 아카이브, 스토리지 동기화/스냅샷, 오프사이트 보관
  - 결정 필요: 보존 기간·복구 목표(RPO/RTO)
- [ ] I-23 [P1] 모니터링
  - 권장(1안): Prometheus + Grafana, 로그 Loki/ELK, 에러 Sentry, 알람
  - 결정 필요: 사내 관제 연동 여부
- [ ] I-24 [P1] 보안 설정
  - 권장(1안): 방화벽 최소 포트, TLS(사내 CA), fail2ban, 계정 잠금, 취약점 스캔
  - 결정 필요: 보안성능영향평가·개인정보 영향평가 대상 여부 확인
- [ ] I-25 [P2] 용량 계획
  - 권장(1안): 사용자 수 × 평균 페이지 수 × 평균 버전 수 + 첨부 용량(연 증가분) 기반 디스크 계획
  - 결정 필요: 입력값 확보
- [ ] I-26 [P1] 마이그레이션
  - 권장(1안): 기존 Confluence Full Export(XML) + 첨부 파싱 → 자체 스키마 적재, 검증 리포트
  - 대안: 수동/반자동 전환
  - 결정 필요: 대상 스페이스 범위·권한 재작성 규칙·이행 기간
