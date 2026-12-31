# windows시연가이드 — 인터넷이 되는 Windows에서 써 보기 (시연·체험)

- 자리: `docs/guide/shortcut/` — 바로가기다. 운영 설치가 아니라 써 보고 보여 주는 길이다 (2026-09-30 옮김 — 옛 이름 운영가이드_윈도우체험.md)

- 읽는 사람: **인터넷이 되는 Windows(내 PC, Windows Server, 클라우드 VM)에서 화면을 직접 써 보려는 사람.** 개발을 몰라도 순서대로 따라 할 수 있게 썼다
- 목적: 폐쇄망에 들이기 전에 위키를 손으로 만져 본다. **운영 설치 방법이 아니다** — 운영은 폐쇄망 Linux의 컨테이너다 ([`docs/guide/설치및실행가이드.md`](../설치및실행가이드.md))
- 확인 수준: **9절에 있다.** 코드와 실행 파일을 읽어 판정한 것과, Windows에서 실제로 돌려 본 것을 나눠 적었다
- 작성일: 2026-09-27 / 작성 LLM: Claude Opus 5.5 / 브랜치 `exp/windows`
- 개정: 2026-09-27 — `main`(Phase 13 병합)을 들였다. 7.3절(컨테이너 길의 필수 키와 순서는 linux서버배포가이드를 따른다 — Phase 13부터 앱 계정이 더해졌다)·8절(DB 계정)을 그에 맞췄다
- 개정: 2026-09-28 — **라. 받아서 푸는 묶음**(10절, 백로그 F-009 — 탐색 브랜치 `exp/windows-local`). Docker도 Node 설치도 없이 zip 하나를 받아 푼다
- 개정: 2026-09-29 — 받아서 푸는 묶음이 `main`에 들어왔다(사용자 결정 "지금 병합"). 코드가 바뀐 `main` 커밋마다 러너가 새 묶음을 만들고, 다른 브랜치의 묶음은 수동 실행으로 만든다(10.1절)
- 개정: 2026-09-29 — 병합 전 검토를 반영했다. 3.4절은 `main`을 받는다(`exp/windows`는 Phase 14 때 `main`에 들어가 멈췄다). 10절 — 앱이 다른 PC에서도 닿는 상태로 뜬다는 사실과 방화벽, 두 번 누르기·폴더 옮기기·자리 충돌, 들어 있는 구성 요소의 고지, 사용자가 직접 해 본 것(10.4절)
- 개정: 2026-09-29 — 독립 재검토를 반영했다. 10.1절 풀 자리(사용자 폴더 아래를 권한다 — 폴더 쓰기 권한), 10.2절 첫 관리자 경고·확인하지 못하면 건드리지 않는 멈추기·끊긴 처음 실행은 옆으로 옮긴다·새 묶음으로 옮기기·`data` 권한은 시작할 때마다, 10.3절 쓰지 않는 파일을 뺀 사본, 10.4·10.5절(러너 `36523476557`)
- 개정: 2026-09-29 — 라이선스 질문의 답(사용자 결정 "2·3·4번 추천대로")과 2차 재검토의 남은 것을 반영했다. 10.3절 쓰지 않는 구성 요소 26개를 늘 뺀다·PostgreSQL License·Zlib·ICU는
  허용적 라이선스로 본다·LGPL 둘은 답을 기다린다, 10.2절 첫 관리자는 "root가 아니다"만 경고·멈추기는 모두 확인했을 때만 데이터베이스를 멈춘다·`data` 권한은 고친 뒤 다시 본다,
  10.4절 옛 실행 넷을 지웠다·러너 `36526519272`, 10.5절
- 개정: 2026-09-29 — LGPL 질문의 답(사용자 결정 "1번은 (가′) 추천대로 진행해줘"): GNU libiconv·libintl을 묶음에 두고, 소스는 **같은 실행의 별도 결과물**
  `workfluence-windows-trial-lgpl-sources`로 올린다(10.1·10.3절). `CLAUDE.md` 7절 의존성 행에 적었다
- 개정: 2026-09-29 — 3차 재검토를 반영했다. 10.3절 uuid-ossp 확장(정적으로 든 OSSP uuid)도 뺀다 — 30개, 남은 확장 모듈에 정적으로 든 제3자 코드의 표시를 본다,
  LGPL 소스는 묶음보다 먼저 올리고 미러로도 받는다, 빌드 도구가 다른 두 DLL(남은 불확실함), 10.2절 PowerShell이 막혀도 앱 자리가 답하면 데이터베이스를 둔다, 10.4절

- 개정: 2026-09-30 — **0절 — 새 버전을 받아 써 보고 확인하기**(처음 보는 사람을 위한 한 줄씩의 순서 — 사용자 요청 "새 windows 버전 확인하는 방법 쉽고 자세히"). 10절의 자세한 설명은 그대로다

> **설치 명령은 PowerShell로 적었다.** 이 문서는 Windows에서만 쓰는 절차라 그대로 적는다 — linux서버배포가이드가 bash를 그대로 적는 것과 같은 예외다 (`CLAUDE.md` 4.1절). 앱을 다루는 명령은 전부 `pnpm <스크립트>`다.

## 0. 새 버전을 받아 써 보고 확인하기 — 처음 보는 사람을 위한 순서

**이 절만 따라 하면 된다.** 설치할 것이 없다 — GitHub에서 zip 하나(약 80MB)를 받아 풀고 `시작.cmd`를 누른다. Node·데이터베이스·런타임이 zip 안에 들어 있다.
새 버전은 `main`에 코드가 들어갈 때마다 GitHub가 저절로 만들고, **빈 Windows에서 띄워 보는 시험을 통과한 것만** 남긴다(10절). 드문 경우와 자세한 까닭은 10절이다.

> 체험용이다 — 운영 설치가 아니다. 암호화 연결 없이 `http`로 뜨고, 이 PC 안에서 혼자 써 보는 것이다. **실제 업무 문서를 넣지 않는다**(8절).

### 0.1 새 버전이 어디 있는지 찾는다

1. 브라우저로 **GitHub에 로그인**한다 — 저장소는 공개지만 묶음(결과물)을 받으려면 로그인해야 한다.
2. 이 주소를 연다: <https://github.com/hipiboy7/workfluence/actions/workflows/windows-local.yml>
   (저장소 첫 화면 → 위쪽 **Actions** 탭 → 왼쪽 목록의 **Windows 묶음 (F-009)**과 같다.)
3. 목록에서 **맨 위의 초록 체크(✓) 줄**을 누른다. 빨간 X 줄은 시험을 통과하지 못한 것이라 쓰지 않고, 회색 줄은 더 새 커밋이 와서 멈춘 것이라 건너뛴다.
   노란 동그라미는 아직 만드는 중이다 — 5분쯤 뒤에 다시 본다.
