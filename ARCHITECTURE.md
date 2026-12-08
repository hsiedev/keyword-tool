# 키워드 분석기: 목적과 구현 구조

설치·사용은 [README.md](README.md), 작업·보안 규칙은 [AGENTS.md](AGENTS.md), 날짜별 변경은 [CHANGELOG.md](CHANGELOG.md)를 참고한다. 이 문서는 현재 동작과 수정할 위치를 설명한다.

## 1. 목적과 범위

검색·광고 실무자가 키워드를 발견하고, 중복을 걷어내고, 검색량·경쟁·입찰가를 비교한 뒤 광고 카피와 목업까지 준비하는 로컬 작업 도구다. Node.js 서버와 브라우저만으로 실행하며 npm 패키지가 필요 없다. 광고를 게시하거나 집행·입찰가를 변경하지 않는다. 실제 조회값, 환산 추정값, AI 생성·판정, 미조회는 서로 다르다. 키가 없거나 조회에 실패하면 임의의 값으로 채우지 않는다.

## 2. 구성도

~~~text
start.bat → server.mjs (127.0.0.1:8787)
                ├─ public/ → 브라우저 화면, 파일 파싱, 표·차트, 다운로드
                ├─ /api/* → 조회·계산·AI·파일 저장
                │     ├─ 네이버 검색광고 / 검색 / 데이터랩 / 검색 결과 HTML
                │     ├─ Google·YouTube 자동완성 / Google Trends / CSV
                │     └─ Gemini API 또는 로그인형 AI CLI
                ├─ config.json / cache.json / data/ (로컬)
                └─ github-sync.mjs → 선택적 비공개 코드 백업
브라우저 → localStorage (테마·최근 검색·AI 탭 등)
~~~

서버는 JSON을 반환하고, 대량 분석과 일부 AI 요청은 SSE(서버가 진행률과 결과를 여러 번 전송하는 방식)를 사용한다. 결과는 화면과 브라우저 저장소 또는 서버 JSON에 남는다. 로컬 서버라 해도 외부 조회·AI 요청에 필요한 입력은 해당 제공자에게 전달된다.

## 3. 기능별 구현 지도

| 기능 | 화면과 진입점 | 데이터와 처리 방식 |
|---|---|---|
| 네이버 단일 분석·비교 | `public/index.html`, `/api/analyze`, `/api/compare`, `/api/blogcounts` | `server.mjs`가 검색광고·검색·데이터랩 데이터를 합친다. 연관어 정렬·필터·내보내기, 최대 5개 비교, 입찰가·클릭·경쟁, 성인·오타, 포화·등급·성향·이슈를 제공한다. |
| 섹션·검색 결과 | `index.html`, `/api/sections`, `sections.mjs` | 로그아웃 상태 PC·모바일 HTML에서 섹션 배치, AI 브리핑 인용, 웹문서를 읽는다. HTML이 바뀌면 파서를 확인한다. |
| 키워드 도구 | `public/kt.js`, `/api/kt/query`, `/api/kt/channels` | `server.mjs`의 `ktQuery`가 검색광고 `/keywordstool`을 힌트(최대 5개) 함께 1회 + 힌트별 1회 조회해 합치고 `from`(찾은 기준)을 붙인다. 시즌 월(`month`) · 시즌 테마(`event`, 네이버 공식 코드표를 화면에 내장) · 비즈채널(`siteId`, `GET /ncc/channels`의 SITE만). 12시간 캐시. 최근 조회 조건은 브라우저(`ktHistory`)에만 저장한다. 업종(`biztpId`)은 코드표를 일반 API로 받을 수 없어 넣지 않았다. |
| 후보 발굴 | `index.html`, `/api/suggest` | 네이버·구글 자동완성과 네이버 관련 검색어를 모아 출처를 표시하고 중복을 제거한다. 넓게 수집은 한글 자음을 붙여 추가 조회한다. 대량 분석이나 AI 생성 예시로 넘긴다. |
| AI 키워드 | `public/ai.js`, `public/ai-data.js`, `/api/ai/*`, `/api/volumes`, `ai-cli.mjs`, `ai-data.mjs` | 생성 방식은 두 가지: AI가 목록 작성(기존) · 실제 데이터 우선(실제 키워드를 전부 모아 규칙으로 거른 뒤 AI는 분류만). 주제·예시·조건으로 생성하고, 필요할 때 유사/의미 중복 검사, 검색량 붙이기, 조건 재검증과 판정 기록을 제공한다. Gemini 키 또는 로그인형 agy·Claude Code·Codex를 사용한다. 주제별 작업은 브라우저에 저장한다. |
| 키워드 중복 검사 | `public/dedup.js`, `public/ai.js`, `/api/sources` | TXT·CSV·XLSX에서 열을 선택하고, 정규화·어순·포함 관계·한 글자 차이를 옵션에 따라 검사한다. 남긴 키워드를 내보내거나 대량 분석으로 보낸다. 기존 목록은 서버에도 저장할 수 있다. |
| 대량 분석 | `public/bulk.js`, `/api/bulk-stream`, `/api/bulk-history` | 파일·붙여넣기 → 공백 제거·대소문자 무시 중복 제거 → 회차별 조회 → 한 내역 탭에 합산. 검색량은 5개씩, 입찰가는 선택적으로 묶어서, 블로그는 선택적으로 키워드별 조회. 정렬·필터·AI 재검증, XLSX·CSV·TXT 내보내기를 제공한다. |
| Google 모드 | `public/google.js`, `google-core.mjs`, `/api/google/*` | Google·YouTube 자동완성, 비공식 Google Trends, 키워드 플래너·트렌드 CSV 가져오기. Google Ads API 연동이 아니고, 비공식 조회 실패 시 가져온 데이터를 활용한다. |
| 파워링크 순위 추적 | `public/pl-track.js`, `powerlink-track.mjs`, `track-report.mjs`, `/api/pl/track*` | 켜 둔 추적을 서버가 정해진 간격으로 확인. 목표·입찰가 기록·알림·그래프·엑셀. |
| 파워링크 분석 | `public/pl.js`, `powerlink-core.mjs`, `powerlink-compare.mjs`, `/api/pl/*` | PC·모바일 순위 HTML에서 광고 URL을 읽고 내 광고를 일치 수준별로 찾는다. Edge/Chrome을 CDP로 제어해 캡처하고, 입찰가·성과 추정, 사진 포함 엑셀을 제공한다. 서버가 작업을 관리하고 완료 키워드 기준으로 이어간다. 저장된 두 분석의 실적 기간을 비교할 수 있다. |
| AI 광고 카피 | `public/copy.js`, `copy-core.mjs`, `/api/copy/*`, `/api/copy-projects` | 경쟁 파워링크 문구를 참고해 카피 생성·다시 쓰기·재검증을 실행한다. 글자 수 등은 공용 `public/copy-spec.js`가 실제 계산한다. 프로젝트를 저장하고 목업으로 보낼 수 있다. |
| 광고 목업 | `public/admock.js`, `copy-core.mjs`, `/api/ad-mock` | 광고 유형별 템플릿·확장소재를 조합해 화면을 미리 보고 PNG로 저장한다. 광고 집행 기능은 아니다. |
| 화면·설정·검증 | `layout.js`, `settings.js`, `settings-defaults.mjs`, `/api/settings`, `/api/config`, `/api/test` | 모드·상단 작업 헤더·최근 검색·테마, UI/산식 규칙, API 키 입력·연결 테스트, 서버 갱신 감지. 공통 컴포넌트는 `dialogs.js`, `filters.js`, `review.js`, `tablecols.js`, `focus.js`, `sectionorder.js`, `toggles.js`. 엑셀 공용 구현은 `xlsx-lite.js`. |

### AI 대화형 브리프 · 페르소나 발굴 계약

- `public/ai-brief.js`는 공용 입력 정규화·진행 상태·결과 수치 분류. `public/ai-brief-ui.js`와 `ai-brief.css`는 질문·검토 UI. `aiSessions`의 탭별 `form.briefV1`과 입력 모드에 저장하며, 새 탭만 대화형 기본, 예전 탭은 직접 입력을 유지한다. 새 대화형 작업만 적응형 상태를 사용한다. `adaptive`에 주제·분야별 초안을 저장한다. `forRequest`는 다른 초안과 비활성 조건을 제외하고, `payload`는 현재 질문별 답변·미정 상태를 구조화한다. 작성 중 자동 외부 요청은 없다. 일반 분야의 `/api/ai/brief-questions`는 명시적 버튼으로 주제만 선택 Gemini 모델에 전송하며, 웹 조사/모델 대체 없이 질문만 반환한다.
- `ai-persona.mjs`가 타깃·시드 구조와 모델 입출력을 구성한다. `/api/ai/persona-plan-stream` → `/api/ai/persona-research-stream` → 기존 `/api/ai/generate-stream`의 구조화 분기. 지정 타깃은 보존, AI 타깃은 가설 표시, 후보는 공백 정규화 후 합치고 복수 태그를 연결한다. 새 후보 수신 전 기존 결과는 교체하지 않는다. 직접 입력 분기·단일 분석·파워링크는 기존 처리 유지.
- 네이버 관측어 출처는 실제 조회에 정확히 일치할 때만 붙인다. 대화형 `/api/volumes`는 전용 캐시로 소량/누락/실제 0과 조회일을 보존한다. AI는 수치를 생성하지 않는다. 소량·미조회·낮은 검색량, 보류·제외는 구분하고 자동 집행·업로드는 없다. XLSX는 기존 열 뒤에 메타데이터를 붙이고 TXT는 키워드만 내보낸다.

### 수치 해석

- 데이터랩은 상대지수다. 최근 일별 비율을 검색광고 검색량에 맞춰 환산하고, 이번 달은 관측 구간과 최근 추세를 합쳐 추정한다. 성별·연령 절대 비중은 제공하지 않는다.
- 검색광고의 `<10`은 정확한 수치가 아니다. 화면 표기 및 계산 목적에 따른 대표값·범위를 구분한다. 블로그 누적 문서 수와 최근 30일 발행 추정도 다르다.
- 포화·등급·상업성·이슈성은 분석기의 판단 지표다. AI 판정은 근거와 실행 이력을 볼 수 있지만 광고 심사·실제 성과를 보장하지 않는다.

### 대량 분석의 분할·복구 계약

- 입력 전체를 한 탭에 보존한다. 브라우저가 최대 1,000개씩 순차 요청하며, 서버의 요청당 1,000개 제한은 유지한다. 예: 2,500개 → 1,000 + 1,000 + 500.
- 회차의 `done`과 처리 건수가 검증되면 진행 위치와 결과를 로컬 내역에 저장한다. 저장한 후에만 다음 회차에 진입한다. 전체 진행률은 회차 크기와 현재 단계 기준으로 표시한다.
- `중지` 또는 연결 끊김 후 해당 내역에서 `이어하기`를 누르면 마지막 완료 회차 다음부터 처리한다. 현재 회차 중간까지 받은 값은 중지 시 볼 수 있으나, 이어할 때는 미완료 회차를 다시 조회한다. 옵션은 처음 시작한 값 그대로 사용한다. 서버가 키워드별 조회 실패로 반환한 행은 별도 표시되며 자동 재시도 대상이 아니다.
- 브라우저가 회차를 시작하므로 탭을 닫으면 백그라운드로 계속 실행되지 않는다. 다시 열면 마지막 저장 지점부터 이어갈 수 있다. 내역 전체를 JSON으로 저장하므로 대형 결과는 서버 공통 25MB 요청 제한의 영향을 받는다.

### 파워링크 실적 및 기간 비교 계약

- `public/pl.js`가 `xlsx-lite.js`로 전체 시트를 셀 데이터로 파싱한다. 파일 자체는 원본 바이트도 전송한다. `/api/pl/start`와 `/rerun`이 `data/powerlink/<작업>/reports.json`에 보존하고, `job.json`에는 파일·기간 메타데이터만 남긴다. 기존 결과는 `/api/pl/report`에서 보완 가능하다. 실적은 이전 작업에서 자동 복사하지 않는다.
- `/api/pl/xlsx`는 결과와 원본 셀 데이터 탭을 합친다. 원래 서식·수식·매크로가 필요한 경우 `/api/pl/report-file`이 업로드 바이트를 되돌려준다. 업로드를 받지 않은 예전 작업은 소급 생성하지 않는다. 실적 자료는 GitHub 백업 대상이 아니다.
- `/api/pl/compare`는 같은 URL 범위의 겹치지 않는 두 기간만 받아, 양쪽에서 유효한 수치가 확인되는 키워드로 합계·일평균·CTR을 계산한다. 중복 키워드는 합계/상세 또는 기기 중복일 수 있어 합산하지 않는다. 키워드·계정과 보고서 집계 범위는 사용자가 맞춰야 한다.
- `powerlink-compare.mjs`는 클릭 변화의 노출·CTR 기여와 하락 키워드를 계산한다. 현장 순위는 공통 기기에서만 대조하고 계정 기간 평균이나 원인으로 해석하지 않는다. AI 호출 없음. 회귀 테스트: `node tests/powerlink-period.mjs`.

## 4. 저장과 경계

| 위치 | 내용 |
|---|---|
| `config.json`, `cache.json` | API 설정·비밀키 / 조회 캐시. 둘 다 백업 제외. |
| `data/settings.json`, `data/existing-keywords.json` | 화면·규칙 / 기존 키워드 원본. `source-catalog.mjs`는 목록 ID 하나씩만 동기적으로 읽고 바꿔 오래된 화면이 전체 목록을 덮어쓰지 못하게 한다. |
| `data/bulk-history/`, `data/copy-projects/`, `data/ad-mock/` | 작업별 JSON과 목록 인덱스. 대량 분석의 체크포인트는 작업의 `info.resume`에 저장한다. 이전 내역은 이 필드가 없어도 읽을 수 있다. |
| `data/powerlink/`, `data/google/`, `data/emb-cache.json` | 파워링크 작업·캡처 / Google 수입 데이터 / 의미 유사도 벡터 캐시. |
| `data/server.log` | 서버 기록: 켜진 시각, 예상 못 한 오류(`uncaughtException` · `unhandledRejection` · 요청 처리 오류). 2MB 넘으면 `.1`로 넘김. GitHub 업로드 대상 아님. |
| `data/url-book.json` | 저장한 URL 목록 `{items:[{id, name, urls[], at, usedAt}]}`. 모든 화면 공통, GitHub 업로드 대상 아님. |
| `data/powerlink/track/<id>/` | 순위 추적 설정·최근 상태(`tracker.json`)와 확인 기록(`p-YYYYMMDD.jsonl`, 한 줄 = [시각, 키워드키, 기기, 순위|null, 광고 수, 조회 시작·확인 회차·매칭 기준 등(새 기록만)]). 30일 지난 기록은 서버가 지운다. |
| 브라우저 localStorage | 테마·모드·최근 검색·AI 키워드 세션 등. 브라우저 프로필이 다르면 동일하지 않다. |
| `github-sync.mjs`, `data/github*.json` | 파일 변경을 감시해 선택적 자동 백업. 소스·문서는 기본 대상, 기존 키워드·대량 내역은 선택 대상. 토큰·사용자 설정·기타 업무 데이터는 제외. 원격의 독립 변경과 원격에만 있는 파일을 보존한다. |

로컬 주소에서만 실행하고 서버의 Host·Origin 검사로 다른 사이트의 요청을 막는다. `ad-guard.mjs`는 검색광고 조회·추정 호출만 허용한다. 소스·문서에 키나 사용자 데이터를 넣지 않는다.

`local-backup.mjs`의 `/api/local-backup`은 설정·기존 키워드 목록·현재 브라우저의 AI 탭을 버전과 함께 JSON으로 내보내고 병합 복원을 지원한다. 미리보기 이후 원본이 바뀌면 적용하지 않는다. 기존 ID와 사용자 설정을 덮어쓰지 않고, 인증정보·기타 작업 폴더는 제외한다.

## 5. 유지보수와 검증

1. 시작할 때 이 문서에서 기능의 화면, 서버, 데이터 계약을 찾는다. UI만 바뀌면 브라우저 새로고침, 서버 모듈 변경은 재시작이 필요하다.
2. 기능 추가·개선 시 같은 변경 묶음에서 이 문서의 해당 기능 행 및 데이터 흐름·한계·테스트 항목을 갱신한다. 사용자 조작이 바뀌면 README, 변경 기록은 CHANGELOG에도 반영한다.
3. 원본 설정·데이터를 건드리지 않는다. 코드만 세션 임시 복사본에 두고 `node tests/run.mjs`를 실행한다. 테스트는 외부 API를 가짜 응답으로 대체한다. 대량 회차는 `node tests/bulk-batches.mjs`로 검증한다.
4. 회귀 점검: API 키 없음/한도/부분 실패, 연속 검색 응답 역순, 파일 입력과 필터 내보내기 범위, 대량 중지·연결 종료·저장 실패·복구, 기존 JSON 호환, 백업 제외 파일.

### 화면 연결과 상태 표시

`layout.js`가 왼쪽 사이드바의 기능 탐색과 `#topTitle`, `#activeWork`와 공통 버튼(`resetBtn`, `themeBtn`, `setBtn`)를 동기화한다. 상단은 내역이나 별도 탭 목록을 저장하지 않는다. `sessionStorage.ktPos`의 화면별 스크롤 복원은 그대로 유지한다. `#activeWork`는 현재 화면 밖 대량 분석·AI·파워링크 중 활성 또는 대량 이어하기 가능 상태만 집계하며, 기존 작업 화면으로 이동한다.

파워링크 비교에서 기준·비교를 선택한 채 자료와 기간을 수정할 수 있어요. 좁은 화면에서는 표 아래에 하락 진단을 보여줘요. 네이버 검색은 최신 요청만 반영하고 섹션 실패는 따로 재조회할 수 있어요. 대량 분석은 저장이 끝난 건수와 필터 파일 범위를 표시하고, 대량·AI 진행 중 다른 메뉴에서는 상단에 돌아가기 버튼이 나와요. 브라우저를 닫아도 작업이 계속된다는 뜻은 아니에요.

### 파워링크 원본 양식 다운로드

파워링크 표를 머리글부터 엑셀에서 복사해 붙여넣으면, 다운로드의 첫 원본 탭에 기존 열·행·값을 그대로 두고 오른쪽에 키워드별 실측 순위·입찰가·예상 실적·분석 상태를 붙여요. 예를 들어 원본이 A~R열이면 S열부터 추가돼요. 복사한 표에서는 원본 통합문서의 서식과 수식 자체가 아니라 붙여넣은 셀 값을 보존해요.

`public/xlsx-lite.js`의 원문 붙여넣기 모드가 빈 행과 셀 값을 보존하고, `powerlink-core.mjs`는 원본 열 수를 기준으로 결과 열을 추가한다. 키워드가 일치하는 각 원본 행에 같은 분석 결과를 붙인다. 합계·빈 행은 그대로 두며 기존 PC·모바일 상세 탭과 원본 파일 링크는 유지한다.

파워링크 가져오기·기간 비교·결과 다운로드는 `public/pl-columns.js`의 공통 머리글 규칙을 사용한다. 열 순서는 어떻든 원본 위치를 보존하며, 비교에는 인식된 실제 노출수·클릭수만 쓴다.

파워링크 입력 회귀 확인: 새 분석 화면에서 날짜 입력·파일 선택·붙여넣기 동작을 함께 확인한다. 서버 파서뿐 아니라 브라우저에서 XLSX 파일과 열 순서를 바꾼 표로 목록 표시까지 확인한다.

### 새 작업 제목

`public/work-title.js`가 제목 입력 UI와 60자 정리 규칙을 제공한다. 화면마다 기존 작업의 `name`·`custom`과 저장 흐름을 유지한다. 파워링크는 제목을 새 분석 초안에 보관해 파일을 넣거나 조건을 바꿔 다시 그릴 때 복원한다. 대량 분석은 새 초안에서 제목을 입력하고 분석 시작 시 저장하며, AI 키워드·카피는 기존 초안 저장을 사용한다. 광고 목업은 종류 선택 시 제목을 저장한다.

### 파워링크 순위 추적 (powerlink-track.mjs · public/pl-track.js)

서버가 1.5초마다 켜진 추적을 하나씩 돌며, 차례가 된 것만 `PL.rankOnce`(광고 더보기 HTML, 캡처 없음)로 확인한다. `powerlink-search-guard.mjs`가 순위·분석 HTML과 캡처의 최상위 문서 요청을 직렬로 제한한다. `Retry-After`(초·HTTP 날짜)보다 일찍 재요청하지 않으며 차단 화면/403은 즉시, 30분 안에 제한이 반복되면 사용자 확인 전까지 중지한다. `data/powerlink/search-guard.json`으로 재시작해도 중지 상태를 보존한다. 제한 중엔 새 요청을 쌓지 않으며 현재 추적 바퀴의 완료 행을 건너뛰고 이어간다(서버가 켜져 있는 동안). 분석은 저장된 진행 위치에서 수동으로 이어갈 수 있다. 추적 상태 판정(`judge`)은 hit / show / gone 가운데 같은 값이 2번 연속일 때 바뀐 것으로 보고, 첫 확인은 기준만 잡는다. 바뀌면 `events`(최근 100개)에 쌓고, 화면은 `/api/pl/track?lite=1&since=`로 15초마다 읽어 알린다. 입찰가 기록은 기기별 `deviceFocus`(20분, 1분 간격)를 켠다. 시간대(`sched.mode=hours`)는 서버 PC 시각 기준이며, 자정을 넘는 구간도 된다. `/api/restart`는 일반·집중 순위 또는 평균 입찰가 확인이 진행 중일 때 기본 요청을 막는다. 회차 사이에 다시 켜면 `on`인 추적을 이어간다. 모바일은 첫 목록에 대상이 없을 때만 최대 4페이지까지 조회하며, 확인이 불완전하면 순위 기록·알림에 넣지 않는다.

추적 설정은 기존 공통 목록 `urls`와 기기별 목록 `deviceUrls: {pc, mo}`를 저장한다. 선택된 기기마다 한 목록이 필요하며, 전용 목록이 있으면 `PL.rankOnce`에는 전용 목록만 넘기고, 비어 있으면 공통 목록을 넘긴다(일반·집중 공통 경로). 예전 설정의 `urls`는 그대로 공통으로 쓰고, 최근 주소 또는 자주 쓰는 주소는 지정한 URL 칸에만 추가한다. 기기별 유효 URL 변경 시 해당 기기의 최신 상태만 비우고, 변경 전 URL로 시작해 늦게 끝난 확인은 기록하지 않는다. 과거 순위·입찰 기록 파일은 유지한다. 기기별 URL도 [저장한 URL]과 최근 사용 목록을 지원한다. 순위 추적은 정확한 주소 조건을 충족하는 광고가 하나일 때만 관측을 기록한다. 같은 도메인만 맞거나 여러 광고가 조건에 맞으면 별도 미확인 상태로 표시하고 순위·알림·과거 기록에 넣지 않는다. 분석기의 기존 비교 방식과 검색 대상은 그대로다.

추적에는 키워드 개수 상한을 두지 않고 과거의 cap 값은 무시한다. 키워드·기기별 켜짐과 설정 간격으로 확인 시간·검색량을 예상해 경고만 표시한다. 서버 공통 요청 크기 제한과 분석·추적의 네이버 공유 조회 간격은 유지한다.

새 추적 폼의 기본 기준은 소재 ID다. 기존 설정은 저장한 기준(기준 없는 이전 데이터는 URL)으로 열고, 드롭다운에서 URL을 선택할 때만 URL 입력과 최근·자주 쓰는 URL을 보여 준다. 폼에서 기준을 오가더라도 입력한 값은 유지한다.

소재 ID 모드는 `public/pl-creative-ui.js`와 브라우저·Node 공용 `public/pl-creative-rules.js`에서 키워드/소재 RAW의 광고그룹 ID를 정확히 연결한다. 공식 헤더 없는 Keyword(13), Ad(11), RsaAd(9), HospitalAd(14) TSV와 헤더 있는 엑셀/표를 검증한다. 광고관리의 `키워드 목록` 엑셀은 `키워드 N개 결과` 요약행을 제외하고 키워드 ID 참고자료로 읽는다. 소재 ID를 직접 입력하지 않았다면, 이 파일에는 광고그룹·소재 ID가 없으므로 정확한 키워드 ID가 있는 등록 키워드 마스터와 소재 마스터가 필요하다. 키워드명이나 연결 URL만으로 소재를 추정하지 않는다.

`resolveDevices`는 공통·PC·모바일 RAW를 받아 선택된 기기별로 키워드 자료와 소재 자료를 각각 해결한다. 기기 전용 자료가 있으면 같은 종류의 공통 자료 대신 쓰며, 공통 자료는 부족한 종류만 채운다. 다른 기기의 자료는 가져오지 않는다. 광고그룹 선택도 각 기기에 따로 적용한다. 여러 광고그룹에 있는 키워드, 서로 다른 광고 계정, 충돌하는 키워드·소재 ID, 중지·삭제·검수 미확인 상태는 확정하지 않는다. 등록 상태는 가져온 파일 시점 기준이며 실제 노출 보장이 아니다.

`creativeManual`은 공통·PC 전용·모바일 전용으로 나눈 직접 입력값이다. 칸마다 검증된 `nad-a001-01-` ID 최대 5개로 제한하고, 전용 입력이 있으면 공통과 섞지 않는다. RAW에 키워드 ID만 있는 경우 해당 기기의 목록에서 유일하고 중지 상태가 아닌 키워드를 확인한 다음 직접 입력된 ID만 사용한다. 광고그룹이나 소재 소속을 추정하지 않으며, 광고그룹이 없는 직접 입력 저장값은 키워드 ID가 검증된 경우에만 허용한다. 소재 RAW가 같이 있으면 입력 ID가 해당 범위·등록 상태와 충돌할 때 보류한다. 기기에 적용할 직접 입력값 또는 RAW, 키워드, 그룹이 바뀌면 다시 검증한다.

저장 시 서버는 같은 규칙을 실행하여 기기별 검증 결과가 화면과 정확히 같은지 확인한다. 정규화한 RAW는 저장하지 않고, 키워드별 `creativeByDevice`에 확인한 그룹·키워드·소재 ID를 보관한다. 이전 공통 `creative` 매핑도 그대로 사용할 수 있지만, 기기별 매핑이 있으면 없는 쪽을 공통이나 반대 기기 값으로 대체하지 않는다. `rankOnce`는 해당 기기에 검증한 ID와 공개 HTML의 `ad_id`만 정확 비교하고, URL이나 `gdid`로 대체하지 않는다. 여러 후보나 순위 충돌은 보류, ID 또는 목록이 누락된 상태의 부재는 조회 불완전으로 남긴다. 매칭 기준/ID가 바뀐 행·기기의 최근 비교값만 지우고 과거 순위·입찰 기록은 보관한다. 새 관측의 매칭 기준과 소재 ID는 원본 확인 기록 XLSX/TXT에 구분해 표시한다.

기기별 유효 기준이 바뀌거나 키워드를 다시 추가하면 `rankScopes[key|dev]`가 새로 생성된다. 원본 순위의 `scopeId`, 각 입찰 기록의 `scopes[dev]`는 당시의 기준이다. 현재 그래프는 현재 기준만 읽고 원본 내려받기는 모두 보존한다. 같은 키워드라도 다시 추가하기 전 관측·확정은 현재값으로 복원하지 않는다. `checkStartedAt`은 입찰 이후의 관측인지 판별하는 데 쓴다. 이전 로그는 소급 수정하지 않는다. 후속 진단·변경분 검토·복원은 [순위 추적 후속 설계](RANK-TRACK-DESIGN.md) 참고.

일괄 시작 전 계산은 `/api/pl/track/load`에서 현재 켜진 행과 아직 꺼진 선택을 합친다. 보고서 패널(`track-average.js/css`)은 누르면 불러오고, 공식 광고 보고서 하나와 선택적으로 등록 키워드 마스터를 브라우저 메모리에서만 읽는다. 요청·파일 저장은 없다.

### 순위 추적 표 다시 그리기 · 틀 고정 · 줄 옮기기 (pl-track.js)

`draw`는 같은 추적(`.plt-card[data-cid]`)이고 줄 구성(`sigOf` = key|dev 순서)이 같으면 `patch`로 바뀐 부분만 바꾼다: 추적 칩 · 상태 줄(남은 시간 글자는 빼고 비교, `headKey`) · 일괄 적용 줄(`#pltBulkW`, 넣어 둔 값 유지) · 머리글 · 줄(`tr._h`와 새 HTML이 다를 때만 `replaceWith` + `bindRows`). 동작은 누를 때의 `cur()`를 쓴다. 다 그려야 할 때도 `keepScroll`로 표 안·화면 스크롤을 되돌리고 그래프 상자는 예전 것을 다시 붙인다. 그래프는 `box._ck`(기록 키 · 너비 · 목표 · 분 · 테마)가 같으면 다시 그리지 않는다. 작은 그래프(spark)는 1분 단위 시각을 써서 5초마다 줄이 바뀌지 않게 했다. 틀 고정: 첫 칸 `.plt-pin`(⠿ · 체크)과 키워드 `.plt-pin2`가 sticky, 키워드 칸 left = 첫 칸 너비(`--plt-kl`, `pinLeft`). 줄 옮기기: `.plt-grip` pointerdown → `startDrag`(키워드 묶음 단위, 체크한 키워드가 여럿이면 같이, 표 끝에서 자동 스크롤, Esc 취소) → `reorder`가 화면을 먼저 바꾸고 `POST /api/pl/track/order {id, keys}`(서버는 `t.items` 순서를 바꿔 저장, 도는 중인 바퀴는 시작 때 복사한 목록이라 영향 없음). 그사이 받은 예전 순서 응답은 `S.ver`로 버린다.

기기 보기(브라우저의 `pltDevice`)는 추적 설정·스케줄과 별개다. 두 기기가 있을 때만 전체·PC·모바일을 선택하고 표·그래프·보이는 행 선택을 제한한다. 다른 보기의 체크는 남겨 두지만 일괄 요청에는 보내지 않는다. 키워드 순서는 공통이다. `/api/pl/track/{xlsx,report}`의 선택적 `dev=pc|mo`는 포인트·입찰가·기기 목표에 적용하고, `format=txt`도 같은 범위를 출력한다.

### 순위 추적 키워드 칸 (pl-track.js)

키워드 칸이 유일한 기준이다: 한 줄 = `키워드, PC목표, 모바일목표, 입찰가원`(`lineOf`/`fmtLine`). '원'이 붙거나 70~100,000인 수 = 최초 입찰가, 1~25 = 목표, '-' = 목표 없음. 저장 때 `parseKws`가 줄의 입찰가를 `bid0`로 보내므로 줄에서 지우면 최초 입찰가도 지워진다(예전의 숨은 `S.edit.bid0` 지도는 안 씀). 붙여넣은 표(`XlsxLite.clipRows`)와 파일 시트(`__PL_ROWS.sheets`)는 `readTable`이 줄 단위로 읽는다: 머리글(키워드 열이 있는 첫 10줄 안의 줄)이 있으면 키워드 · 입찰가(이름에 입찰가, 변경/현재 → 기본 → 기존/최초 순으로 첫 숫자) · 상태('노출가능'만) · 일자(같은 키워드면 최근) 열, 없으면 글자 칸 수×1000+서로 다른 값 수가 가장 큰 열을 키워드로, 줄의 70원 이상 금액 중 마지막을 입찰가로. 한 열짜리 글은 가로채지 않고 그대로 붙여넣는다.

### 순위 추적 입찰 조정 현황 엑셀 (track-report.mjs)

`GET /api/pl/track/report?id=<id|all>&from=YYYY-MM-DD&to=YYYY-MM-DD&all=1|0`. `bidReport(t, pts, {from, to, all})`가 하루 단위로 줄을 만든다: 입찰가 기록(`bids`, `dev: both`는 추적 기기마다)을 키워드·기기별 시각순으로 놓고, 기존 입찰가 = 바로 앞 기록 또는 `bid0`, 기존 순위 = 기록 직전 24시간 안 동일 기준의 마지막 확인, 변경 순위 = 기록 후 시작한 같은 기준 조회로 그날 마지막 확인, 그날 없으면 다음 첫 확인(다음 입찰 기록 전·선택 종료일까지). `all`이면 그날 확인 기록이 있는데 바꾸지 않은 키워드도 한 줄(변경 칸 '-'). 줄 순서는 날짜 → 추적 키워드 순서 → 기기 → 시각. 확인 기록은 `from - 24시간`부터 `to`까지 읽고, 포인트나 입찰 기록이 있는 날짜만 반복한다. `buildBidXlsx`는 사용자 양식(구글 시트 내보내기) 서식을 그대로 쓴다: Arial 10, B2 제목 15 굵게, 마지막 열 3행 '최신화', 4행 검정 바탕 흰 굵은 머리글, 연회색(CCCCCC) 얇은 테두리, 날짜 `yyyy-mm-dd`, 금액 `#,##0`, 눈금선 끔, 필터(`_xlnm._FilterDatabase`). zip은 `powerlink-core.mjs`의 `zip`을 같이 쓴다.

새 UI는 `layout=keys`(기간·기기 조건을 만족한 키워드 한 열, 모든 추적에서 전역 중복 제거) 또는 `layout=cycles`(기존 열 + 날짜 회차·조정 회차·기록 시각)를 보낸다. 회차 번호는 추적별로 파일에 포함된 순서다. 새로운 입찰가 저장 요청은 `adjustmentId`로 묶고, 이전 행은 시각까지 같은 것만 합친다. 사용자가 받는 상세 엑셀은 날짜 색을 번갈아 쓰며 날짜/조정 첫 줄을 강조한다. 매개변수를 생략한 기존 호출은 그대로다. 원본 내보내기 `layout=rounds`는 새 순위 포인트의 실제 바퀴 시작 번호와 시각을 쓰고, 이전 포인트엔 번호를 추정하지 않는다. 집중 확인·추가 확인은 일반 바퀴에서 분리한다.

### 열 맞춤 설정 통일 (tablecols.js)

`tablecols.js`가 키워드 표(`TABLES`)와 `#bidTable`에 [열 맞춤 설정] 버튼을 [집중 피킹]과 같은 줄(`.fp-bar` 또는 고정 `.toolbar`)에 단다. 순서는 기존 `colOrder:<표>`, 숨김은 `colHide:<표>`(열 제목 라벨 목록)에 저장하고, 다시 그려질 때마다 `applyOrder` → `applyHide`(`.cw-hide`)로 적용한다. 창을 여는 동안은 `OVR`로 미리보기하고, 취소하면 저장값(없으면 처음 순서 `DEF`)으로 되돌린다. 키워드 열과 그 왼쪽은 고정. 머리글이 두 줄인 표(키워드 도구)는 칸 수가 맞지 않아 제외. 파워링크 결과 표는 보고서 원본 열을 다루는 자체 편집기(`pl.js`, `plResultColumns.v2`)를 같은 모양으로 쓴다.

### 파워링크 상단 내역 (pl.js)

`#plTop`은 상단 바 `.top-context` 안에 붙고 `layout.sync`가 파워링크 분석기에서만 보이게 한다. 내역 칩은 첫 분석(루트)만, 재분석은 결과 화면의 스레드 줄에서 고른다. Shift+휠(또는 가로 휠)만 옆으로 넘기고 그냥 휠은 화면 스크롤. 캡처는 `rules.powerlink.capture === true`일 때만 찍고, `runJob`은 순위를 잰 기기(`res.seen != null`)를 건너뛴다.

### 빠른 이동 (quick.js)

`public/quick.js`는 화면 코드만 쓴다(서버 변경 없음). 통합 검색은 `window.__AI.AI.sessions`, `/api/bulk-history`, `/api/pl/jobs`, localStorage `kwHistory`·`ktHistory`·`kwStars`를 읽어 `__LAYOUT.go`, `__AI.openTab`, `__BULK.openSession`, `__PL_WORK.open`, `__KT_OPEN`으로 이동한다. 줄 바로가기는 표의 `td.kwc a[data-go|data-run]`이 있는 모든 표에 자동 적용된다(새 표도 이 구조를 따르면 됨). 사이드바 묶음은 layout.js `NAV_GROUP`·`NAV_NEW`.

### 서버 안정성 (server.mjs · start.bat)

요청 처리기는 `new URL(req.url)`과 `guard`를 try로 감싸 400/403으로 끝내고, 정적 파일은 `statSync().isFile()`과 `PUBLIC_DIR + path.sep` 접두사를 확인한 뒤 스트림 오류를 따로 받는다. `process.on('uncaughtException' | 'unhandledRejection')`은 `logErr`로 `data/server.log`에 쓰고 서버를 끄지 않는다. `writeAtomic`(임시 파일 → rename)으로 config.json · cache.json을 쓴다. 포트가 이미 쓰이면 종료 코드 3, [서버 다시 시작]은 99. start.bat은 0 · 3이 아니면 5초 뒤 다시 실행(20번까지). `SERVER_FILES`에 `ad-guard.mjs`도 넣어 고치면 다시 시작 띠가 뜬다.

### 파워링크 '확인 실패' · 순위 추적 '확인 불가' (powerlink-core.mjs · powerlink-track.mjs)

`getHtml`은 차단(403 · 429 · 문구)이면 쉬어 가고, 그 밖의 오류 응답(`!r.ok`)은 3초 뒤 다시(6번, 끝나면 그 상태 코드로 오류). 분석기 `measure`는 광고 0개 회차를 한 번 더 보고 그래도 0개면 세지 않는다(`res.blank`). 회차가 하나도 없으면 `res.n = 0` · `seen` 없음 → 화면 '확인 실패', 엑셀 빈칸. 추적 `check`는 `total === 0`이면 jsonl에 안 쓰고 `judge`도 안 부르며 `L.blankAt`(화면 `blank`)만 남긴다. 연속 6번이면, 또는 확인 실패(`rankOnce` 오류)가 연속 3번이면 `warnOnce`로 `type: 'warn'` 알림(1시간에 한 번). `readPoints`는 형식이 깨진 줄과 예전 기록의 `total === 0`을 제외하고 원본은 보존한다. 순위는 원본 줄을 쓴 뒤에만 현재 값·알림에 반영한다. 단일·일괄 입찰 기록은 `bids.json`(`BIDS_MAX` 2만)을 교체한 다음 메모리·화면에 반영하고, tracker.json에서는 뺀다. 예전 형식은 불러올 때 읽고 다음 저장 때 옮긴다. 화면에는 최근 200건 + 키워드·기기마다 마지막 기록(`bidsForView`). `save`는 3초 디바운스에 최대 30초.

### GitHub 백업 파일 고르기 (github-sync.mjs)

`rootOk`: 맨 위 폴더는 `.mjs .bat .cmd .ps1`, README · CHANGELOG · ARCHITECTURE · AGENTS(.md), .gitignore만. `RISKY`(secret · token · credential · password · api key · backup · 백업 · 복사본 · 사본 · "(2)")가 이름에 있으면 어디서든 뺀다. `safeFiles`는 올리기 전에 config.json의 키 값(12자 이상)과 GitHub 토큰, `KEY_RE`(ghp_ · github_pat_ · AIza · sk-) 를 내용에서 찾아 그 파일을 `held`로 빼고, 상태 `error`에 "키가 들어 있어 올리지 않은 파일"을 남긴다. 저장소에서 지울 목록도 올리는 목록 기준이라 키가 든 파일은 다음 커밋에서 빠진다.

### AI 키워드 생성기 · 실제 데이터 우선 방식 (ai-data.mjs · public/ai-data.js)

- 탭 `form.method`: `'ai'`(기존, AI가 목록 작성) · `'data'`(실제 데이터 우선). 새 탭 기본은 localStorage `aiMethod`(마지막 선택). `form.poolMax`(AI 분류 최대 300·600·1000) · `dataHop`(한 번 더 넓히기) · `dataGap`(빈 의도 채우기).
- `ai.js` `generate()`의 탐색 계획 단계 뒤 `form.method==='data'` 분기에서 `AiData.run()`을 부른다. ① `/api/ai/pool-stream`(`aiPoolStream`): 씨앗(최대 30)마다 `keywordTool` 결과 전부 + 앞 10개 씨앗 `suggest`, `mergePool`이 씨앗을 번갈아 합친다(관련도 순서 유지, 자동완성 표현이 키워드 도구에 있으면 그 검색량). 자동완성에만 있는 표현은 `volumes`로 확인(`known`). ② 화면 `filterPool`: 이미 분류(`dataSeen`) · 기존(`IDX.exact`, 참고 키워드) · 제외 목록 · Negative/금지어 · 글자 수 · 최소 검색량(위쪽 값 기준 `belowCut`, 조회 실패는 남김). ③ `/api/ai/classify-stream`(`aiClassifyStream` → `classifyRequest` · `normalizeClassified`): 보낸 키워드만 받고(지어낸 것은 버림), 답이 빠진 키워드는 `missing`으로 돌려줘 한 번 더 보낸다. 3개 동시, 묶음 = 남은 수 ÷ 3 (60~200, 대화형 120까지). 검색량은 요청문에 넣지 않는다. ④ `hopSeeds`: 이번에 핵심으로 들어온 키워드 중 검색량 큰 15자 이하 8개로 다시 모아(sugN 0) 앞에서 모은 것은 빼고 `poolMax/2`까지 분류. ⑤ `gaps`: 직접 입력은 의도별 3개 미만, 대화형은 타깃×의도별 2개 미만인 칸만 `/api/ai/generate-stream`에 `gap`으로 보낸다(`generateRequest` · `personaGenerateRequest`의 빈 의도 문구, 개수 채우기 문구 없음). 받은 표현은 `/api/volumes`로 확인해 `belowCut`이면 버린다.
- 표 키워드: `via:'data'`(분류, `fit` core/adjacent) · `via:'gap'`(AI 새 표현). 직접 입력은 기존 모양(`source` 검색데이터/자동완성), 대화형은 `toItem`이 `tail` · `seed`(찾은 씨앗) · `personas` · `discovery`(조건 단정 표현은 hold, 브리프 제외 의도는 exclude)를 채워 기존 페르소나 표와 같은 모양. 새 키워드는 끝에 핵심 → 주변 → AI 새 표현, 그 안에서 검색량 큰 순. `fitChip` · AI 분류 필터(`AI.fitFilter`, `fitOf`) · 엑셀 '실제 데이터 우선 분류' 열.
- 탭 저장: `dataSeen`(분류한 키워드, 3,000개까지, [이어서 더 생성]이 건너뜀) · `dataHops`(넓히기에 쓴 씨앗) · `dataRuns`(최근 5번: 모은 수 · 거른 이유별 수 · 분류 결과 · 넓히기 · 빈칸 · AI 호출 수 · 시간).
- 대화형 브리프는 `shortSeeds`로 상품 이름 · 참고 키워드 · 씨앗끼리 겹치는 앞부분(4자 이상)을 씨앗 앞에 더한다 (긴 씨앗은 키워드 도구가 자기 자신만 돌려줌).
- 교체 확인 · 실패/중지 때 기존 결과 유지 · 의견 반영(더 찾기는 `dataSeen` 유지, 다시 만들기는 처음부터 분류)은 기존 흐름과 같다. 첫 분류 결과가 들어올 때 한 번만 기존 결과를 바꾼다(`onFirst`). 자동 재검증을 켜 둔 탭은 새 키워드를 이어서 재검증한다.

### 숫자 통일 · 정리 (C)

- `public/vol.js` (`window.Vol`): `known(r)`(PC · 모바일 값 또는 '<10' 표시가 둘 다 있음), `lo(r)`(아래쪽 값, '<10' = 0, 서버가 5로 준 값도 0으로), `label` · `html(r, na)`(합계 · "100~109" · "<20"), `out(r)`(내려받기: 범위면 글자, 아니면 숫자). index.html `<head>`에서 먼저 불러온다. 서버 `mapAd`의 `total`(5 계산)은 포화 지수 · 등급 계산에만 남는다.
- 순위 추적 `kickPos`: 누락·오류가 남은 키워드·기기는 `posTry` 기준 10분 뒤 다시 받고 전체 예상치는 6시간 유효다. 묶음/단일 모두 명시된 순위와 요청 키로만 대조하며 순서만 믿지 않는다. 규칙 변경 이전 예상치 캐시는 쓰지 않는다(실제 입찰 기록 파일은 유지).
- 저장 공간: index.html `pushHist` · google.js `addHist`는 `setItem` 실패를 삼키고, ai.js `persist`는 실패할 때마다(1분 간격) 토스트.
- 임베딩: `embLoad`는 `Buffer`의 `byteOffset`/`byteLength`로 잘라 읽고 길이가 `EMB_DIM * 4`가 아닌 값은 버린다(공용 버퍼 전체가 읽히던 버그). 저장도 같은 범위로. ai.js의 호출처 없던 `semanticCheck` · `groupKeywords`는 지웠다(서버 `/api/ai/embed-near` · `/api/ai/group`은 남김).
- 설정: settings.js 숫자 칸은 빈 값이면 무시, `min`/`max`로 맞춤. index.html `SET_LOADED`(설정 창을 열 때 값)와 비교해 비운 키는 `null`로 보내 지우고(묻기), 새 키면 저장 뒤 `testSettings`.
- 입찰 검토 내역(bid.js): 목록은 localStorage `bidCases`(id · 이름 · 시각 · CPA)를 읽고, 없을 때만 IndexedDB `getAll`로 한 번 만든다. 저장 · 삭제 때 `touchMeta`로 같이 고친다.
- test.bat: `tests\*.mjs`를 모두 실행하고 실패한 파일 수를 센다.

### 화면 불편 정리 (B)

- 파워링크 분석기 `poll` → `refreshRunning`: 같은 분석이면 `/api/pl/job`만 다시 받아 `draw()`하고 `keepScroll`(표 · 조상 스크롤 · 문서 스크롤)로 되돌린다. 입력칸 · select에 포커스가 있으면 그 회차는 건너뛴다. `openJob`은 다른 분석을 열 때만 `S.page = 1`.
- 순위 추적 화면: `refresh` 실패가 두 번 이어지면(`S.down`) `statusHTML`이 "서버와 연결이 끊겼어요"를 돌려주고, `patch`가 상태 줄만 바꾼다.
- 순위 추적 서버: `focusDue`가 모든 추적의 만료된 집중 확인을 처리하고, `tick`은 시작할 때와 바퀴 안에서 키워드 하나마다 `focusDue`를 먼저 부른다(`focusing`으로 겹치지 않게). tracker.json · bids.json은 `writeSafe`(임시 파일 → rename, 윈도에서 잠기면 40ms 쉬고 두 번 더, 그래도 실패하면 기존 파일은 건드리지 않음). 설정 저장을 실패하면 이전 설정을 되돌리고 서버가 실패를 알린다.
- AI 생성기: `verify`는 생성에 이어 부른 경우가 아니면 `AI.busy`일 때 막고, `lockBrief`가 `aiVerify` · `aiVReset`도 잠근다. `beforeunload`: `AI.busy` · `B.busy` · `B.vbusy` · `C.busy`이면 `preventDefault`.
- 확인창(dialogs.js): `btnOf`(포커스된 `[data-v]` 버튼)로 Enter 처리, `trapTab`으로 Tab을 창 안에 가둠, `uiConfirm`은 `danger`면 [취소]에 먼저 포커스.
- 카피 `generate`: 예전 후보(`drop`)를 `existing` · 중복 검사에서 빼고 요청한 뒤, 새 후보가 1개 이상 붙으면 그때 아직 'cand'이고 고정 안 된 것만 지운다.

### 저장한 URL (urlbook.js · /api/url-book)

`public/urlbook.js`가 일반 화면의 URL 칸(`#plUrls` = multi · 브리프 = full · 카피·목업 = host · `[data-urlbook]`) 아래에 고르기 버튼을 붙인다. 값을 넣은 뒤 `input`/`change`로 화면의 기존 처리를 부른다. 일반 화면의 최근 목록은 `/api/pl/jobs`와 `/api/pl/track?lite=1&urls=1`에서 저장하지 않은 묶음 6개를 읽는다.

순위 추적 폼은 `mountTracker`로 최근 개별 URL 최대 8개와 이름을 붙인 공용 목록을 보여준다. 같은 두 조회 경로의 주소만 읽으며, 분석 작업의 키워드·기기·입찰가를 가져오지 않는다. 새 폼의 URL은 자동으로 채우지 않는다. 주소를 선택하면 공통·PC·모바일 중 지정한 칸에만 중복 없이 추가하고, URL 경로 및 쿼리의 대소문자와 쉼표를 유지한다.

서버 `urlBookOp`의 `register`는 이름과 HTTP(S) 주소를 검사하고 동일 이름이 있으면 새 등록을 거부한다. 이전 `save`·`rename`·`del`·`use` 규칙은 그대로이며, 두 화면은 같은 `data/url-book.json`을 쓴다. 즐겨찾기 등록으로 추적 설정을 저장하거나 순위 확인을 시작하지 않는다.

### Shift+클릭 범위 체크 (shiftcheck.js)

`public/shiftcheck.js`는 문서 전체에 클릭(캡처 단계)을 걸어, 체크박스를 누를 때마다 기준(같은 id 조상 · 줄 종류 · 칸 위치 · data-* 이름이 같은 목록)을 기억한다. Shift가 눌린 클릭이면(마우스 이벤트의 shiftKey 또는 키보드 Shift 상태) 누른 칸의 화면 처리가 끝난 뒤 기준과 사이 줄을 누른 칸과 같은 상태가 되도록 줄마다 `.click()`한다. 화면마다 원래 쓰던 onchange 처리를 그대로 타므로 표별 수정이 필요 없다. 중간에 표가 다시 그려지면 줄 키(체크박스와 줄의 data-* 값)로 새 줄을 찾는다. 대상: `tbody` 줄 체크박스, `.src-row`, `.cp-item`, `.pl-col-item`. 제외: 머리글, 표 안 `.sw` 스위치, disabled, 숨겨진 줄, `data-noshift`. Shift+마우스다운은 글자 드래그 선택을 막는다. 순위 추적 표는 체크마다 다시 그리던 것을 한 번으로 묶었다(`S.pickT`).

### AI 생성기: 사용자 의견

결과 위 'AI에게 의견 주기'(`#aiFbCard`)는 탭(`session.feedback`)에 `{text, liked, mode, result}`를 쌓는다. 생성 때 `feedback`(최근 8개)·`liked`(체크한 키워드 + 적합 확정, 최대 80개)를 `/api/ai/generate-stream`·탐색 계획에 보내고, `ai-persona.mjs`의 `feedbackLines`가 일반·대화형 요청문 모두에 '[사용자 의견]' 단계를 붙인다. 의견이 바뀌면 탐색 계획을 다시 세운다. 조건 재검증은 의견을 요청 사항(`extra`)으로 받는다. [다시 만들기]는 체크·적합 확정 키워드를 남기고 나머지만 교체한다.

### 키워드 입찰가 조정

- `public/bid.js` (`#bid`): TXT/XLSX·붙여넣기 대상과 RAW를 불러오고 범위·매칭 근거·직접 입력한 새 입찰가를 표시한다. 붙여넣기는 파일과 같은 TXT 파서로 읽고 성공한 경우에만 현재 대상을 교체한다. 입력 중이나 읽기 실패 시 기존 대상을 바꾸지 않는다. 파일과 새 조정 작업은 브라우저 메모리에서만 처리한다. 이전 입찰가 트래킹 탭과 프런트 로딩을 제거하되, 서버의 저장 파일과 이전 CPA 검토 IndexedDB는 건드리지 않는다.
- `bid-raw.mjs`: `/api/bid-raw/campaigns`, `/groups`, `/keywords`는 기존 API 설정으로 공식 GET만 호출한다. 파워링크(`WEB_SITE`) 캠페인, 캠페인 ID 기준 광고그룹, 광고그룹 ID 기준 키워드를 읽는다. 명시적인 페이지 크기·커서를 사용하고 계정 연결이나 범위가 바뀌거나 일부 페이지가 실패하면 결과를 쓰지 않는다. RAW는 서버 파일·캐시·GitHub에 저장하지 않는다.
- `public/bid-rules.js` (`BidMatch`): 키워드의 공백·영문 대소문자를 정리해 찾되 유사어는 사용하지 않는다. 명시한 광고그룹ID·키워드ID와 키워드가 모두 일치하는 경우만 허용한다. 여러 RAW 행, 중복 입력, 다른 값, 유효하지 않은 금액은 거른다. CSV 직전에 같은 원본으로 다시 1:1 매칭하며 API 원본이면 다시 조회한 그룹·키워드·현재 입찰가와도 맞춰 본다. 파일은 같은 원본 내 검증만 가능하다.
- `public/ko_edit_keyword_bid_template.csv`는 첨부와 바이트 단위로 동일한 공식 원본(538바이트, 6행). 7행부터 RAW에 있는 광고그룹ID·키워드ID·키워드와 숫자로 검증한 새 입찰가를 CP949·CRLF로 붙이고 10,000개 단위로 분할한다. 등록·ON/OFF·URL·제외검색어 양식과 혼용하지 않는다. 자동 업로드나 광고 설정 쓰기 호출은 없다.

#### 입찰가 트래킹 저장소

`bid-tracking.mjs`가 `/api/bid-tracking`에서 스냅샷 등록과 조회를 제공한다. UUID를 가진 기록을 프로젝트 `data/bid-tracking/`에 원자적으로 저장하며 브라우저 검토 내역과 GitHub 백업에서 분리된다. `public/bid-track-rules.js`는 보관된 데이터의 검증 및 비교 규칙을 유지한다. 이전 브라우저 화면 `public/bid-track.js`는 앱에서 불러오지 않고, 저장소와 별도 순위 추적에는 변화가 없다.

#### 시장·성과 진단

`bid-diagnosis.mjs`가 `/api/bid-diagnosis`에서 정확히 일치하는 광고 키워드 도구 데이터와 기기별 데이터랩 상대 지수를 받는다. 경쟁 관측치는 `data/bid-market/`의 해시 기반 키워드·날짜별 파일로 저장한다(GitHub 제외). 비교 기간 종료 7일 이내의 관측값과 실제 CPC가 함께 올랐을 때만 경쟁 심화 후보를 허용한다. `/api/bid-diagnosis/explain`은 5분짜리 티켓으로 제한된 수치만 설정된 모델에 보내며, 화면의 문구는 서버가 생성하고 AI는 승인된 후보 코드만 순서대로 반환한다. 이전 트래킹용 진단 UI `public/bid-diagnosis.js`는 앱에서 불러오지 않으며 새 조정기의 매칭 및 CSV에는 사용되지 않는다.

### 파워링크 결과 열 맞춤
`GET /api/pl/report-columns?id=`는 저장된 보고서에서 결과 작업의 선택 키워드와 연결되는 원본 헤더·셀만 반환한다. 헤더·키워드 기준으로 매칭하며 원본 파일·기간 비교·엑셀 출력에는 관여하지 않는다. 누락 셀은 생략하고 중복으로 확정할 수 없는 값은 `null`로 전달한다. 화면은 `plResultColumns.v1`에 열 ID·순서·표시만 저장한다. 설정은 결과 표와 분리된 네이티브 모달(`showModal`)에서 편집하며 저장할 때만 브라우저 설정을 갱신한다. 키워드 열은 고정이며, 보고서에 없는 열의 설정도 유지한다.