4. **새 버전인지 확인한다.** 묶음 안에는 판 번호가 적혀 있지 않다 — **그 묶음을 만든 커밋 번호가 판이다.**
   - 연 실행 화면의 위쪽 요약에 브랜치 **`main`**과 **커밋 번호**(7자리, 예: `b4caca0`)가 보인다.
   - 새 탭으로 저장소 첫 화면(<https://github.com/hipiboy7/workfluence>)을 열면 파일 목록 바로 위에 **가장 최근 커밋 번호**가 보인다.
   - 둘이 같으면 가장 새 판이다.
   - 저장소 쪽이 앞서 있어도, 목록에서 그 초록 줄 위에 노란 줄이 없으면 그 사이의 커밋은 문서만 바꾼 것이다 — 묶음은 코드가 바뀐 커밋에만 만든다. 그때도 받은 묶음이
     가장 새 판이다. 위에 노란 줄이 있으면 새 판을 만드는 중이다 — 끝나 초록이 되면 그것을 받는다.
5. 실행 화면을 맨 아래로 내려 **Artifacts**에서 **`workfluence-windows-trial`**을 누른다 — zip이 받아진다. **만든 날부터 30일** 동안 받을 수 있다.
   - 같은 곳의 `workfluence-windows-trial-lgpl-sources`와 `windows-bundle-logs`는 받지 않아도 된다.
   - Artifacts가 비어 있으면 30일이 지난 것이다 — 10.1절의 **Run workflow**로 새로 만든다. 그 단추는 저장소에 쓰기 권한이 있는 사람만 누를 수 있다 — 없으면 개발
     담당에게 부탁한다.

### 0.2 받은 zip을 푼다

1. 받은 zip을 **오른쪽 클릭 → 속성** → 아래쪽의 **차단 해제**에 체크 → **확인**. (하지 않으면 실행할 때 "Windows의 PC 보호" 창이 뜬다 — 그때는 **추가 정보 → 실행**.)
2. zip을 **오른쪽 클릭 → 압축 풀기** → 대상 폴더를 **짧은 영문 경로**로 적는다. 폴더 이름에 커밋 번호를 붙여 두면 나중에 판을 헷갈리지 않는다.
   - 권하는 자리: `C:\Users\<영문 사용자 이름>\wf-b4caca0`
   - 사용자 이름에 한글이 있으면: `C:\wf-b4caca0` (경로에 한글이 있으면 데이터베이스가 뜨지 않는다)
   - **다운로드 폴더 안에 그대로 풀지 않는다** — 경로가 길면 탐색기가 파일을 빼먹고 푼다.
3. 푼 폴더를 연다. **`시작.cmd` · `멈추기.cmd` · `읽어보기.txt`** 파일과 **`node` · `pgsql` · `app`** 폴더가 보이면 제대로 풀린 것이다.

### 0.3 예전 판을 쓰고 있었다면 — 먼저 멈춘다

- 예전 폴더의 **`멈추기.cmd`**를 누른다. 둘 다 같은 자리(3000번)를 써서, 켜 둔 채면 새 판이 뜨지 않는다.
- **쓰던 문서와 계정을 이어서 보려면** 멈춘 뒤 예전 폴더의 **`data` 폴더를 새 폴더에 통째로 복사**한다. 표는 새 판을 처음 띄울 때 저절로 고쳐진다.
- 처음부터 새로 보려면 복사하지 않는다.

### 0.4 띄운다

1. 새 폴더의 **`시작.cmd`**를 두 번 누른다. 까만 창이 열린다. **처음에는 1~2분** 걸린다 — 데이터베이스와 첫 관리자를 만든다.
2. 창에 **`위키가 떴다`**가 나오면 브라우저가 `http://127.0.0.1:3000`을 연다. 저절로 열리지 않으면 브라우저 주소창에 그대로 적는다.
3. Windows 방화벽이 **"Node.js"의 액세스를 허용할지** 물으면 **취소**를 누른다. 이 PC 안의 브라우저는 그래도 된다(허용하면 같은 망의 다른 PC가 암호화 없이 닿는다).
4. 로그인한다.
   - **새로 시작했으면**: 아이디 **`root`**, 비밀번호는 **까만 창에 보이는 첫 비밀번호**다. 곧바로 비밀번호 바꾸기 화면이 나온다 — 새 비밀번호를 정한다.
     첫 비밀번호를 놓쳤으면 `data\settings.env`를 메모장으로 열어 `WF_ROOT_PASSWORD=` 줄을 본다(첫 로그인 전까지만 쓸모 있다).
   - **`data`를 복사해 왔으면**: 예전에 쓰던 아이디·비밀번호로 들어간다.
5. **까만 창은 닫지 않는다** — 그 창이 위키를 띄우고 있다. 끌 때는 0.6절대로 한다(창을 그냥 닫으면 데이터베이스가 남을 수 있다 — 그때는 `멈추기.cmd`).

### 0.5 새 판에서 달라진 것을 확인한다

이 판(`main`)에서 화면으로 보이는 새 것은 Phase 19의 것이다 — Phase 20은 폐쇄망 서버에 설치하는 안내라 화면이 바뀌지 않았다.

| 어디서 | 무엇이 보이면 새 판인가 |
|---|---|
| 스페이스 → 아무 페이지 → **편집** | 본문 칸 바로 위의 **서식 단추 줄** — 문단 형식(본문·제목 1~3), 굵게·기울임·밑줄·취소선·코드, 글머리 목록·번호 목록, 인용·코드 블록·구분선, 링크, 표 넣기, 되돌리기·다시 |
| 편집 중 **표 넣기**를 누르고 표 안을 누른다 | 단추 줄 끝에 **위에 행 · 아래에 행 · 왼쪽에 열 · 오른쪽에 열 · 행 지우기 · 열 지우기 · 표 지우기**가 붙는다 |
| 편집 중 **링크** 단추(또는 Ctrl+K) | 화면 안에 작은 창이 떠서 주소를 받는다 |
| 페이지 아래 **댓글** 칸 | 칸 위의 짧은 단추 줄 — 굵게·기울임·코드·글머리 목록·번호 목록·링크 |
| 로그아웃 → 로그인 화면의 **아이디·비밀번호 찾기** | 비밀번호 찾기 칸이 **이름 + email**을 받고, **관리자에게 초기화 요청** 단추와 **이메일이 기억이 안나시나요?**가 있다 |
| **이메일이 기억이 안나시나요?** | **아이디 + 이름**을 보내면 시스템 관리자(root)의 오른쪽 위 **알림**에 온다. 알림의 **사용자 관리에서 보기**를 누르면 사용자 관리 목록의 이름 아래에 email이 작게 보인다 |
| 위쪽 **관리** → 왼쪽 **운영 설정** | **email로 비밀번호 재설정** 켬·끔 칸 |

- **"내 email로 재설정 링크 받기" 단추는 이 체험 판에서는 보이지 않는다.** 사내 메일이 연결되지 않아서이고, 정상이다(폐쇄망에서 메일을 연결하면 나타난다).
- **이메일 확인 요청을 직접 해 보려면** 일반 계정이 하나 있어야 한다.
  1. 로그인 화면의 **가입 요청**으로 계정을 하나 만든다(아이디·이름·email은 지어낸 것으로).
  2. `root`로 들어가 **관리 → 사용자 관리**에서 그 계정을 **승인**한다.
  3. 로그아웃하고 **아이디·비밀번호 찾기 → 이메일이 기억이 안나시나요?**에 그 계정의 아이디·이름을 넣어 보낸다.
  4. 다시 `root`로 들어가 오른쪽 위 **알림**을 본다.
- **두 사람이 같이 고치기**도 볼 수 있다 — 브라우저의 시크릿 창에서 그 계정으로 로그인하고, 두 창에서 같은 페이지의 **편집**을 연다. 한쪽에서 친 글자가 다른 쪽에 곧바로 보인다(5.2절).

### 0.6 멈추기 · 다시 쓰기 · 지우기

- **멈추기**: 까만 창을 누르고 **Ctrl+C**. 창을 그냥 닫았으면 **`멈추기.cmd`**를 누른다.
- **다시 쓰기**: `시작.cmd`를 다시 누른다. 문서와 계정은 `data` 폴더에 남아 있다.
- **처음부터 다시**: 멈춘 뒤 `data` 폴더를 지우고 `시작.cmd`.
- **다 지우기**: 멈춘 뒤 폴더째 지운다. 다른 곳에는 아무것도 깔리지 않았다.

### 0.7 잘 안 될 때

| 이렇게 보인다 | 이렇게 한다 |
|---|---|
| "Windows의 PC 보호" 파란 창 | **추가 정보 → 실행**. 다음부터는 0.2절 1번(차단 해제)을 하고 푼다 |
| 까만 창이 "3000번(또는 5439번)을 다른 프로그램이 쓰고 있다" | 예전 판 폴더의 `멈추기.cmd`를 누르고 다시. 그래도 나오면 `data\settings.env`의 `WF_PORT=`를 `3001`처럼 바꿔 저장하고 다시 누른 뒤, 브라우저에 `http://127.0.0.1:3001` |
| 데이터베이스가 뜨지 않는다 · 파일이 없다고 한다 | 풀린 자리의 경로에 한글이 있거나 너무 길다 — 0.2절 2번대로 짧은 영문 경로에 다시 푼다 |
| 브라우저가 열리지 않는다 | 주소창에 `http://127.0.0.1:3000`을 직접 적는다 |
| 첫 비밀번호가 맞지 않는다 | `data`를 복사해 왔다면 예전 비밀번호다. 새로 시작했으면 `data\settings.env`의 `WF_ROOT_PASSWORD=` 줄 |
| 그 밖의 것 | 까만 창의 문장을 그대로 복사해 개발 담당에게 보낸다. 드문 경우는 10.2절 |

## 1. 어느 길로 띄우나

| 길 | 필요한 것 | 되는가 | 이 문서 |
|---|---|---|---|
| **라. 받아서 푸는 묶음 (가장 쉽다)** | GitHub에 로그인해 zip 하나를 받는다. **설치할 것이 없다** — Node·데이터베이스·VC++ 런타임이 들어 있다. **가상화 기능이 필요 없다** | **된다** — Windows Server 2025 러너에서 저장소가 없는 빈 폴더에 풀어 띄웠고, 사용자도 자기 Windows에서 받아 써 봤다(10.4절) | **처음이면 0절**, 자세히는 10절 |
| **가. Node로 직접 띄운다 (추천)** | Node.js 24 · pnpm · Visual C++ 재배포 패키지. **가상화 기능이 필요 없다** | **된다** — Windows Server 2025에서 이 문서대로 돌려 봤다(9.2절) | 2~6절 |
| 나. Docker로 운영과 같은 컨테이너를 띄운다 | Linux 컨테이너를 돌리는 Docker. Windows 10·11은 Docker Desktop, Windows Server는 WSL2 안의 Docker. **둘 다 가상화가 필요하고, 클라우드 VM이면 중첩 가상화가 필요하다** | 확인하지 못했다 | 7절 |
| 다. WSL2 안의 Linux에서 Node로 띄운다 | WSL2 (나와 같은 가상화 조건) | Linux와 같다. 확인하지 못했다 | 7.4절 |

**써 보기만 하려면 라(처음이면 0절, 자세히는 10절), 저장소를 받아 고쳐 가며 보려면 가를 권한다.** 가·라를 나·다보다 권하는 이유는 셋이다.

1. 가상화가 필요 없어 **어느 클라우드 VM에서든** 된다. 나·다는 VM 크기와 설정에 따라 아예 안 된다 (7.1절).
2. Docker Desktop은 **직원 250명 이상 또는 연 매출 1천만 달러 이상인 회사가 쓰면 유료 구독이 필요하다** ([Docker 문서](https://docs.docker.com/subscription/desktop-license/)). 그리고 Windows Server에서는 지원하지 않는다 (7.1절).
3. 화면과 기능은 컨테이너와 **같은 코드**다. 다른 것은 암호화 연결(TLS)·nginx가 없다는 점 등이다 — 8절.

## 2. 준비물 (가. Node로 직접)

| 준비물 | 왜 필요한가 | 확인하는 법 |
|---|---|---|
| Windows 10·11 또는 Windows Server 2016 이상, **64비트(x64)** | Node.js 24가 지원하는 범위이고([Node.js](https://github.com/nodejs/node/blob/v24.x/BUILDING.md)), 체험용 데이터베이스 실행 파일이 x64용뿐이다. 돌려 보는 곳은 Windows Server 2025다 (9절) | `설정 → 시스템 → 정보`의 "시스템 종류" |
| Node.js **24** (x64) | 앱을 돌린다. 운영 이미지는 24.21.0이다 | `node --version` → `v24.`으로 시작 |
| pnpm **12.31.0** | 설치·실행 명령. 판은 저장소가 정한다(`package.json`의 `packageManager`) | 저장소 폴더에서 `pnpm --version` |
| Microsoft Visual C++ 재배포 가능 패키지 (x64) | **체험용 데이터베이스(PostgreSQL 17) 실행 파일이 이것을 쓰는데 설치 묶음에 들어 있지 않다** (9절) | 3.3절 |
| Git for Windows (또는 ZIP 받기) | 저장소를 받는다 | `git --version` |
| 디스크 여유 3GB 이상 | 설치 파일과 데이터. `pnpm check:env`가 3GB 미만이면 실패로 알린다 | 탐색기에서 드라이브 속성 |
| 브라우저 (Edge·Chrome) | 화면을 본다 | — |

## 3. 설치

### 3.1 Node.js 24

[nodejs.org](https://nodejs.org/)에서 **Windows Installer (.msi), x64**를 받아 설치한다. 운영과 같은 판을 쓰려면 [v24.21.0](https://nodejs.org/dist/v24.21.0/)의 `node-v24.21.0-x64.msi`다. 24의 다른 판도 `pnpm check:env`를 통과한다 (앞자리만 본다).

설치 중 "Tools for Native Modules"(빌드 도구 자동 설치)는 **체크하지 않아도 된다.** 비밀번호 암호화 모듈 등은 Windows용으로 미리 만들어진 파일이 설치 묶음에 들어 있다 (9절).

설치가 끝나면 **새** PowerShell 창을 열어 확인한다.

```powershell
node --version
```

### 3.2 pnpm

**관리자 권한** PowerShell 창에서 한 번 친다. Node가 `C:\Program Files`에 깔려 있어 그 폴더에 pnpm 연결 파일을 만들기 때문이다.

```powershell
corepack enable
```

판 확인은 저장소를 받은 뒤(3.4절) **그 폴더 안에서** 한다. corepack이 저장소가 정한 판(12.31.0)을 인터넷에서 받아 쓴다. 저장소 밖에서 치면 다른 판이 나올 수 있다.

**Windows 10·11의 PowerShell**에서 `pnpm`이 "이 시스템에서 스크립트를 실행할 수 없으므로 ... pnpm.ps1"로 막히면 먼저 한 번 친다(6절 첫 줄 — Windows Server에서는 나지 않는다).

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 3.3 Visual C++ 재배포 가능 패키지

이미 깔려 있는지 본다. 둘 다 `True`면 건너뛴다.

```powershell
Test-Path "$env:SystemRoot\System32\vcruntime140.dll"
Test-Path "$env:SystemRoot\System32\msvcp140.dll"
```

`False`가 나오면 Microsoft가 주는 설치 파일을 받아 설치한다 — [https://aka.ms/vc14/vc_redist.x64.exe](https://aka.ms/vc14/vc_redist.x64.exe) ([Microsoft 문서](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)).

> **새로 만든 VM에 처음부터 있는지는 이미지마다 다르다 — 확인 필요.** GitHub의 Windows Server 2025 러너에는 둘 다 있었다(9.2절). 없으면 데이터베이스 실행 파일이 **아무 설명 없이** 끝난다. `pnpm dev:db`가 그 종료 코드를 보고 이 절을 가리킨다 (6절).

### 3.4 저장소 받기

**공백·한글이 없는 짧은 경로**에 받는다. 설치되는 파일의 경로가 길어 Windows의 경로 길이 제한(260자)에 닿지 않게 하려는 것이고, 공백·한글이 든 경로는 확인하지 않았다.

```powershell
git clone https://github.com/hipiboy7/workfluence.git C:\workfluence
cd C:\workfluence
pnpm --version
```

`12.31.0`이 나와야 한다. 받는 것은 기본 브랜치 `main`이다 — 이 문서와 Windows용 고침(9절)이 들어 있다.

Git 없이 GitHub의 **Code → Download ZIP**으로 받아 `C:\workfluence`에 풀어도 된다.

## 4. 띄우기

**창을 두 개 쓴다.** 창 1은 데이터베이스, 창 2는 앱이다. 둘 다 `C:\workfluence`에서 연다.

### 4.1 설치 (창 2)

```text
pnpm install
```

처음에는 인터넷에서 부품을 받느라 몇 분 걸린다.

### 4.2 설정 파일 (창 2)

```text
pnpm setup:env
notepad .env
```

메모장에서 **세 줄만** 고치고 저장한다. 나머지는 그대로 둔다.

| 줄 | 바꿀 값 | 왜 |
|---|---|---|
| `WF_SERVE_WEB=false` | `WF_SERVE_WEB=true` | 화면과 API를 프로그램 하나가 함께 준다. 운영 이미지와 같은 방식이다 |
| `WF_ROOT_PASSWORD=change-me-on-first-login` | 처음 로그인할 비밀번호 | 최초 관리자(`root`)의 첫 비밀번호다. 첫 로그인에서 바꾸게 된다 |
| `WF_SESSION_SECRET=change-me-to-a-long-random-string-32chars` | 32자 이상의 아무 글자 | 로그인 쿠키에 서명하는 값이다. 짧으면 앱이 뜨지 않는다 |

32자 넘는 무작위 글자는 PowerShell에서 이렇게 만든다 (64자).

```powershell
[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
```

> **`WF_ENV=development`는 그대로 둔다.** `production`으로 바꾸면 로그인 쿠키에 "암호화 연결에서만 보낸다(Secure)"는 표시가 붙어, `http://`로는 로그인이 되지 않는다 (6절·8절).
>
> **`.env`는 메모장으로 고친다.** Windows PowerShell 5.1에서 `echo ... > .env`처럼 만들면 파일이 UTF-16으로 저장되어 앱이 한 줄도 못 읽는다 ([Microsoft 문서](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_character_encoding?view=powershell-5.1)).

### 4.3 데이터베이스 (창 1)

```text
pnpm dev:db
```

처음에는 데이터 폴더를 만드느라 조금 걸린다. 마지막 줄이 `[dev-db] READY. Ctrl+C로 종료.`이면 된 것이다. **이 창은 닫지 않고 둔다.** 데이터는 `C:\workfluence\.local\pgdata`에 남는다.

관리자 권한 창이어도 뜨게 고쳤다 (6절 셋째 줄, 9절). 데이터베이스는 이 컴퓨터 안에서만 접속을 받는다 — 밖에서는 닿지 않는다.

### 4.4 표 만들기 · 최초 관리자 · 확인 (창 2)

```text
pnpm db:migrate
pnpm db:seed
pnpm check:env
```

`pnpm check:env`의 마지막 줄이 `READY`여야 한다. `WARN 데이터가 시스템 드라이브가 아닌 곳에 있음`은 **괜찮다** (6절).

### 4.5 앱 띄우기 (창 2)

```text
pnpm build
pnpm start
```

`"event":"app.started"`가 든 줄이 나오면 떴다. `pnpm build`는 처음과 코드를 새로 받았을 때만 하면 된다.

처음 띄울 때 Windows 방화벽이 "Node.js"를 허용할지 물을 수 있다. **이 컴퓨터에서만 쓰면 허용하지 않아도 된다** — 같은 컴퓨터 안의 접속은 방화벽이 막지 않는다. 다른 PC에서 들어오게 하려면 5.3절.

## 5. 브라우저로 로그인하고 써 보기

### 5.1 첫 로그인

같은 컴퓨터의 브라우저에서 `http://127.0.0.1:3000`을 연다.

1. 아이디 `root`, 비밀번호는 4.2절에서 `WF_ROOT_PASSWORD`에 적은 값
2. **비밀번호 변경** 화면이 먼저 나온다. 새 비밀번호는 8자 이상, 영문 대문자·소문자·숫자·특수문자 중 2종 이상
3. 바꾸면 첫 화면이 열린다. 내 공간에서 페이지를 만들고, 고치고, 이력을 보고, 파일을 붙이고, 검색해 본다

### 5.2 두 사람이 같이 써 보기

1. 다른 브라우저(또는 InPrivate 창)에서 로그인 화면의 **가입 요청**으로 두 번째 계정을 만든다
2. `root`로 **사용자 관리**에 가서 그 계정을 **승인**한다
3. `root`가 **팀 스페이스 만들기**로 공간을 하나 만들고, 그 공간의 **Crew**에 두 번째 아이디를 추가한다. 개인 공간은 본인만 들어간다
4. 그 공간에 페이지를 만들고 두 창에서 같은 페이지를 동시에 고친다 — 서로의 글이 바로 보인다

### 5.3 다른 PC에서 들어오게 하려면

**권하지 않는다.** 이 길에는 암호화 연결(https)이 없어 **비밀번호와 문서가 암호화되지 않은 채** 네트워크를 지난다. VM이면 원격 데스크톱으로 들어가 VM 안의 브라우저로 쓰는 것이 가장 안전하다.

그래도 필요하면 셋을 모두 한다.

1. Windows 방화벽에 3000번을 연다 (관리자 권한 PowerShell)

   ```powershell
   New-NetFirewallRule -DisplayName "workfluence 체험" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
   ```

2. 클라우드 콘솔의 보안 규칙(Azure는 네트워크 보안 그룹, AWS는 보안 그룹)에서 3000번을 **내 PC의 주소에만** 연다
3. 내 PC의 브라우저에서 `http://<VM 주소>:3000`을 연다

끝나면 방화벽 규칙을 지운다.

```powershell
Remove-NetFirewallRule -DisplayName "workfluence 체험"
```

### 5.4 멈추기 · 다시 띄우기 · 지우기

| 하려는 것 | 하는 법 |
|---|---|
| 멈춘다 | 창 2에서 `Ctrl+C`, 그다음 창 1에서 `Ctrl+C`. "일괄 작업을 끝내시겠습니까 (Y/N)?"가 나오면 `Y` |
| 다시 띄운다 | 창 1에서 `pnpm dev:db`, 창 2에서 `pnpm start` (설치·표 만들기는 다시 하지 않는다) |
| 새 코드를 받는다 | 멈춘 뒤 `git pull` → `pnpm install` → `pnpm db:migrate` → `pnpm build` → 다시 띄운다 |
| 전부 지운다 | 멈춘 뒤 `C:\workfluence` 폴더를 지운다. 데이터(`.local` 폴더)도 그 안에 있다 |

## 6. 잘 안 될 때

| 증상 | 원인 | 조치 |
|---|---|---|
| PowerShell에서 `pnpm`을 치면 "이 시스템에서 스크립트를 실행할 수 없으므로 ... pnpm.ps1" | Windows 10·11의 기본 실행 정책(Restricted)이 pnpm의 PowerShell용 연결 파일을 막는다. Windows Server의 기본값(RemoteSigned)에서는 나지 않는다 ([Microsoft 문서](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)) | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`를 한 번 치거나, `pnpm` 대신 `pnpm.cmd`로 친다. 명령 프롬프트(cmd)에서는 나지 않는다 |
| `pnpm`을 처음 칠 때 `Error when performing the request to https://registry.npmjs.org/pnpm/...` · `ConnectTimeoutError`(`UND_ERR_CONNECT_TIMEOUT`) | 회사망처럼 **프록시 뒤**다. 브라우저는 Windows의 프록시 설정을 쓰지만, corepack이 쓰는 Node의 내장 fetch는 그 설정도 프록시 환경변수도 기본으로 보지 않는다(`CLAUDE.md` 8.1절 — 개발 서버와 같은 까닭) | 프록시 주소를 확인하고(`netsh winhttp show proxy`, 없으면 설정 → 네트워크 및 인터넷 → 프록시) 같은 창에서 `$env:HTTPS_PROXY = 'http://<프록시주소>:<포트>'` · `$env:HTTP_PROXY = $env:HTTPS_PROXY` · `$env:NODE_USE_ENV_PROXY = '1'`을 친 뒤 다시 한다(그 창에서만 먹는다). 프록시를 다루지 않으려면 **라. 받아서 푸는 묶음**(10절 — 브라우저로 받는다) |
| `pnpm`을 모른다고 하거나 `pnpm --version`이 12.31.0이 아니다 | `corepack enable`을 안 했거나 관리자 권한이 아닌 창에서 했다. 또는 저장소 밖에서 쳤다 | 관리자 권한 창에서 `corepack enable` (3.2절). 판은 `C:\workfluence` 안에서 본다 |
| `pnpm dev:db`가 `Execution of PostgreSQL by a user with administrative permissions is not permitted`를 내고 `[dev-db] 실패: undefined`로 끝난다 | Windows용 고침이 들어가기 전의 옛 코드다(2026-09-28 Phase 14 병합 전의 `main`, 또는 그 무렵 받은 폴더). 예전 방식은 데이터베이스 서버를 직접 띄우는데, PostgreSQL은 **관리자 권한 창에서 직접 뜨기를 거부한다.** 클라우드 VM의 내장 Administrator 계정은 모든 창이 관리자 권한이다 ([Microsoft 문서](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/user-account-control/settings-and-configuration)) | `main`을 새로 받는다(`git pull`, 3.4절). 지금 코드는 Windows에서 `pg_ctl`로 띄운다 — `pg_ctl`은 관리자 권한을 뺀 채로 서버를 띄운다 |
| `pnpm dev:db`가 아무 설명 없이 `code: 3221225781` 또는 `종료 코드 3221225781`로 실패하거나, "Visual C++ 재배포 가능 패키지" 안내가 나온다 | 데이터베이스 실행 파일이 쓰는 `VCRUNTIME140.dll`·`MSVCP140.dll`이 없다 (3221225781 = Windows의 "DLL을 찾을 수 없음") | 3.3절대로 설치하고 다시 띄운다 |
| `이미 PostgreSQL이 떠 있다 (PID 1234)` | 앞서 띄운 데이터베이스가 아직 돌고 있다 | 그것을 띄운 창 1이 열려 있으면 그대로 쓴다. 없으면 작업 관리자에서 `postgres.exe`를 끝내거나 `Stop-Process -Id 1234`로 끝낸 뒤 다시 띄운다 |
| `pnpm check:env`가 `FAIL PostgreSQL 연결` | 창 1의 데이터베이스가 떠 있지 않다 | 4.3절부터 |
| `pnpm check:env`가 `WARN 데이터가 시스템 드라이브가 아닌 곳에 있음` | 저장소를 C:에 받았다. 예전 Windows 개발 서버에서 C:를 피하던 규칙이 알려 줄 뿐이다 | **그대로 쓴다.** 체험에는 지장이 없다. Azure VM의 D:는 VM을 멈추면 지워질 수 있는 임시 디스크라([Microsoft 문서](https://learn.microsoft.com/en-us/azure/virtual-machines/managed-disks-overview)) 오히려 옮기면 안 된다 |
| `pnpm start`가 `WF_SERVE_WEB=true인데 SPA 산출물이 없다` | 화면 파일을 아직 만들지 않았다 | `pnpm build`를 먼저 한다 |
| `pnpm start`가 `환경변수 검증 실패`와 `WF_SESSION_SECRET: 32자 이상` | 세션 값이 짧다 | 4.2절의 무작위 글자로 바꾼다 |
| `환경변수 검증 실패`가 `.env`에 분명히 있는 `WF_DATABASE_URL`·`WF_SESSION_SECRET`·`WF_ROOT_PASSWORD`를 없다고 한다 | `.env`가 UTF-16으로 저장됐다 (4.2절 끝) | 메모장에서 **다른 이름으로 저장 → 인코딩 UTF-8**로 다시 저장한다 |
| 로그인을 눌러도 로그인 화면으로 돌아오고 오류도 없다 | `WF_ENV=production`으로 바꿨다. 운영 모드는 로그인 쿠키를 암호화 연결에서만 보내므로 `http://`에서는 쿠키가 오지 않는다 | `WF_ENV=development`로 되돌리고 `pnpm start`를 다시 한다. 운영과 같은 https가 필요하면 7절 |
| 다른 PC에서 `http://<VM 주소>:3000`이 안 열린다 | Windows 방화벽이나 클라우드 보안 규칙이 막는다 | 5.3절의 세 가지를 모두 했는지 본다 |
| 개발 실행(`pnpm dev`)의 화면이 `http://127.0.0.1:5173`에서 안 열린다 | 개발 화면 서버(Vite)는 `localhost`로 듣는다. Windows에서는 `localhost`가 IPv6(`::1`)로 먼저 풀려 127.0.0.1로는 닿지 않을 수 있다 | `http://localhost:5173`으로 연다. 체험에는 개발 실행이 필요 없다 — 4.5절의 한 프로세스 실행을 쓴다 |

더 깊은 장애(느림, 편집 연결 끊김 등)는 운영과 같은 앱이므로 [`docs/guide/장애대응가이드.md`](../장애대응가이드.md)를 본다. 단 그 문서의 명령은 컨테이너(`docker compose`) 기준이다.

## 7. Docker로 띄우는 길 — 확인하지 못했다

**이 절의 절차는 실제로 돌려 보지 않았다.** GitHub의 Windows 러너는 Linux 컨테이너를 돌리지 못한다 — Docker를 쓰는 작업은 Linux 러너에서만 된다 ([GitHub 문서](https://docs.github.com/en/actions/tutorials/use-containerized-services/use-docker-service-containers)). 아래는 공식 문서와 이 저장소의 compose 설정에서 읽은 것이다.

### 7.1 되는 조건

| 환경 | 조건 | 출처 |
|---|---|---|
| Windows 10·11 + Docker Desktop | Windows 10 22H2(19045) 이상 또는 11 23H2(22631) 이상의 Enterprise·Pro·Education, WSL 2.1.5 이상, 가상화 켠 x64 CPU, RAM 8GB | [Docker 문서](https://docs.docker.com/desktop/setup/install/windows-install/) |
| Windows Server + Docker Desktop | **지원하지 않는다** — "Docker Desktop is not supported on server versions of Windows" | [Docker 문서](https://docs.docker.com/desktop/setup/install/windows-install/) |
| 클라우드 VM 안의 Docker Desktop | 중첩 가상화가 켜져 있어야 하고, Docker가 지원하는 것은 VMware ESXi·Azure 위에서 Docker Business 고객일 때다 | [Docker 문서](https://docs.docker.com/desktop/setup/vm-vdi/) |
| Windows Server 2022·2025 + WSL2 | 관리자 PowerShell에서 `wsl.exe --install` 후 다시 시작. VM 안이면 **중첩 가상화가 켜져 있어야 한다** | [Microsoft 문서 — 서버 설치](https://learn.microsoft.com/en-us/windows/wsl/install-on-server) · [Microsoft 문서 — FAQ](https://learn.microsoft.com/en-us/windows/wsl/faq) |
| Azure VM | 크기(시리즈)마다 중첩 가상화 지원이 다르다. 예: Dsv5 시리즈는 "Nested Virtualization: Supported" | [Microsoft 문서](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/dsv5-series) |
| AWS EC2 | 중첩 가상화는 정해진 인스턴스 종류(M7i·C7i·R7i·M8i 등)에서 켜야 되고, `.metal`은 기본으로 된다. 그 밖에서는 WSL 1만 된다 | [AWS 문서 — 중첩 가상화](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-nested-virtualization.html) · [AWS 문서 — WSL](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/install-wsl-on-ec2-windows-instance.html) |
| Google Cloud VM | 중첩 가상화의 호스트로 Linux KVM만 지원하고 Hyper-V는 지원하지 않는다. WSL2는 Hyper-V의 일부(Virtual Machine Platform)를 쓰므로 **되지 않을 것으로 본다 — 확인 필요** | [Google Cloud 문서](https://docs.cloud.google.com/compute/docs/instances/nested-virtualization/overview) · [Microsoft 문서 — FAQ](https://learn.microsoft.com/en-us/windows/wsl/faq) |

중첩 가상화가 없으면 WSL 1만 되는데, Docker Desktop은 WSL 2를 요구한다. 그때는 가(2~6절)로 간다.

### 7.2 Docker Desktop 설치 (Windows 10·11)

[Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/)를 받아 설치하고, 설정에서 WSL 2 기반 엔진을 쓴다. 회사 규모에 따라 유료 구독이 필요하다 (1절).

Windows Server라면 Docker Desktop 대신 WSL2의 Ubuntu 안에 Docker Engine을 설치하고, 그 안에서 7.3절을 한다 — Linux 서버에서 하는 것과 같다. Docker Engine 설치는 Docker 문서의 Ubuntu 절차를 따른다. **WSL 안에서 Docker Engine이 서비스로 도는지는 확인 필요**다.

### 7.3 compose로 띄울 때 가와 다른 점

절차는 [`docs/guide/shortcut/linux서버배포가이드.md`](linux서버배포가이드.md) 4~8절과 같다 — `deploy/.env`의 필수 키(4절)와, 표 만들기·첫 root 계정을 **앱보다 먼저** `tools`로 하는 순서(6절)까지 그대로 따른다. Phase 13부터 앱은 표를 만들 권한이 없는 앱 계정으로 붙어, 이 순서를 건너뛰면 앱이 데이터베이스에 붙지 못하고 root로 로그인할 수도 없다. 다른 것만 적는다.

| 다른 점 | 왜 | 할 일 |
|---|---|---|
| **https로만 로그인된다** | compose가 앱을 운영 모드(`WF_ENV: production`)로 띄워 로그인 쿠키를 암호화 연결에서만 보낸다. 앱 포트(3000)를 http로 열어 두면 화면은 뜨는데 로그인만 안 된다 | nginx까지 띄우고 `https://localhost:8443`으로 들어간다. nginx는 인증서가 있어야 뜬다 — 아래 |
| 인증서를 직접 만든다 | 인증서는 저장소에 넣지 않는다 (`CLAUDE.md` 12.3절). nginx는 `deploy` 아래 `certs` 폴더의 `cert.pem`·`key.pem`을 읽는다 (`deploy/nginx.conf`) | 아래 명령. 스스로 서명한 인증서라 브라우저가 경고를 낸다 — 체험이니 넘어간다 |

인증서는 openssl이 있는 셸(WSL의 Ubuntu 등)에서, 저장소 폴더를 기준으로 만든다. **인증서에 SAN(주체 대체 이름)이 있어야 한다** — 없으면 요즘 브라우저는 경고가 아니라 오류로 막는다 ([`docs/guide/설치및실행가이드.md`](../설치및실행가이드.md) 3절).

```bash
mkdir -p deploy/certs
openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
  -keyout deploy/certs/key.pem -out deploy/certs/cert.pem \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
```

> **줄바꿈은 걱정하지 않아도 된다.** 컨테이너의 시작 스크립트(`deploy/entrypoint.sh`)는 Windows 줄바꿈(CRLF)이면 Linux에서 돌지 않는데, 저장소의 `.gitattributes`가 Windows에서 받아도 LF로 두게 한다. 편집기로 그 파일을 열어 CRLF로 저장하지만 않으면 된다.

### 7.4 다. WSL2 안의 Linux에서 Node로

WSL2의 Ubuntu는 Linux다. 저장소의 [`README.md`](../../../README.md) "개발 환경 준비"·"실행"을 그 안에서 그대로 하고, `pnpm db:seed`로 최초 관리자를 만든다. 확인하지 못했지만 달라질 것은 셋이다.

- **저장소는 Linux 쪽 홈(`/home/<이름>/`)에 받는다.** `/mnt/c` 아래(Windows 드라이브)에 두면 느리다 ([Microsoft 문서](https://learn.microsoft.com/en-us/windows/wsl/filesystems))
- **root가 아닌 WSL 기본 사용자로 한다.** Linux의 PostgreSQL은 root로 뜨기를 거부한다 (`CLAUDE.md` 8.1절)
- Windows의 브라우저에서 `http://localhost:3000`으로 들어간다. WSL은 Windows의 localhost로 포트를 이어 준다 ([Microsoft 문서 — FAQ](https://learn.microsoft.com/en-us/windows/wsl/faq))

## 8. 폐쇄망 운영과 다른 점

| 항목 | 체험 (가) | 운영 (폐쇄망) | 알아 둘 것 |
|---|---|---|---|
| 띄우는 방식 | Node 프로그램 하나 + 체험용 데이터베이스(`pnpm dev:db`) | 컨테이너 셋 (앱·nginx·PostgreSQL) | 화면과 기능은 같은 코드다 |
| 연결 | `http://` — 암호화 없음 | `https://` — nginx가 TLS를 맡는다 | 다른 PC에서 http로 쓰면 비밀번호·문서가 암호화되지 않고 지난다 (5.3절) |
| 실행 모드 | `WF_ENV=development` | `production` | 로그인 쿠키에 Secure가 없고(그래서 http로 로그인된다), 브라우저에 https만 쓰라고 알리는 표시(HSTS)가 없다 |
| 업로드 크기 | 앱이 본다 (기본 20MB) | nginx도 같은 값으로 본다 | 같은 값이라 체감은 같다 |
| 요청 번호 | 앱이 만든다 | nginx가 만들어 넘긴다 | 로그를 잇는 방식만 다르다 |
| 데이터베이스 | 임베디드 PostgreSQL 17, 정렬 규칙 `C` | PostgreSQL 17 컨테이너 (정렬 규칙은 이미지 기본값) | 영문 대소문자·기호가 섞인 목록은 **정렬 순서가 조금 다를 수 있다** |
| 데이터베이스 계정 | 하나 — 앱이 표를 만드는 계정 그대로 붙는다(`.env`의 `WF_DB_APP_ROLE`이 비어 있다) | 둘 — 표 만들기·월간 작업은 소유 계정(`tools`), 앱은 표를 만들 권한이 없는 앱 계정 (Phase 13) | 감사로그를 고치지 못하게 막는 트리거는 둘 다 있다. 운영은 거기에 권한까지 한 겹 더 막는다 |
| 자동 기동 | 없다. 창을 닫으면 멈춘다 | 없다 — 재부팅 뒤 사람이 `docker compose up -d`로 올린다(2026-10-12 결정) | — |
| 백업·반입 도구 | `pnpm backup:create` 등은 쓰지 못한다 — 컨테이너를 전제로 한다 | 쓴다 | 체험 데이터는 버리는 것으로 본다 |
| 사내 로그인·메일·사내 LLM | 꺼져 있다 | 사내 설정으로 켠다 | 외부 LLM 서비스를 등록하면 질문과 붙인 문서가 그 회사로 나간다 |
| **데이터** | **합성 데이터만** | 실제 업무 데이터 | 체험 PC·VM은 인터넷에 붙어 있다. 실제 업무 문서·직원 정보·운영 로그를 넣지 않는다 (`CLAUDE.md` 6절·12.3절) |

## 9. 무엇을 확인했고 무엇을 못 했나 (2026-09-27)

### 9.1 코드·실행 파일을 읽어 판정한 것

| 항목 | 본 곳 | 판정 |
|---|---|---|
| 명령이 bash·`cp`·`rm -rf`에 기대는가 | 네 `package.json`의 스크립트 전부 | 기대지 않는다. 전부 `pnpm`·`tsx`·`tsc`·`vite`·`vitest`·`node`다 |
| Windows용 부품이 설치 목록(`pnpm-lock.yaml`)에 있는가 | lockfile | 있다 — 임베디드 PostgreSQL(`@embedded-postgres/windows-x64`), esbuild·rolldown·lightningcss·unrs-resolver의 win32-x64판 |
| 비밀번호 암호화 모듈(argon2) | 패키지 안의 미리 만든 파일 | win32-x64판이 들어 있고 추가 DLL을 쓰지 않는다 — 빌드 도구가 필요 없다 |
| 데이터베이스 실행 파일이 쓰는 DLL | `postgres.exe`·`initdb.exe`·`pg_ctl.exe`와 ICU DLL의 가져오기 목록 | `VCRUNTIME140.dll`·`MSVCP140.dll`을 쓰는데 설치 묶음에 없다 → 준비물에 넣었다 (3.3절) |
| 화면 빌드 도구(rolldown·lightningcss·esbuild)의 DLL | 같은 방법 | Windows에 기본으로 있는 것만 쓴다. 코드 검사 도구(unrs-resolver)는 VC++ 런타임을 쓰지만 체험 길(설치·실행)에서는 부르지 않는다 |
| 관리자 권한 창의 데이터베이스 기동 | PostgreSQL 17 소스(`check_root`, `pg_ctl`의 제한된 토큰) | 예전 방식은 거부된다 → `scripts/dev-db.ts`가 Windows에서 `pg_ctl`로 띄우게 고쳤다 |
| http에서 로그인 쿠키 | `apps/api/src/main.ts`의 세션 설정 | `secure`는 `WF_ENV=production`일 때만 붙는다 → development면 http로 로그인된다 |
| 경로·줄바꿈 | 설정 경로 처리, `.gitattributes` | 경로는 Node의 경로 함수로 조립한다. 줄바꿈은 LF로 고정된다. 시험 하나(`apps/api/src/attachments/domain/blob-path.spec.ts`)가 `/`를 문자열로 대조해 Windows에서만 깨질 것이라 고쳤다 |
| 시스템 드라이브 검사 | `scripts/check-env.ts` | C:에 받으면 `pnpm check:env`가 NOT READY로 끝나게 돼 있었다 → 경고로 낮췄다 (6절) |

### 9.2 Windows에서 실제로 돌려 본 것 (2026-09-27)

GitHub의 Windows Server 러너(`windows-latest` — **Windows Server 2025 Datacenter 10.0.26100**, 관리자 권한(`runneradmin`)에 UAC 꺼짐
([GitHub 문서](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)), 저장소는 D:, 시스템 드라이브는 C:)에서 이 문서의 2~5절을
그대로 치는 워크플로(.github/workflows/windows.yml)로 돌렸다. 코드는 `main`(Phase 13 병합)을 들인 이 브랜치다. **마지막 실행(`36322485892`)에서 모두 통과했다.**

**Phase 14 코드로 한 번 더 (2026-09-28)** — `main`(Phase 14 병합)을 들인 병합 커밋 `1e9c853`의 실행 `36360327401`에서도 모두 통과했다: 단위·통합
shared 376 · api 1,059 · web 177건(Linux와 같은 수), **E2E 34 통과**(1.3분 — Phase 14의 새 흐름 둘 포함). 아래 표는 첫 통과(Phase 13 코드)의 기록이다.

| 단계 | 보는 것 | 결과 |
|---|---|---|
| 준비 | Node 24.21.0 · corepack의 pnpm 12.4.1 · 관리자 권한 여부 · VC++ 런타임 유무 · 줄바꿈 | Node `v24.21.0` · corepack이 pnpm 12.4.1을 받았다 · 관리자 권한 창 · `vcruntime140.dll`·`msvcp140.dll` 둘 다 있다(러너 이미지) · `core.autocrlf=true`여도 작업 트리의 파일은 LF(`.gitattributes`) |
| 설치·설정 | `pnpm install` → `pnpm setup:env` → `.env` 세 줄(무작위 값) → `pnpm build` | 모두 통과 |
| 데이터베이스 | 고치기 전 방식(서버 직접 실행)이 거부되는지, `pnpm dev:db`가 `READY`인지 | 고치기 전 방식은 `Execution of PostgreSQL by a user with administrative permissions is not permitted.`로 종료 코드 1 — 6절 셋째 줄 그대로. `pnpm dev:db`(`pg_ctl`)는 `READY`, `127.0.0.1`·`::1` 둘 다 듣는다 |
| 표·관리자·확인 | `pnpm db:migrate` → `pnpm db:seed` → `pnpm check:env`가 `READY` | 모두 통과 |
| 앱 | `pnpm start` → `/api/health` 200 → `root` 로그인에 쿠키가 오고 Secure가 없는가 → 비밀번호 변경 → 목록 조회 | `{"status":"ok","db":"ok"}` · 첫 화면 200 · 쿠키 속성 `HttpOnly; SameSite=Lax`(Secure 없음 — http로 로그인된다) · 비밀번호 변경 201 · 목록 200 |
| 시험 | `pnpm test`(단위·통합, 러너의 임베디드 데이터베이스) · E2E(chromium) | 단위·통합 **전부 통과** — shared 368 · api 1,021 · web 128건(Linux와 같은 수). **E2E 32 통과** |
| 개발 실행 | `pnpm dev`의 화면(`localhost:5173`·`127.0.0.1:5173`)과 API 연결 | `http://localhost:5173` 200, API 전달 200. `http://127.0.0.1:5173`은 답이 없다 — 6절 마지막 줄 그대로 |

**앞선 두 실행에서 고친 것** — 둘 다 체험하는 사람의 절차가 아니라 확인하는 쪽의 것이다.

| 실행 | 무엇이 | 고친 것 |
|---|---|---|
| `36321313196` | 데이터베이스가 `READY`를 내고도 다음 단계의 `pnpm db:migrate`에서 `ECONNREFUSED` — 이 러너는 한 단계가 끝날 때 그 단계가 띄운 프로세스를 모두 끝낸다 | 워크플로가 데이터베이스부터 개발 실행까지를 한 단계에서 한다(`docs/internal/검토서_트러블슈팅.md` T-062). 사람은 창 1을 열어 둔다(4.3절) |
| `36322053799` | E2E 32 가운데 31 통과 — 복사한 마크다운의 줄바꿈이 `\r\n`으로 돌아왔다. Windows 클립보드의 글 형식이다 | 시험이 줄바꿈을 맞춰 견준다(T-063). 질문 칸은 붙여 넣을 때 LF로 맞추므로 사람이 보는 결과는 같다 |

### 9.3 확인하지 못한 것

- **사람이 만든 실제 클라우드 VM**(Azure·AWS 등)과 Windows 10·11 PC — 러너는 개발 도구가 많이 깔린 VM이라 새로 만든 VM과 다르다
- 새 VM에 VC++ 런타임이 처음부터 있는가 (3.3절)
- 공백·한글이 든 경로, 경로 길이 제한
- Windows 방화벽의 허용 질문, 다른 PC에서의 접속 (5.3절)
- 7절 전부 — Docker Desktop, Windows Server의 WSL2 + Docker Engine, WSL2 안의 Node

## 10. 라. 받아서 푸는 묶음 — 설치 없이 (F-009)

Node·pnpm·Git·VC++ 재배포 패키지를 깔지 않는다. zip 하나를 받아 풀고 `시작.cmd`를 누른다. 묶음은 GitHub의 Windows 러너가 만들어 올리고, **올린 것을 다시 받아**
저장소가 없는 빈 폴더에 풀어 띄워 본다 — 시험을 통과하지 못한 실행은 올린 묶음을 지운다(`.github/workflows/windows-local.yml`, 만드는 스크립트 `scripts/win-bundle.ts`,
여는 스크립트 `scripts/win-launcher.mjs`). 코드가 바뀐 `main` 커밋마다 새 묶음이 만들어진다 — 문서만 바뀐 커밋은 만들지 않는다(2026-09-29부터 — 그 전에는 탐색
브랜치 `exp/windows-local`의 일이었다, 백로그 F-009).

### 10.1 받기

1. GitHub에 로그인해 저장소의 **Actions** → **Windows 묶음 (F-009)** → 가장 최근의 **초록** 실행 → 아래 **Artifacts**의 `workfluence-windows-trial`을 받는다(zip). 30일 동안 남는다.
   실행의 브랜치 칸과 커밋이 그 묶음의 코드다 — 보통은 `main`이고, 커밋이 `main`의 맨 위와 같은지 본다(문서만 바뀐 커밋 뒤에는 한두 커밋 앞일 수 있다).
   **빨간 실행의 결과물은 받지 않는다** — 시험을 통과하지 못했다(보통은 지워져 없다).
   - 같은 실행의 `workfluence-windows-trial-lgpl-sources`는 묶음에 든 LGPL 라이브러리 둘(GNU libiconv·libintl)의 **소스**다(tarball 둘, 약 24MB — 10.3절).
     써 보는 데는 필요 없다. 그 라이브러리를 고쳐 바꿔 넣으려는 사람이 받는다. 묶음과 같이 30일 남고, 시험을 통과하지 못한 실행에서는 묶음과 함께 지워진다.
   - `main`의 초록 실행에 결과물이 없으면(30일이 지나 사라졌다) 같은 화면의 **Run workflow**에서 `main`을 골라 누른다. 끝나면 그 실행의 **Artifacts**에서 받는다.
   - **아직 `main`에 들어오지 않은 화면을 미리 보려면**(예: 진행 중인 Phase 브랜치) **Run workflow**에서 그 브랜치를 고른다. **그 브랜치에 이 묶음(F-009)이 들어간
     `main`을 먼저 들여 두어야 한다** — 고른 브랜치에 워크플로 파일과 `pnpm win:bundle`이 없으면 실행이 생기지 않거나 묶기에서 멈춘다.
2. 받은 zip 파일의 **속성** → **차단 해제**를 켜고 **확인**. 켜지 않으면 실행할 때 "Windows의 PC 보호"가 뜬다 — **추가 정보** → **실행**.
3. **짧은 영문 경로**에 푼다. **다운로드 폴더 안에 그대로 풀지 않는다.** 묶음 안의 가장 긴 경로가 약 200자라, 푸는 자리의 경로가 길면 탐색기가
   파일을 빼고 푼다(Windows의 경로 한도 260자) — 그 묶음의 한도는 `읽어보기.txt`의 1번에 있다. 경로에 Windows의 코드 페이지에 없는 글자(영어 Windows의 한글 등)가
   있으면 데이터베이스가 뜨지 않는다(10.4절).
   - **권하는 자리는 내 사용자 폴더 아래**다(예: `C:\Users\<이름>\wf`) — 이 PC의 다른 계정이 그 폴더의 파일을 고칠 수 없다. 다만 사용자 이름에 영문이 아닌 글자(한글
     등)가 있으면 위의 까닭으로 그 자리는 쓰지 않는다.
   - 그럴 때는 `C:\wf` 같은 자리에 푼다. **`C:\` 바로 아래에 만든 폴더는 이 PC의 다른 계정도 고칠 수 있다**(Windows가 그렇게 물려준다) — 누가 `node\node.exe`나
     `pgsql\bin`의 파일을 바꾸거나 거기에 DLL을 더해 두면 다음에 `시작.cmd`를 누를 때 그것이 내 권한으로 돈다. 여는 스크립트는 `data\`만 좁히고(10.2절) 나머지는 좁히지 않는다 —
     그런 자리면 시작할 때마다 창이 알린다. **다른 사람이 로그인하지 않는 PC에서만** 쓴다.

### 10.2 띄우기 · 멈추기

- `시작.cmd`를 두 번 누른다. 처음에는 1~2분 — 데이터베이스와 첫 관리자를 만든다. `위키가 떴다`가 나오면 브라우저가 `http://127.0.0.1:3000`을 연다.
- 첫 로그인은 아이디 `root`, 비밀번호는 그 창에 보인다(잊었으면 `data\settings.env`의 `WF_ROOT_PASSWORD` 줄 — 첫 로그인 전까지만 쓸모 있다). 첫 로그인에서 새 비밀번호로 바꾼다(5.1절).
  비밀번호는 첫 관리자를 **새로 만든 실행에서만** 보인다.
- 첫 관리자는 시작할 때마다 확인한다(없으면 만들고, 비밀번호는 덮어쓰지 않는다 — 데이터베이스를 새로 만든 뒤에도 root가 생긴다). **그 확인이 실패하면 멈춘다 —
  "그 아이디가 root가 아니다" 하나만 빼고.** 예를 들어 root를 하나 더 만들고 처음 `root`를 관리자로 내렸으면 창이 "첫 관리자(root)를 확인하지 못했다 — 위키는
  그대로 띄운다"를 말하고 뜬다 — 그 계정이 root가 아니면 root가 따로 있다(마지막 root는 내릴 수 없다). 다른 root로 로그인해 쓰면 되고, 그 경고를 없애려면
  `data\settings.env`의 `WF_ROOT_USERNAME`을 **지금 root인 계정의 아이디**로 바꾼다(없는 아이디로 바꾸면 그 파일에 남은 첫 비밀번호로 root가 새로 생긴다).
  그 아이디의 계정이 **없는데** `WF_ROOT_PASSWORD`가 비었으면(첫 로그인 뒤 그 줄을 비우고 `data\pgdata`를 지웠다 등) 몇 번을 눌러도 "첫 관리자를 … 못했다 —
  WF_ROOT_PASSWORD가 없다"로 멈춘다 — 띄우면 아무도 로그인하지 못한다. 그 줄에 비밀번호를 적어 저장하고 다시 누른다.
- **떠 있을 때 `시작.cmd`를 다시 누르면** "이미 떠 있다"를 말하고 브라우저만 연다 — 떠 있는 위키는 그대로다.
- 멈추기는 그 창에서 Ctrl+C. 창을 그냥 닫았으면 `멈추기.cmd`를 누른다 — 이 폴더의 Node로 도는 여는 스크립트·앱과 이 폴더의 데이터베이스만 멈춘다.
  다시 쓰려면 `시작.cmd` — 데이터는 `data\`에 남는다. 같은 폴더를 다른 모양의 경로로 불러도(`subst` 드라이브, 8.3 짧은 이름) 같은 묶음으로 알아본다(10.4절).
- **확인하지 못한 것은 건드리지 않는다.** `시작.cmd`를 관리자 권한 창에서 누르고 `멈추기.cmd`를 보통 창에서 누르면, 보통 창에서는 관리자 권한 프로세스의 경로·명령줄이
  보이지 않는다 — 멈추기는 그 실행과 데이터베이스를 그대로 두고 "같은 권한으로 누른다"를 말하며 1로 끝난다(`시작.cmd`도 그 실행을 떠 있는 것으로 보고
  `data\launcher.pid`를 지우지 않는다). 멈추기가 데이터베이스를 멈추는 것은 **이 폴더의 Node를 모두 확인하고 모두 끝냈을 때뿐이다** — 권한이 다른 창의 Node가
  하나라도 보이거나(`data\launcher.pid`가 낡았어도), 끝내지 못한 것이 아직 떠 있거나, 프로세스를 확인하지 못했는데(PowerShell이 막혔다) 앱 자리(3000번)가 답하면
  데이터베이스를 두고 1로 끝난다(데이터베이스만 멈추면 앱이 자리를 쥔 채 남는다).
  그 Node가 이 묶음의 것이 아니면(다른 프로그램) 멈추기를 관리자 권한으로 누른다 — 그 창에서는 보여서 남의 것으로 알아보고 데이터베이스를 멈춘다. 멈추기는 끝에
  앱 자리(3000번)에 위키가 아직 답하는지 본다. 여는 스크립트는 PowerShell로 프로세스를 본다 — 회사 보안 도구가 PowerShell을 막으면 멈추기가 "확인하지 못했다"를
  말하고 여는 스크립트·앱을 끝내지 않는다. 그때는 그 창에서 Ctrl+C로 멈춘다.
- **멈춘 뒤에는 폴더를 옮겨도 된다** — 다음 시작이 앱 부품의 연결과, 설정의 자리(첨부·데이터베이스 폴더와 데이터베이스 주소)를 새 자리로 다시 쓴다(10.4절에서 첨부를 올리고
  옮겨 내려받아 봤다). 떠 있는 동안에는 옮기지 않는다.
- **처음부터 다시** 하려면 멈춘 뒤 `data` 폴더를 통째로 지운다. 모두 지우려면 멈춘 뒤 폴더째 지운다. 처음 실행이 중간에 끊겼으면 그냥 `시작.cmd`를 다시 누른다 —
  끝까지 만들지 못한 데이터베이스는 **지우지 않고** `data\pgdata.broken-<시각>`으로 옮겨 두고 새로 만든다(쓸 것이 없으면 그 폴더는 지워도 된다). 끝까지 만들었는지는
  `data\pgdata` 안의 사실로 본다 — 서버가 한 번이라도 떴거나(`postmaster.opts`) 앱의 데이터베이스가 있으면 다 만든 것이다. 끝났다는 표시(`data\pgdata.ready`)는 그 폴더 밖에
  있어 따로 사라질 수 있지만, 그것만 없다고 쓰던 데이터베이스를 옮기지 않는다(10.4절).
- **새 묶음으로 옮기려면**(새로 받은 묶음에 쓰던 데이터를 가져간다) 두 묶음을 모두 멈추고, 옛 묶음의 `data` 폴더를 새 묶음의 폴더에 복사한 뒤 새 묶음의 `시작.cmd`를
  누른다 — 표는 시작할 때 새 판으로 고쳐진다. 새 판이 모르는 설정 줄(없어졌거나 이름이 바뀐 `WF_` 키)이 `settings.env`에 있으면 창이 그 이름을 알리고 앱에 넘기지
  않는다 — 줄은 지우지 않는다(메모장으로 지우면 경고가 없어진다). PostgreSQL의 큰 판(지금 17)이 바뀐 묶음으로는 이렇게 옮길 수 없다 — 데이터베이스가 뜨지 않는다.
- **3000번(앱)·5439번(데이터베이스) 자리를 다른 프로그램이 쓰면**(다른 폴더의 묶음, 가 길의 `pnpm start` 등) `시작.cmd`가 그 자리를 말하고 멈춘다.
  메모장으로 `data\settings.env`의 `WF_PORT`(앱)나 `WF_PG_EMBEDDED_PORT`(데이터베이스)를 다른 수로 바꿔 저장하고 다시 누른다 — 데이터베이스 주소는 시작할 때 그 값으로 다시 만든다.
- **Windows 방화벽이 "Node.js"의 액세스를 허용할지 물으면 허용하지 않는다(취소).** 앱은 이 PC의 **모든 네트워크 주소**(`0.0.0.0`)에서 접속을 받는 상태로 뜬다 — 앱에는
  듣는 주소를 정하는 설정이 없다. 허용하거나, 방화벽이 꺼져 있거나, 3000번을 열어 둔 PC(5.3절)에서는 같은 망의 다른 PC가 암호화 없는 http로 로그인 화면에 닿는다.
  이 PC 안의 브라우저는 허용하지 않아도 된다(4.5절과 같다). 데이터베이스는 이 PC 안에서만 접속을 받는다.
- `data\`에는 비밀 값(`settings.env`)과 데이터베이스가 든다. **시작할 때마다** `data\`와 `settings.env`를 **지금 사용자·SYSTEM·Administrators**만 열 수 있게 한다 —
  `data\`의 상속을 끊고 셋에게만 주고, 다른 계정에 따로 준 항목을 지우고(`settings.env`에 따로 준 것도), 주인이 다른 계정이면 지금 사용자로 바꾼다(이미 그렇면 그대로다).
  고친 뒤 다시 보고, 아직 넓으면 "권한을 좁히지 못했다(아직 넓은 것: …)"를 말한다 — 그때는 속성 → 보안에서 그 항목을 지운다. 탐색기로 폴더를 복사하면 `data\`가 새
  자리의 권한을 물려받는데, 다음 시작이 다시 좁힌다. 폴더의 나머지(실행 파일)는 좁히지 않는다(10.1절 3번). 그래도 **혼자 쓰는 PC에서, 합성 데이터로만** 쓴다(8절).

### 10.3 무엇이 들어 있나

| 자리 | 무엇 |
|---|---|
| `node\` | Node.js 24.21.0 — 운영 이미지와 같은 판(MIT, `node\LICENSE` — 없으면 묶기가 멈춘다) |
| `pgsql\` | PostgreSQL 17.10과 그것이 쓰는 라이브러리(embedded-postgres의 Windows 판 — EDB의 배포판을 다시 묶은 것) + **Microsoft VC++ 재배포 가능 런타임 DLL**(`vcruntime140` 등 — 묶음에 넣은 것은 사용자 승인 2026-09-28, `CLAUDE.md` 7절의 상용 구성 요소). 구성 요소마다의 판·라이선스·소스 위치와 원문은 `pgsql\THIRD_PARTY_NOTICES.txt`, PostgreSQL의 고지는 `pgsql\COPYRIGHT`(원문은 저장소의 `scripts/win-notices/`) |
| `app\api\` · `app\web\dist\` | 앱 — 운영 이미지와 같은 모양(`pnpm deploy --prod`)과 화면. 패키지가 잘못 싣고 나온 시험 도구 캐시만 뺀다 |
| `app\launcher.mjs` · `app\links.json` · `app\bundle.json` | 여는 스크립트, 앱 부품(node_modules)의 폴더 연결 목록 — zip이 연결을 담지 못해 시작할 때 다시 만든다(관리자 권한이 필요 없는 junction), 묶음 안의 가장 긴 경로(푼 자리가 너무 길면 여는 스크립트가 알린다) |
| `data\` | 처음 실행에서 생긴다 — 설정(`settings.env`, 무작위 비밀 값)·데이터베이스·첨부·로그 |

`pgsql\`에 든 구성 요소 — PostgreSQL(PostgreSQL License), OpenSSL(Apache-2.0), ICU(ICU License), zlib(Zlib), libxml2(MIT), LZ4·Zstandard(BSD),
mingw-w64 winpthreads(MIT 계열), **GNU libiconv(LGPL-2.0+)·GNU gettext의 libintl(LGPL-2.1+)**, 그리고 위 표의 VC++ 런타임. zlib은 `pgsql\lib\pgcrypto.dll`에도
정적으로 들어 있다(고지가 그렇게 적는다). 묶기는 `pgsql\`의 파일이 고지에 없거나 판이 다르면 멈추고, 확장 모듈(`pgsql\lib`)에 정적으로 든 제3자 코드의 표시(저작권
문장, "This is …, Version")가 고지에 없는 것이면 멈춘다 — 표시가 없는 것은 찾지 못하는 어림이다(`scripts/win-bundle.ts`).

**라이선스 판정 — 사용자 결정 2026-09-29** ("2·3·4번 추천대로 진행해줘" — 원문은 Phase 17의 요구사항 기록 docs/prompts/phase17/scope.md, 백로그 F-009):

- **PostgreSQL License·Zlib·ICU License는 허용적 라이선스로 본다** — `CLAUDE.md` 7절 허용 목록의 BSD·MIT 계열과 같이(고지를 남기면 쓰고 고치고 다시 나눠 줄 수 있다).
  curl(curl License)도 같이 물었지만 아래에서 빼서 해당이 없다.
- **어떤 실행 파일도 가져오지 않는 구성 요소는 넣지 않는다** — 묶기가 늘 뺀다(원래 배포판의 다른 도구·EDB 확장용): wxWidgets DLL 8개, libcurl, ICU의 io·tu와 시험용
  플러그인(testplug), ecpg의 라이브러리 셋(libecpg·libecpg_compat·libpgtypes), libxslt, PL/pgSQL debugger(`plugin_debugger.dll`과 `pldbgapi` 확장 파일 4개),
  system_stats — 22개. 그리고 libxslt 없이는 불러올 수 없는 **xml2 확장**(`pgxml.dll`과 `xml2` 확장 파일 3개)과, OSSP uuid 1.6.2가 **정적으로** 들어 있는데 고지가
  없던 **uuid-ossp 확장**(`uuid-ossp.dll`과 확장 파일 3개 — 3차 재검토)도 뺀다 — 모두 **30개**다. 앱이 쓰는 확장은 pg_trgm뿐이다.
  묶기는 남은 파일의 가져오기 목록을 읽어 뺀 파일을 가져오는 것이 있으면 멈추고(pgxml을 그렇게 찾았다 — 트러블슈팅 T-089), 뺀 목록을 묶음 밖에 적는다 — 러너가 받은
  묶음에 그 파일이 하나도 없고 고지에도 그 구성 요소가 없는지 본다(10.4절). 허용 목록 밖이던 wxWidgets(wxWindows Library Licence)·pldebugger(Artistic-2.0)는 이로써
  묶음에도 고지에도 없다.
- **GNU libiconv·libintl(LGPL)은 묶음에 둔다 — 소스는 같은 실행의 별도 결과물이다**(사용자 결정 2026-09-29 "1번은 (가′) 추천대로 진행해줘"). PostgreSQL 실행
  파일(`postgres`·`initdb`·`pg_ctl`)이 libintl을 **직접 가져와** 그 DLL(과 그것이 쓰는 libiconv·winpthreads)이 없으면 뜨지 않는다. 묶기가 받을 tarball(판을 맞춘
  upstream 소스 — GNU의 libiconv 1.15·gettext 0.19.8 — 주소와 SHA-256은 `scripts/win-bundle.ts` 한 곳)을 적고, 러너가 받아 SHA-256을 맞춘 뒤 묶음과 **같은 실행에**
  `workfluence-windows-trial-lgpl-sources`로 올린다 — 묶음을 받는 곳에서 소스도 받는다. zip에 넣지 않은 것은 써 보는 사람 모두가 24MB를 더 받지 않게 해서다.
  고지(`pgsql\THIRD_PARTY_NOTICES.txt`)가 그 결과물의 이름과 주소·SHA-256·원문을 싣고, 러너가 받은 묶음의 고지에 그 이름이 있는지 본다(10.4절).
  **남은 불확실함**: 이 DLL을 빌드할 때 소스를 고쳤는지는 모른다 — 배포판이 소스나 패치를 싣고 있지 않다. 판은 DLL의 판 정보로 맞췄다. 두 DLL은 빌드 도구가
  다르다(DLL 안의 글: libiconv-2.dll은 "Built by MSYS2 project", libintl-9.dll은 "Built by MinGW-W64 project … sjlj") — EDB가 제3자의 바이너리 패키지를 가져왔을
  가능성이 크고, 그런 패키지는 자기 패치를 싣기도 한다. 그렇다면 upstream tarball은 "완전한 대응 소스"가 아닐 수 있다. 필요하면 EDB에 그 빌드의 소스를 묻는다.

가와 다른 점: 저장소와 pnpm이 없다. 데이터베이스 자리는 **5439**다(가의 개발용 5433과 겹치지 않게). 창에는 경고 이상의 로그만 나온다. TLS·nginx가 없는 것은 가와 같다(8절).

### 10.4 확인한 것

**사람이 해 본 것 (사용자의 Windows, 2026-09-28)**

| 한 것 | 결과 |
|---|---|
| 실행 `36400305354`(지웠다 — 아래)의 결과물을 받아 `C:\wf-trial`에 풀고 `시작.cmd` | 데이터베이스는 떴고 `Cannot find module 'pg'`로 멈췄다 — 결과물에 앱 부품의 실제 내용(`app\api\node_modules\.pnpm`)이 빠져 있었다(트러블슈팅 T-076). 그 뒤로 러너의 시험은 **올린 것을 다시 받아서** 한다 |
| 고친 묶음을 띄워 로그인하고, 비밀번호 바꾸기·페이지 편집·댓글·LLM 연결·감사 로그 화면을 써 봤다 | 떠서 쓰였다 — 쓰며 본 개선 열 가지가 백로그 F-010이다(댓글이 써지지 않는다는 말은 F-010 5번에서 따로 본다). 어느 실행의 결과물인지는 받지 못했다 — 그때 받을 수 있던 동작하는 묶음은 `36411555067`뿐이었다(그 실행도 지웠다 — 아래) |

> **옛 실행 넷(`36399715101`·`36400082391`·`36400305354`·`36411555067`)은 로그와 결과물째 지웠다**(2026-09-29, 사용자 결정 — 백로그 F-009). 앞의 셋은
> 고치기 전 묶음이고(받아 풀면 멈췄다 — GitHub의 결과물 올리기가 점으로 시작하는 폴더를 기본으로 뺐다), `36411555067`의 로그에는 첫 root 비밀번호가 평문으로 남아
> 있었다(T-082). 이 절에 남은 그 번호들은 그때의 기록이다 — Actions 화면에서 찾을 수 없다.

**러너 (GitHub Windows Server 2025, 2026-09-29)** — 실행 `36535853256`(커밋 `938af9c`) — **모두 통과**(참고 둘 — 한글 경로, 8.3 짧은 이름 — 은 아래). 쓰지 않는
구성 요소 30개를 **뺀 묶음**으로 한 시험이다(10.3절). 시험은 올린 결과물을 다시 받아서 했다(파일 11,527개 — 올리기 전과 같다). 받는 zip은 84MB, 푼 묶음은 213MB다
(빼기 전 `36523476557`은 90MB·228MB·11,557개). **같은 실행에 LGPL 소스 결과물 `workfluence-windows-trial-lgpl-sources`(25MB)가 묶음보다 먼저 올라갔다** — GNU
본 서버에서 받은 `libiconv-1.15.tar.gz`(5.0MB)·`gettext-0.19.8.tar.gz`(19.1MB)의 SHA-256이 묶기가 적은 값과 맞았고, 받은 묶음의 고지가 그 결과물의 이름을 싣는다.
그 전의 초록 실행(`36517670321`·`36518713194`·`36522983283`·`36523476557`·`36526519272`)은 LGPL 소스가 같은 실행에 없다 — 그 묶음은 받지 않는다(앞의 넷은 지금 빼는
구성 요소도 싣고 있다). 여는 스크립트의 모든 실행에서 PowerShell 판정이 돌았고 `data` 권한 경고가 없었다(대체 문구·경고 0건). 빼지 않은
묶음의 마지막 초록은 `36523476557`(커밋 `b960b46`)이다 — 아래 표에서 "따로 준 항목"과 "비밀번호를 비우고 두 번"은 이번에 더한 시나리오다.

| 한 것 | 결과 |
|---|---|
| 묶기(`pnpm win:bundle`) | 폴더 연결 400개를 목록으로 적고, VC++ 런타임 DLL 여섯(`vcruntime140`·`msvcp140`·`vcruntime140_1`·`msvcp140_1`·`msvcp140_2`·`concrt140`)을 넣었다. 쓰지 않는 구성 요소 30개를 빼고, 남은 `pgsql\bin`·`pgsql\lib`의 .exe·.dll이 그것을 가져오지 않음을 가져오기 목록으로 확인했다(T-089). 남은 파일이 모두 고지의 구성 요소에 들고 판이 맞았고, 확장 모듈에 고지에 없는 제3자 표시가 없었다(`THIRD_PARTY_NOTICES.txt`·`COPYRIGHT`). 가장 긴 경로 193자 — 풀 자리의 경로는 65자까지(패키지가 싣고 나온 시험 캐시를 빼기 전에는 207자, T-083) |
| 받은 묶음을 묶기가 뺀 목록과 견준다 | 30개 가운데 받은 묶음에 있는 것이 없고, 고지에 뺀 구성 요소의 이름(wxWidgets·Artistic·libcurl·libxslt·pldebugger·system_stats·pgxml·testplug·libecpg)이 없다 |
| 공백이 든 빈 폴더에 복사해 `시작.cmd` | 연결을 다시 만들고 데이터베이스 초기화 → 기동 → 마이그레이션 13개 → 첫 관리자 → `/api/health` 200, `/login` 200. 첫 비밀번호가 창에 보였다. `data\`와 `settings.env`의 항목·주인이 모두 SYSTEM·Administrators·지금 사용자(SID로 견줬다)이고 `data\`는 상속을 끊었다 |
| 첫 로그인(http) · 비밀번호 바꾸기 | 세션 쿠키에 Secure가 없다(http로 돌아온다). 바꾸기는 201 |
| 띄운 채, 같은 폴더를 **subst 드라이브**(`W:\`)로 불러 `시작.cmd`를 한 번 더 | 곧바로 0으로 끝나며 "이미 떠 있다"를 말했다. 첫 인스턴스는 계속 200, 데이터베이스도 그대로, 여는 스크립트는 하나, `data\launcher.pid`도 그대로다(T-081·T-087). 8.3 짧은 이름으로 부르기는 러너의 D:에 8.3 이름이 없어 하지 못했다 |
| 첨부를 올리고 subst 드라이브의 `멈추기.cmd` | 멈추기는 0 — 긴 경로로 띄운 여는 스크립트·앱을 알아보고 끝냈다. 앱 자리가 닫혔고, `pg_ctl status`가 0이 아니고, 이 폴더의 `postgres.exe`·`node.exe`가 하나도 남지 않았다 |
| 다시 `시작.cmd` | 아무것도 새로 만들지 않고 떴고, **바꾼 비밀번호로 로그인된다** — 데이터가 남았다. 첫 비밀번호는 다시 보이지 않았다 |
| root를 하나 더 만들어 처음 `root`를 admin으로 내리고 다시 `시작.cmd` | 떴다(200). 창이 "첫 관리자(root)를 확인하지 못했다 — 위키는 그대로 띄운다. 까닭: 아이디 root인 계정이 이미 있는데 root가 아니다(역할 admin, 상태 active)"와 `data\settings.env`의 `WF_ROOT_USERNAME`을 말했다. 데이터가 남았다(T-086). 두 번째 root가 되돌린 뒤의 시작에서는 경고가 없다 |
| 멈춘 폴더를 다른 자리로 옮겨 `시작.cmd` | 떴고, `settings.env`의 첨부 자리가 새 자리로 바뀌었고, **옮기기 전에 올린 첨부가 같은 내용으로 내려받아졌다**(200). 옛 자리는 다시 생기지 않았다(T-080) |
| 멈춘 `data\`를 **새 묶음 폴더**에 복사하고 `settings.env`에 이 판이 모르는 `WF_` 줄을 더하고, `data\`에 Everyone(`S-1-1-0`)·`settings.env`에 Authenticated Users(`S-1-5-11`)를 **따로** 준 뒤 `시작.cmd` | 시작 전 `data\`에는 물려받은 `BUILTIN\Users`와 따로 준 Everyone이, `settings.env`에는 따로 준 Authenticated Users가 있었다 — 시작 뒤 두 곳 모두 SYSTEM·Administrators·지금 사용자만 남았고 창이 "좁혔다"를 말했다(T-088·T-092). 모르는 키의 이름을 알리고 떴고, 바꾼 비밀번호로 로그인되고 첨부가 같은 내용으로 내려받아졌다 |
| 남의 프로세스 번호가 적힌 `data\launcher.pid`로 `멈추기.cmd` | 그 프로세스는 살아 있고 PID 파일만 지워졌다 |
| 3000번을 다른 프로그램이 쥔 채 `시작.cmd` | "앱 자리 3000번을 다른 프로그램이 쓰고 있다 … `WF_PORT`…"를 말하고 1로 끝났다. 데이터베이스와 PID 파일을 남기지 않았다(T-084) |
| `data\pgdata`만 지우고, `settings.env`의 `WF_ROOT_PASSWORD`를 비운 채 `시작.cmd`를 두 번 | 두 번 다 "첫 관리자를 만들지(두 번째는 확인하지) 못했다 — WF_ROOT_PASSWORD가 없다 … `data\settings.env`의 `WF_ROOT_PASSWORD`에 첫 비밀번호를 적어"를 말하고 1로 끝났다. 위키·데이터베이스·PID 파일이 남지 않았다 — 두 번째 누름이 계정 없는 위키를 띄우지 않는다(T-091) |
| 그 줄을 되돌리고 `시작.cmd` | 첫 누름이 만든 데이터베이스를 이어 쓰며 첫 관리자를 만들어 첫 비밀번호를 보였고, 그 비밀번호로 로그인됐다 — 이어서 비밀번호를 바꿨다 |
| 그 쓰던 데이터베이스에서 끝났다는 표시(`data\pgdata.ready`)만 지우고 `시작.cmd` | **데이터베이스가 남았다** — 바꾼 비밀번호로 로그인되고, 첫 비밀번호는 보이지 않았고, 옆으로 옮긴 폴더가 없고, 표시가 다시 생겼다(T-085) |
| 정말 반쯤 만든 데이터베이스 — `PG_VERSION`만 있고 `global\pg_control`이 없다(initdb가 끊긴 모양), 표시 없음 — 로 `시작.cmd` | "끝까지 만들어지지 않았다 — 지우지 않고 `data\pgdata.broken-20260929T…Z`로 옮겨 두고 새로 만든다"를 말했다. 그 폴더에 `PG_VERSION`이 남았고, 새 데이터베이스의 첫 비밀번호로 root가 로그인됐다. 멈춘 뒤 남은 것이 없었다 |
| 한글이 든 경로(참고) | **뜨지 않는다** — 데이터베이스 초기화가 경로를 `??`로 읽었다(영어 Windows의 코드 페이지). 여는 스크립트가 "짧은 영문 경로로 옮겨 다시 누른다"를 말한다. 실패로 끝나도 데이터베이스 비밀번호의 임시 파일(`data\pw.tmp`)이 남지 않았다 |

- 첫 비밀번호 등 비밀 값은 창의 출력을 로그에 보이기 전에 가리고, 올리는 로그 파일에서도 지운다(T-082). **시험을 통과하지 못한 실행은 올린 묶음을 지운다** —
  같은 날 앞선 실행 `36517339250`(시작.cmd가 종료 코드를 잃었다 — 그 실행에서 찾아 고쳤다)과 `36518285797`(시험이 창의 출력을 너무 일찍 읽었다)의 묶음이 그렇게 지워졌다.
  그때는 시험 작업이 지웠다 — 지금은 쓰기 권한(`actions: write`)을 가진 따로 둔 작업(`discard`)이 지우고, 빌드·시험 작업은 읽기 전용이다.
- 러너는 관리자 권한 창이다 — 데이터베이스는 가와 같게 `pg_ctl`로 띄워 떴다.
- **이 묶음의 시험은 기동 스모크다.** 단위·통합·E2E까지 Windows에서 도는 가 길 전체(`.github/workflows/windows.yml`, 9.2절)는 Phase 15·16 코드로 돌리지 않았다 —
  마지막은 Phase 14 코드(`1e9c853`, 실행 `36360327401`)다. Phase 15·16 검증기록은 이 일을 F-009로 미뤘지만 F-009는 하지 않았다.
- 첫 판(2026-09-28, 실행 `36411555067`·커밋 `57c9dfd` — 그 실행은 지웠다, 위)은 기동·로그인·비밀번호 바꾸기·다시 시작까지 봤다. 한글 파일 이름(`시작.cmd`·`멈추기.cmd`·`읽어보기.txt`)은
  zip에 UTF-8 표시와 함께 들어 있다(그때 받은 zip을 열어 봤다). 그 판의 처음 두 실행은 실패했다 — 묶음의 PostgreSQL에 `createdb`가 없었고(앱의 `pg`로 만들게 바꿨다),
  시험이 비밀번호 바꾸기의 201을 200으로 기대했다.

### 10.5 확인하지 못한 것

- **사용자의 Windows에서 모르는 것 — 사용자에게 묻는다.** VC++ 런타임이 **없는** PC에서 묶음의 DLL로 뜨는지(러너에는 이미 깔려 있다), 브라우저가 저절로 열렸는지(러너는
  `--no-browser`), Ctrl+C·창 닫기로 멈췄는지(러너는 `멈추기.cmd`로 멈췄다), "Windows의 PC 보호"(SmartScreen)가 떴는지, 탐색기의 "압축 풀기"로 풀었는지와 그 자리 —
  러너는 폴더를 복사해 띄워 탐색기의 경로 한도는 보지 못한다(묶음이 가장 긴 경로를 재 읽어보기에 한도를 적는다)
- 한국어 Windows(코드 페이지 949)에서 한글이 든 경로 — 될 수 있지만 보지 못했다
- 5439번 자리 충돌 — 3000번과 같은 판정이라 3000번으로만 시험했다
- **관리자 권한 창과 보통 창이 섞인 경우**와 **PowerShell이 막힌 PC** — 러너는 한 권한·PowerShell이 되는 VM이라 만들 수 없다. 두 경우의 동작(10.2절 — 모르면 건드리지
  않고 말한다, 권한이 다른 Node가 하나라도 보이면 멈추기가 데이터베이스를 두고 1 — T-090)은 코드로만 판정했다. 8.3 짧은 이름으로 부르기도 러너의 D:에 8.3 이름이
  없어 보지 못했다(subst 드라이브는 봤다)
- 따로 둔 지우기 작업(`discard`)이 실제로 지우는가 — 옮긴 뒤의 실행이 모두 초록이라 돌지 않았다
- 판이 다른 묶음으로 `data\`를 옮기기 — 같은 판의 새 폴더로만 봤다(모르는 `WF_` 줄은 손으로 더했다)
- 다른 계정이 함께 쓰는 PC에서 `data\` 권한을 좁힌 효과 — 러너는 한 계정이라 권한 목록만 봤다(다른 계정 몫은 Everyone·Authenticated Users를 따로 줘 흉내 냈다).
  **다른 계정이 주인인 `data\`**(다른 계정의 폴더를 잘라 붙여 옮겼다)를 지금 사용자로 바꾸는 길(`icacls /setowner`)은 러너에서 만들지 않았다 — 코드로만 판정했다(T-092)
- 뺀 30개 가운데 xml2·uuid-ossp 확장·pldebugger·system_stats는 **앱이 부르지 않는 확장**이라 기동 시험으로는 빼도 되는지가 드러나지 않는다 — 앱의 마이그레이션이 만드는 확장은
  pg_trgm 하나이고(전체 시험이 그것을 만든다), 남은 파일이 뺀 파일을 가져오지 않는 것은 묶기가 가져오기 목록으로 본다(T-089)
- 방화벽의 허용 질문과 다른 PC에서의 접속 — 앱은 모든 주소에서 듣는다(10.2절). 듣는 주소를 설정으로 빼는 것은 앱의 설정을 바꾸는 일이라 이 묶음에서 하지 않았다
