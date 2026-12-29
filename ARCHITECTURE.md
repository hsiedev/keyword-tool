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
| 키워드 중복 검사 | `public/dedup.js`, `public/ai.js`, `/api/sources` | TXT·CSV·XLSX에서 열을 선택하고, 정규화·포함 관계·한 글자 차이를 옵션에 따라 검사한다. 어순만 다른 키워드는 빼지 않고 항상 '확인 필요'로 남긴다. 네이버 목록의 머리글·요약 줄은 `naver-export.js`로 비교·저장에서 뺀다(원본 파일은 그대로). 남긴 키워드를 내보내거나 대량 분석으로 보낸다. 기존 목록은 서버에도 저장할 수 있다. |
| 대량 분석 | `public/bulk.js`, `/api/bulk-stream`, `/api/bulk-history` | 파일·붙여넣기 → 공백 제거·대소문자 무시 중복 제거 → 회차별 조회 → 한 내역 탭에 합산. 검색량은 5개씩, 입찰가는 선택적으로 묶어서, 블로그는 선택적으로 키워드별 조회. 정렬·필터·AI 재검증, XLSX·CSV·TXT 내보내기를 제공한다. |
| 운영 원장 (2026-12-11) | `public/ledger.js` (`#ledgerView`), `ledger.mjs`, `/api/ledger/*` | 검색광고 API 조회(`bid-raw.mjs` 공용 조회 함수) 또는 광고다운로드 파일로 파워링크 캠페인·광고그룹·키워드 스냅샷을 만들고 키워드 ID별 원장에 반영한다. 그룹 기기 범위 지정, 검색·상태 필터·엑셀 받기·TSV 복사(`=`·`+`·`@`로 시작하는 값은 `'`를 붙임), 스냅샷 기록을 보여 준다. 기존 키워드 목록은 읽기만 한다. |
| Google 모드 | `public/google.js`, `google-core.mjs`, `/api/google/*` | Google·YouTube 자동완성, 비공식 Google Trends, 키워드 플래너·트렌드 CSV 가져오기. Google Ads API 연동이 아니고, 비공식 조회 실패 시 가져온 데이터를 활용한다. |
| AI 광고 카피 | `public/copy.js`, `copy-core.mjs`, `/api/copy/*`, `/api/copy-projects` | 경쟁 파워링크 문구를 참고해 카피 생성·다시 쓰기·재검증을 실행한다. 글자 수 등은 공용 `public/copy-spec.js`가 실제 계산한다. 프로젝트를 저장하고 목업으로 보낼 수 있다. |
| 광고 목업 | `public/admock.js`, `copy-core.mjs`, `/api/ad-mock` | 광고 유형별 템플릿과 확장소재를 조합해 PC/모바일 예시를 PNG/HTML로 저장한다. 신제품검색광고는 모바일 이미지 1/3장 및 동영상 정지 화면을 지원한다. 목업 홈의 `?overview=1`은 기존 캠페인의 그룹 요약만 읽고 소재와 이미지는 편집 시 로드한다. 광고 집행 기능은 아니다. |
| 화면·설정·검증 | `layout.js`, `settings.js`, `settings-defaults.mjs`, `/api/settings-boot.js`, `/api/settings`, `/api/config`, `/api/test` | 모드·상단 작업 헤더·최근 검색·테마·`pushState`/`popstate` 뒤로가기 이동, UI/산식 규칙(11개 전체 메뉴의 `startView`/`hideButtons`), API 키 입력·연결 테스트, 서버 갱신 감지. 공용 DOM 안전 유틸은 `dom.js`. 공통 컴포넌트는 `dialogs.js`, `filters.js`, `review.js`, `tablecols.js`, `focus.js`, `sectionorder.js`, `toggles.js`. 엑셀 공용 구현은 `xlsx-lite.js`. |

### AI 대화형 브리프 · 페르소나 발굴 계약

- `public/ai-brief.js`는 공용 입력 정규화·진행 상태·결과 수치 분류. `public/ai-brief-ui.js`와 `ai-brief.css`는 질문·검토 UI. `aiSessions`의 탭별 `form.briefV1`과 입력 모드에 저장하며, 새 탭만 대화형 기본, 예전 탭은 직접 입력을 유지한다. 새 대화형 작업만 적응형 상태를 사용한다. `adaptive`에 주제·분야별 초안을 저장한다. `forRequest`는 다른 초안과 비활성 조건을 제외하고, `payload`는 현재 질문별 답변·미정 상태를 구조화한다. 작성 중 자동 외부 요청은 없다. 일반 분야의 `/api/ai/brief-questions`는 명시적 버튼으로 주제만 선택 Gemini 모델에 전송하며, 웹 조사/모델 대체 없이 질문만 반환한다.
- `ai-persona.mjs`가 타깃·시드 구조와 모델 입출력을 구성한다. `/api/ai/persona-plan-stream` → `/api/ai/persona-research-stream` → 기존 `/api/ai/generate-stream`의 구조화 분기. 지정 타깃은 보존, AI 타깃은 가설 표시, 후보는 공백 정규화 후 합치고 복수 태그를 연결한다. 새 후보 수신 전 기존 결과는 교체하지 않는다. 직접 입력 분기와 단일 분석은 기존 처리 유지.
- 네이버 관측어 출처는 실제 조회에 정확히 일치할 때만 붙인다. 대화형·직접 입력 모두 같은 `/api/volumes`와 검색량 판독 규칙을 사용한다. AI는 수치를 생성하지 않는다. 소량·미조회·낮은 검색량, 보류·제외는 구분하고 자동 집행·업로드는 없다. XLSX는 기존 열 뒤에 메타데이터를 붙이고 TXT는 키워드만 내보낸다.

### 수치 해석

- 검색광고 `/keywordstool` → `server.mjs`의 공통 파서: 0을 포함한 정확한 정수, 10 미만 범위(기기별 `pcLow/moLow`), 누락(null)을 구별한다. 합계는 양쪽 확정값이 있을 때만 숫자다. 미반환·오류·미설정을 분리하고, 새 관측값 캐시 키는 예전 0·5 치환 캐시를 대신 읽지 않는다.
- `public/vol.js`가 표시·필터·합계·엑셀/CSV의 공통 규칙을 제공한다. 미확인 합계는 숫자 칸이 비고 상태가 남는다. 유효한 범위 전부가 필터 조건을 만족해야 통과한다. AI 검증의 최소 검색량 자동 제외는 상한이 기준 미만일 때만 고려하고, 기존 판정 이력은 다시 쓰지 않는다.
- 데이터랩은 상대지수다. API에서 빠진 월·일은 null, 실제 0은 0이며 차트와 비교 조회에서 선을 끊어 보여준다. 비교는 상대지수가 기본이다. 양수 확정 검색량과 누락 없는 기준 기간이 있는 키워드에만 검색량 추정을 제공한다. 누락 기간이 있으면 월·요일 비중을 산정하지 않는다. 성별·연령 절대 비중은 제공하지 않는다.
- `public/ime.js`는 한글 조합 중 Enter가 검색·저장 요청을 보내지 않게 한다. 키워드 도구는 같은 조회 결과에서 표·요약만 바꾸고 필터 입력 DOM을 유지한다. 입력 중간·확정·다음 Enter 순서와 실제 0·미반환·소량·오류·미설정을 격리 응답으로 검증한다.
- 포화·등급·상업성·이슈성은 분석기의 판단 지표다. AI 판정은 근거와 실행 이력을 볼 수 있지만 광고 심사·실제 성과를 보장하지 않는다.

### 대량 분석의 분할·복구 계약

- 입력 전체를 한 탭에 보존한다. 브라우저가 최대 1,000개씩 순차 요청하며, 서버의 요청당 1,000개 제한은 유지한다. 예: 2,500개 → 1,000 + 1,000 + 500.
- 회차의 `done`과 처리 건수가 검증되면 진행 위치와 결과를 로컬 내역에 저장한다. 저장한 후에만 다음 회차에 진입한다. 전체 진행률은 회차 크기와 현재 단계 기준으로 표시한다.
- `중지` 또는 연결 끊김 후 해당 내역에서 `이어하기`를 누르면 마지막 완료 회차 다음부터 처리한다. 현재 회차 중간까지 받은 값은 중지 시 볼 수 있으나, 이어할 때는 미완료 회차를 다시 조회한다. 옵션은 처음 시작한 값 그대로 사용한다. 서버가 키워드별 조회 실패로 반환한 행은 별도 표시되며 자동 재시도 대상이 아니다.
- 브라우저가 회차를 시작하므로 탭을 닫으면 백그라운드로 계속 실행되지 않는다. 다시 열면 마지막 저장 지점부터 이어갈 수 있다. 내역 전체를 JSON으로 저장하므로 대형 결과는 서버 공통 25MB 요청 제한의 영향을 받는다.

### 공용 키워드 키 · 목록 정리 계약 (2026-12-11)

- `public/kw-key.js`(화면·서버 공용): `k1` = NFC + 띄어쓰기·보이지 않는 문자 제거 + 소문자. 같은 키워드 판단·매칭은 모두 K1을 쓴다. `k1u`는 예전부터 대문자로 저장된 키(서버 `normKw`)와 맞추는 호환용이다. 기호·동의어까지 무시하는 K2는 '확인 필요' 판단 보조로만 쓰고 자동 제외에는 쓰지 않는다.
- `public/naver-export.js`: 네이버에서 복사·내려받은 목록의 머리글('키워드')과 요약 줄('키워드 122개 결과', 합계 등)을 `cleanKeywords`로 빼고 밴 줄을 돌려준다. `source-catalog.mjs`(저장), `dedup.js`(비교·내려받기), `bid-rules.js`(RAW 요약 줄), 운영 원장의 참고 목록이 같이 쓴다. 저장된 원본 파일은 바꾸지 않는다.
- `public/session-merge.js`: AI 생성기 탭(`aiSessions`) 저장 직전에 저장소와 합친다. 다른 창에서만 만들거나 바꾼·지운 탭은 받아들이고, 두 창이 같은 탭을 다르게 바꿨거나 이 창에서 작업·입력 중이거나 보고 있는 탭은 이 창 내용을 남기고 알린다. ID 없는 예전 탭은 합치지 않고 그대로 둔다. 저장 형식은 그대로다.
- `bid-review.mjs`의 `mapPositionBids`: 순위별 평균 입찰가 응답을 요청 키워드에 K1로만 붙인다(배열 순서로 짐작하지 않고, 키워드를 하나만 요청했을 때만 키워드가 빠진 응답을 허용). 순위는 1~N 정수, 입찰가는 양의 정수만 쓰고 같은 키워드·순위에 다른 값이 오면 둘 다 버린다. 빈 순위는 0이 아닌 빈 값이고 PC·모바일이 모두 비면 캐시하지 않는다. `server.mjs`의 키워드 분석과 대량 분석에서 사용한다.
- 회귀 테스트: `node tests/phase0-keys.mjs`.

### 운영 원장 계약 (2026-12-11)

- **흐름**: API나 파일로 스냅샷을 받고, 그룹 기기 범위와 키워드 현황을 조회하거나 내보낸다. 앱은 광고 계정에 쓰지 않는다.
- **API 스냅샷**(`ledger.mjs` `fetchAccountSnapshot`): `bid-raw.mjs`의 `createAccountReader`로 파워링크(`WEB_SITE`) 캠페인 → 광고그룹 → 키워드를 1,000개씩 페이지를 넘겨 읽는다. 매 페이지 계정을 확인하고, 하나라도 실패하거나 조회 중 계정이 바뀌면 그 스냅샷을 버리고 이전 것을 둔다. 필드는 `snapshotGroupRow`·`snapshotKeywordRow`가 공식 모델에 있는 값만 정리하고 없으면 '모름'으로 둔다. 서버 작업은 하나만 실행하고(`/api/ledger/job`·`/stop`), 실행 중에는 `/api/restart`를 막는다.
- **파일 스냅샷**(`snapshotFromFile`): 화면이 `XlsxLite`와 `BidMatch.inspectRaw`로 광고다운로드 파일을 읽어 행을 보낸다. 한 행이라도 광고그룹ID·키워드ID·키워드가 이상하거나 키워드ID가 겹치면 전체를 거부한다. 파일에 있는 광고그룹만 갱신하고 나머지 그룹은 그대로 둔다. 파일의 그룹이 API 원장에 하나도 없으면 다른 계정 파일로 보고 409(`code:'foreign'`)를 돌려주고, 사용자가 확인해야만 `force`로 가져온다.
- **원장 반영**(`applySnapshot`): 키워드 ID마다 스냅샷에서 다시 만들 수 있는 현재 정보와 앱이 붙인 정보(그룹 기기 범위)를 나눠 저장한다. 사라진 키워드·그룹은 지우지 않고 `goneAt`을 남긴다. 그룹 기기 범위는 사용자가 정한 값 > API 타게팅(`PC_MOBILE_TARGET`) > 미지정 순이다. 원장 `version`이 다르면 기기 범위 저장을 거부(409)한다.
- **서버 다시 시작 전**: 운영 원장의 응답 판독이 JSON이 아닌 404를 재시작 안내로 바꾼다.
- **한계**: 기기 타게팅을 알 수 없으면 미지정으로 표시한다.
- **검증**: `node tests/phase1-ledger.mjs` (T1-1 부분 실패, T1-2 계정 변경, T1-3 1,000개 페이징, 파일 스냅샷·다른 계정 파일·보관 기간·기기 범위 버전·HTTP·화면 연결·예전 서버 안내).

### 독립 순위 추적

`public/rank-track-view.js`가 `public/pl-track.js`의 화면을 열고, 서버는 `/api/pl/track*`와 별도 검색 보호 주소만 실행한다. `powerlink-rank.mjs`는 공개 광고 목록에서 소재 ID 또는 URL 기준으로 순위를 확인한다. 광고 클릭이나 캡처, 분석 작업 API는 없다. 추적 자료, RAW, 기록은 이전과 같이 `data/powerlink/track/`에서 읽으며 GitHub 코드 백업에는 올리지 않는다. `tests/rank-*.mjs`와 `tests/search-protection.mjs`는 실제 계정 없이 확인한다.

- **새 탭에서 추적**: 소재 기준과 RAW를 저장한 기존 추적 탭을 그룹으로 재사용한다. `POST /api/pl/track/quick-start`는 서버의 기기별 그룹·소재·RAW와 버전을 검증해 입력 키워드만 새 추적에 넣는다. 그룹이 여러 개이거나 선택한 기기에서 키워드를 검증할 수 없으면 만들지 않는다. 그룹 ID 없는 키워드 ID 자료는 저장한 수동 소재 ID만 쓰며 광고그룹 소속을 추정하지 않는다. 새 추적은 동일한 RAW 스냅샷의 독립 보관 경로를 가진다(불변 원본을 하드링크, 미지원 시 복사). 원본 그룹 갱신은 이후에 시작하는 추적에만 적용한다. 기존 추적의 상태와 기록, 공통 검색 보호는 유지한다. 키워드가 비어 있는 새 그룹 또는 기존 그룹은 `groupOnly`로 저장할 수 있다. 소재와 보관 RAW, 기기별 그룹을 검증하되 추적은 실행하지 않고 기존 추적 키워드를 그룹 저장으로 지울 수 없다.
- **전체 화면**: `rank-track-view.js`가 브라우저 전체 화면(미지원 시 앱 안 전체 화면)과 순위 추적 전용 레이아웃을 전환한다. 기존 화면을 다시 마운트하거나 추적 API를 호출하지 않는다. 이 모드를 나가거나 다른 메뉴로 이동하면 원래 화면을 복원한다. 문서 단위 전체 화면을 사용해 별도로 붙는 찾기, 확인창과 공식 평균 순위 보고서도 유지한다.
- **모바일 광고 순위 확인**: 페이지 수 상한 없이 광고를 찾거나 이어지는 순위가 네이버가 표시한 전체 광고 수에 도달할 때까지 읽는다. 전체 수, 순번, 다음 페이지 주소를 검증한다. 목록이 중복되거나 끊기면 미노출로 기록하지 않는다. 요청 간격, 검색 보호, 취소는 유지한다.
- **추적 기록 내려받기**: `GET /api/pl/track/report`는 현재 추적 표의 행을 선택한 추적 및 기기 범위에 맞춰 읽기만 한다. 기기별 기준 입찰가와 현재 순위 상태를 사용하고, 확인되지 않은 순위를 과거 순위로 대체하지 않는다. `track-report.mjs`가 기존 제목, KST 생성 시각, 세 열을 동일하게 엑셀과 TXT로 낸다. 기기가 여러 개면 시트 또는 TXT 구역을 분리한다. 종전 출력별 조회는 없앴지만 RAW, 관측 저널, 입찰 이력은 그대로 보존한다.
- **입찰가 CSV 초안**: `bidGroupId`는 선택형 내보내기 보조값으로, 추적 기준과 분리한다. `/api/pl/track/bid-draft`는 저장된 기기별 매핑 또는 그룹의 검증된 RAW만 읽어 키워드 ID를 중복 제거한다. 광고그룹은 확인된 값을 우선하며 직접 입력값이 검증된 그룹과 충돌하면 보조값을 쓰지 않는다. 미리보기 버전과 내려받는 범위를 대조하며, 네이버 CP949 원본 1~6행을 그대로 붙이고 10,000행씩 분리해 변경 입찰가를 비워 둔다. 서버가 광고 계정에 제출하지 않는다. 기존 URL 추적처럼 키워드 ID를 저장하지 않은 데이터에서는 추정하지 않는다.
- **추적 키워드 빠른 편집**: 저장된 RAW의 검색 및 페이지 목록을 기기와 그룹 기준으로 검증한다. 추가는 이번 입력만 검증하고 기존 항목을 수정하지 않는다. 선택 제거는 같은 키워드의 모든 기기에 반영하고 마지막 키워드에서 멈춘다. 제거한 이름과 RAW, 순위·입찰 파일은 기존 기록으로 보존한다.

## 4. 저장과 경계

| 위치 | 내용 |
|---|---|
| `config.json`, `cache.json` | API 설정·비밀키 / 조회 캐시. 둘 다 백업 제외. |
| `data/settings.json`, `data/existing-keywords.json` | 화면·규칙 / 기존 키워드 원본. `source-catalog.mjs`는 목록 ID 하나씩만 동기적으로 읽고 바꿔 오래된 화면이 전체 목록을 덮어쓰지 못하게 한다. |
| `data/bulk-history/`, `data/copy-projects/`, `data/ad-mock/` | 작업별 JSON과 목록 인덱스. 대량 분석의 체크포인트는 작업의 `info.resume`에 저장한다. 이전 내역은 이 필드가 없어도 읽을 수 있다. |
| `data/google/`, `data/emb-cache.json` | Google 수입 데이터 / 의미 유사도 벡터 캐시. |
| `data/server.log` | 서버 기록: 켜진 시각, 예상 못 한 오류(`uncaughtException` · `unhandledRejection` · 요청 처리 오류). 2MB 넘으면 `.1`로 넘김. GitHub 업로드 대상 아님. |
| `data/ledger/` (2026-12-11) | 운영 원장: `accounts.json`, `<계정키>.json`(원장), `snapshots/<계정키>/`(최근 20개·30일, 가장 최근 1개는 항상 보존), `<계정키>-events-YYYYMM.jsonl`(스냅샷과 기기 범위 변경 기록). 계정키는 계정 ID의 해시(`acc-…`, API 미설정이면 `file-default`)이고 파일에 계정 ID를 남기지 않는다. 임시 파일에 쓴 뒤 이름을 바꿔 저장한다. GitHub 업로드 대상 아님. |
| `data/url-book.json` | 저장한 URL 목록 `{items:[{id, name, urls[], at, usedAt}]}`. 모든 화면 공통, GitHub 업로드 대상 아님. |
| 브라우저 localStorage | 테마·모드·최근 검색·AI 키워드 세션 등. 브라우저 프로필이 다르면 동일하지 않다. |
| `github-sync.mjs`, `data/github*.json` | 파일 변경을 감시해 선택적 자동 백업. 소스·문서는 기본 대상, 기존 키워드·대량 내역은 선택 대상. 토큰·사용자 설정·기타 업무 데이터는 제외. 원격의 독립 변경과 원격에만 있는 파일을 보존한다. |

로컬 주소에서만 실행하고 서버의 Host·Origin(`Origin: null` 포함 차단) 검사로 다른 사이트의 요청을 막는다. 모든 응답에 `X-Content-Type-Options: nosniff`·`X-Frame-Options: DENY`·`Referrer-Policy: no-referrer`, HTML 응답에 `Content-Security-Policy`를 붙인다. 브라우저 공용 `public/dom.js`가 `esc`·`safeHref`·`safeImgUrl`을 제공하며, 외부 링크는 `http/https` 및 안전한 상대 경로만 허용한다. `server.mjs`의 파일 저장은 고유 임시 파일명을 쓰는 `writeAtomic`으로 통일하고, `/api/bulk-history`의 `vcOnly`·`metaOnly` 오류는 침묵하지 않고 404/500으로 반환한다. 초기 설정과 `MODEL_META`(AI 모델 기본·설명 단일 출처)는 동기 XHR 대신 `/api/settings-boot.js`로 전달한다. `ad-guard.mjs`는 검색광고 조회·추정 호출만 허용한다. 소스·문서에 키나 사용자 데이터를 넣지 않는다. `.gitignore`도 `data/settings.json`을 제외해 `github-sync.mjs` 정책과 일치한다.

`local-backup.mjs`의 `/api/local-backup`은 설정·기존 키워드 목록·현재 브라우저의 AI 탭을 버전과 함께 JSON으로 내보내고 병합 복원을 지원한다. 미리보기 이후 원본이 바뀌면 적용하지 않는다. 기존 ID와 사용자 설정을 덮어쓰지 않고, 인증정보·기타 작업 폴더는 제외한다.

## 5. 유지보수와 검증

1. 시작할 때 이 문서에서 기능의 화면, 서버, 데이터 계약을 찾는다. UI만 바뀌면 브라우저 새로고침, 서버 모듈 변경은 재시작이 필요하다.
2. 기능 추가·개선 시 같은 변경 묶음에서 이 문서의 해당 기능 행 및 데이터 흐름·한계·테스트 항목을 갱신한다. 사용자 조작이 바뀌면 README, 변경 기록은 CHANGELOG에도 반영한다.
3. 원본 설정·데이터를 건드리지 않는다. 코드만 세션 임시 복사본에 두고 `node tests/run.mjs`를 실행한다. 테스트는 외부 API를 가짜 응답으로 대체한다. 대량 회차는 `node tests/bulk-batches.mjs`로 검증한다.
4. 회귀 점검: API 키 없음/한도/부분 실패, 연속 검색 응답 역순, 파일 입력과 필터 내보내기 범위, 대량 중지·연결 종료·저장 실패·복구, 기존 JSON 호환, 백업 제외 파일. 키워드 키·입찰가 응답 매칭·목록 머리글은 `tests/phase0-keys.mjs`, 원장 스냅샷 검증은 `tests/phase1-ledger.mjs`.

### 화면 연결과 상태 표시

`layout.js`가 왼쪽 사이드바의 기능 탐색과 `#topTitle`, `#activeWork`와 공통 버튼(`resetBtn`, `themeBtn`, `setBtn`)를 동기화한다. 상단은 내역이나 별도 탭 목록을 저장하지 않는다. `sessionStorage.ktPos`의 화면별 스크롤 복원은 그대로 유지한다. `#activeWork`는 현재 화면 밖 대량 분석과 AI의 활성 또는 대량 이어하기 가능 상태만 집계하며, 기존 작업 화면으로 이동한다.

네이버 검색은 최신 요청만 반영하고 섹션 실패는 따로 재조회할 수 있어요. 대량 분석은 저장이 끝난 건수와 필터 파일 범위를 표시하고, 대량·AI 진행 중 다른 메뉴에서는 상단에 돌아가기 버튼이 나와요. 브라우저를 닫아도 작업이 계속된다는 뜻은 아니에요.

### 새 작업 제목

`public/work-title.js`가 제목 입력 UI와 60자 정리 규칙을 제공한다. 화면마다 기존 작업의 `name`·`custom`과 저장 흐름을 유지한다. 대량 분석은 새 초안에서 제목을 입력하고 분석 시작 시 저장하며, AI 키워드·카피는 기존 초안 저장을 사용한다. 광고 목업은 종류 선택 시 제목을 저장한다.

### 열 맞춤 설정 통일 (tablecols.js)

`tablecols.js`가 키워드 표(`TABLES`)와 `#bidTable`에 [열 맞춤 설정] 버튼을 [집중 피킹]과 같은 줄(`.fp-bar` 또는 고정 `.toolbar`)에 단다. 순서는 기존 `colOrder:<표>`, 숨김은 `colHide:<표>`(열 제목 라벨 목록)에 저장하고, 다시 그려질 때마다 `applyOrder` → `applyHide`(`.cw-hide`)로 적용한다. 창을 여는 동안은 `OVR`로 미리보기하고, 취소하면 저장값(없으면 처음 순서 `DEF`)으로 되돌린다. 키워드 열과 그 왼쪽은 고정. 머리글이 두 줄인 표(키워드 도구)는 칸 수가 맞지 않아 제외. 파워링크 결과 표는 보고서 원본 열을 다루는 자체 편집기(`pl.js`, `plResultColumns.v2`)를 같은 모양으로 쓴다.

### 빠른 이동 (quick.js)

`public/quick.js`는 화면 코드만 쓴다(서버 변경 없음). 통합 검색은 `window.__AI.AI.sessions`, `/api/bulk-history`, localStorage `kwHistory`·`ktHistory`·`kwStars`를 읽어 `__LAYOUT.go`, `__AI.openTab`, `__BULK.openSession`, `__KT_OPEN`으로 이동한다. 줄 바로가기는 표의 `td.kwc a[data-go|data-run]`이 있는 모든 표에 자동 적용된다(새 표도 이 구조를 따르면 됨). 사이드바 묶음은 layout.js `NAV_GROUP`·`NAV_NEW`.

### 서버 안정성 (server.mjs · start.bat)

요청 처리기는 `new URL(req.url)`과 `guard`를 try로 감싸 400/403으로 끝내고, 정적 파일은 `statSync().isFile()`과 `PUBLIC_DIR + path.sep` 접두사를 확인한 뒤 스트림 오류를 따로 받는다. `process.on('uncaughtException' | 'unhandledRejection')`은 `logErr`로 `data/server.log`에 쓰고 서버를 끄지 않는다. `writeAtomic`(임시 파일 → rename)으로 config.json · cache.json을 쓴다. 포트가 이미 쓰이면 종료 코드 3, [서버 다시 시작]은 99. start.bat은 0 · 3이 아니면 5초 뒤 다시 실행(20번까지). `SERVER_FILES`에 `ad-guard.mjs`도 넣어 고치면 다시 시작 띠가 뜬다.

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
- 저장 공간: index.html `pushHist` · google.js `addHist`는 `setItem` 실패를 삼키고, ai.js `persist`는 실패할 때마다(1분 간격) 토스트.
- 임베딩: `embLoad`는 `Buffer`의 `byteOffset`/`byteLength`로 잘라 읽고 길이가 `EMB_DIM * 4`가 아닌 값은 버린다(공용 버퍼 전체가 읽히던 버그). 저장도 같은 범위로. ai.js의 호출처 없던 `semanticCheck` · `groupKeywords`는 지웠다(서버 `/api/ai/embed-near` · `/api/ai/group`은 남김).
- 설정: settings.js 숫자 칸은 빈 값이면 무시, `min`/`max`로 맞춤. index.html `SET_LOADED`(설정 창을 열 때 값)와 비교해 비운 키는 `null`로 보내 지우고(묻기), 새 키면 저장 뒤 `testSettings`.
- 입찰 검토 내역(bid.js): 목록은 localStorage `bidCases`(id · 이름 · 시각 · CPA)를 읽고, 없을 때만 IndexedDB `getAll`로 한 번 만든다. 저장 · 삭제 때 `touchMeta`로 같이 고친다.
- test.bat: `tests\*.mjs`를 모두 실행하고 실패한 파일 수를 센다.

### 화면 불편 정리 (B)

- AI 생성기: `verify`는 생성에 이어 부른 경우가 아니면 `AI.busy`일 때 막고, `lockBrief`가 `aiVerify` · `aiVReset`도 잠근다. `beforeunload`: `AI.busy` · `B.busy` · `B.vbusy` · `C.busy`이면 `preventDefault`.
- 확인창(dialogs.js): `btnOf`(포커스된 `[data-v]` 버튼)로 Enter 처리, `trapTab`으로 Tab을 창 안에 가둠, `uiConfirm`은 `danger`면 [취소]에 먼저 포커스.
- 카피 `generate`: 예전 후보(`drop`)를 `existing` · 중복 검사에서 빼고 요청한 뒤, 새 후보가 1개 이상 붙으면 그때 아직 'cand'이고 고정 안 된 것만 지운다.

### 저장한 URL (urlbook.js, /api/url-book)

브리프, 카피, 목업이 `data/url-book.json`의 목록을 공유한다. 선택한 주소를 해당 입력 칸에 넣고 기존 `input`과 `change` 처리를 호출한다. 순위 추적은 같은 URL 목록에 접근하며 최근 주소는 추적 내역에서만 읽는다.

### Shift+클릭 범위 체크 (shiftcheck.js)

`public/shiftcheck.js`는 문서 전체에 클릭(캡처 단계)을 걸어, 체크박스를 누를 때마다 기준(같은 id 조상 · 줄 종류 · 칸 위치 · data-* 이름이 같은 목록)을 기억한다. Shift가 눌린 클릭이면(마우스 이벤트의 shiftKey 또는 키보드 Shift 상태) 누른 칸의 화면 처리가 끝난 뒤 기준과 사이 줄을 누른 칸과 같은 상태가 되도록 줄마다 `.click()`한다. 화면마다 원래 쓰던 onchange 처리를 그대로 타므로 표별 수정이 필요 없다. 중간에 표가 다시 그려지면 줄 키(체크박스와 줄의 data-* 값)로 새 줄을 찾는다. 대상: `tbody` 줄 체크박스, `.src-row`, `.cp-item`, `.pl-col-item`. 제외: 머리글, 표 안 `.sw` 스위치, disabled, 숨겨진 줄, `data-noshift`. Shift+마우스다운은 글자 드래그 선택을 막는다.

### AI 생성기: 사용자 의견

결과 위 'AI에게 의견 주기'(`#aiFbCard`)는 탭(`session.feedback`)에 `{text, liked, mode, result}`를 쌓는다. 생성 때 `feedback`(최근 8개)·`liked`(체크한 키워드 + 적합 확정, 최대 80개)를 `/api/ai/generate-stream`·탐색 계획에 보내고, `ai-persona.mjs`의 `feedbackLines`가 일반·대화형 요청문 모두에 '[사용자 의견]' 단계를 붙인다. 의견이 바뀌면 탐색 계획을 다시 세운다. 조건 재검증은 의견을 요청 사항(`extra`)으로 받는다. [다시 만들기]는 체크·적합 확정 키워드를 남기고 나머지만 교체한다.

### 공통 파일 드롭

- `public/file-drop.js`는 `index.html`에서 한 번 로드한다. 파일만 `[data-file-drop]`에서 받고 가장 가까운 영역의 파일 입력 하나에 연결한다. 팝업·설정·기기별 RAW·광고 목업 슬롯처럼 나중에 추가되는 입력도 같은 이벤트 경로를 쓴다.
- 드롭할 때 각 입력의 `accept`·`multiple` 및 비활성 여부를 검사한다. 폴더나 허용되지 않은 파일 하나라도 섞인 경우 전체를 거절한다. 유효한 파일만 기존 `input`/`change`에 전달하며, 화면별 파서와 저장 확인 절차는 그대로다. 칸 밖에 놓은 파일은 브라우저가 열지 않고, 텍스트·행 순서 끌기는 변경하지 않는다.
- `tests/file-drop.mjs`는 입력 영역의 등록, 기존 이벤트 연결, 복수/단일 제한, 비활성·확장자·폴더 거절을 점검한다. 이 기능은 별도의 업로드 API나 파일 저장소를 추가하지 않는다.

### 키워드 입찰가 조정

- `public/bid.js` (`#bid`): 대상·RAW 모두 XLSX/CSV/TSV/TXT를 파일 선택, 드롭, 파일 객체를 제공하는 붙여넣기로 읽는다. 텍스트와 엑셀에서 복사한 표도 별도로 읽는다. `XlsxLite.tableText`는 머리글로 구분자를 찾고, 엑셀은 읽을 수 있는 시트가 하나면 적용 후보로, 여럿이면 행 수와 함께 선택으로 표시한다. 다른 열의 수식은 키워드 읽기를 막지 않되, 식별자·입찰가 등 실제로 쓰는 수식 셀은 캐시 값을 신뢰하지 않는다. 정확한 요약 라벨과 비어 있는 상세 열을 확인해 제외하고 실제 행 번호를 보존한다. 파일은 브라우저 메모리에서만 처리한다. 읽기 실패나 교체 취소로 현재 검토나 새 입찰가를 잃지 않는다.
- 수동 광고그룹 ID는 RAW에 그룹 열이 전혀 없고 키워드·키워드 ID·기존 입찰가 머리글이 있는 형식만 허용한다. 이름으로 여러 캠페인/그룹이 식별되면 거절한다. 사용자가 한 그룹의 원본임을 확인해야 입력 ID를 해당 원본에 묶으며 다른 시트나 원본에는 넘기지 않는다. 원본에 그룹 열이 있으면 원본 값을 그대로 검증하고 빈 값이나 오류를 직접 입력으로 보완하지 않는다. 수동 지정은 네이버 소속 확인이 아니며, CSV 검증 전에 해당 ID와 제한을 다시 표시한다. 기존 트래킹 저장 파일, CPA 검토 DB 및 광고 계정은 변경하지 않는다.
- `bid-raw.mjs`: `/api/bid-raw/campaigns`, `/groups`, `/keywords`는 기존 API 설정으로 공식 GET만 호출한다. 파워링크(`WEB_SITE`) 캠페인, 캠페인 ID 기준 광고그룹, 광고그룹 ID 기준 키워드를 읽는다. 명시적인 페이지 크기·커서를 사용하고 계정 연결이나 범위가 바뀌거나 일부 페이지가 실패하면 결과를 쓰지 않는다. RAW는 서버 파일·캐시·GitHub에 저장하지 않는다.
- `public/bid-rules.js` (`BidMatch`): 키워드의 공백·영문 대소문자를 정리해 찾되 유사어는 사용하지 않는다. 명시한 광고그룹ID·키워드ID와 키워드가 모두 일치하는 경우만 허용한다. 여러 RAW 행, 중복 입력, 다른 값, 유효하지 않은 금액은 거른다. CSV 직전에 같은 원본으로 다시 1:1 매칭하며 API 원본이면 다시 조회한 그룹·키워드·현재 입찰가와도 맞춰 본다. 파일은 같은 원본 내 검증만 가능하다.
- `public/ko_edit_keyword_bid_template.csv`는 공식 원본(538바이트, 6행). 업로드용 CSV는 7행부터 RAW의 광고그룹ID·키워드ID·키워드와 검증한 새 입찰가를 CP949·CRLF로 붙이고 10,000개 단위로 분할한다. 검토 XLSX는 첨부한 `public/ko_add_keyword_template.csv`(713바이트, 6행)의 A~E열과 안내문을 사용한다. 새 입찰가 적용 가능 여부와 별개로 필터 범위의 모든 1:1 일치 행을 담는다. RAW 파일의 확인 가능한 PC·모바일 연결 URL만 C·D열에 원문으로 담고, 직접 정한 새 입찰가만 E열, 삭제 가능한 PC·모바일 3순위 평균 입찰가는 F·G열로 나눈다. 수정용 CSV에는 검토값을 넣지 않으며 광고 계정을 쓰는 호출은 없다.
- `bid-review.mjs`의 `/api/bid-review/position3`은 한 번에 최대 50개 키워드에 대해 읽기 전용 `/estimate/average-position-bid/keyword`만 PC·모바일별로 호출한다. 정확한 키워드·기기·순위 응답만 사용하고 중복·누락을 값으로 추정하지 않는다. 계정 기준은 RAW의 메모리 확인값과 공유하고 변경 시 혼합 결과를 폐기한다. 조회 중지·호출 한도에서는 남은 값을 미조회로 표시하며 성공한 참고값은 별도로 남긴다. 네이버 도움말(1339) 기준 최근 4주 평균이며 3위 보장/추천 입찰가가 아니다. 조회 결과는 저장하거나 GitHub에 보내지 않는다.

#### 입찰가 트래킹 저장소

`bid-tracking.mjs`가 `/api/bid-tracking`에서 스냅샷 등록과 조회를 제공한다. UUID를 가진 기록을 프로젝트 `data/bid-tracking/`에 원자적으로 저장하며 브라우저 검토 내역과 GitHub 백업에서 분리된다. `public/bid-track-rules.js`는 보관된 데이터의 검증 및 비교 규칙을 유지한다. 이전 브라우저 화면 `public/bid-track.js`는 2026-12-29에 제거했다(로컬 백업 보관).

#### 시장·성과 진단

`bid-diagnosis.mjs`가 `/api/bid-diagnosis`에서 정확히 일치하는 광고 키워드 도구 데이터와 기기별 데이터랩 상대 지수를 받는다. 경쟁 관측치는 `data/bid-market/`의 해시 기반 키워드·날짜별 파일로 저장한다(GitHub 제외). 비교 기간 종료 7일 이내의 관측값과 실제 CPC가 함께 올랐을 때만 경쟁 심화 후보를 허용한다. `/api/bid-diagnosis/explain`은 5분짜리 티켓으로 제한된 수치만 설정된 모델에 보내며, 화면의 문구는 서버가 생성하고 AI는 승인된 후보 코드만 순서대로 반환한다. 이전 트래킹용 진단 UI `public/bid-diagnosis.js`는 2026-12-29에 제거했다(로컬 백업 보관).

### 광고 목업: 기기별 노출 예시와 템플릿 보관

- `public/admock.js`의 `TPL`과 `public/pl-mock-registration.js`의 `EXT`가 입력 폼·검수·렌더링에 쓰인다. 2026-12 네이버 PC·모바일 통합검색 카드와 공식 제작 가이드의 규격을 분리해 적용했다. 파워링크 섹션은 PC 10/모바일 5개까지, 이미지형 서브링크와 파워링크 이미지는 서로 배타적인 예시를 제공한다. 전화·계산은 모바일 파워링크 이미지와 겹치지 않고 추가제목·추가설명은 단일형에만 적용한다.
- 파워링크는 광고그룹 `plChannel`과 소재별 `landing.pc/mo`, `pins`, `review`, 확장 URL·요일/시간·기간을 선택적으로 저장한다. 소재·확장 소재는 창을 열 때 복사하고 로컬 저장할 때만 원본에 합친다. 이전 `site/dispUrl/tags/favicon`은 보존하며, 기존 표시 URL을 연결 URL로 추정하지 않는다. `copy-core.mjs`는 원본 문서 키를 보존하므로 서버 마이그레이션은 불필요하다. 공통 카피 규격은 `copy-spec.js`에서 읽는다. [등록 화면의 확인·미확인 범위](POWERLINK-ADMOCK.md).
- `/api/copy/competitors`는 기존 PC 텍스트 파서를 그대로 사용한다. 모바일에서 명시적으로 켰을 때만 PC 문구를 모바일 틀에 넣는다. 광고 성과에 따른 선택·검색 사용자별 노출·실시간 서비스 연동은 재현하지 않는다.
- 브랜드검색 그룹의 `tpl`/`v`는 현재 소재, `tplDrafts`는 비활성 템플릿의 원문과 이미지를 가진다. 공통 홈링크·브랜드소식·고지값은 한 번만 저장한다. 예전 데이터는 열 때 누락된 새 옵션에 기본값만 적용하며 서버 마이그레이션은 없다. 동영상은 영상 파일을 저장하지 않고 정지 화면으로만 미리 본다.
- `copy-spec.js`의 `PL_PROMO_TYPES`는 파워링크 등록 목록용이며 기존 AI 카피 후보 범위와 분리한다. `admock.js`의 옵션별 SVG/CSS는 광고 미리보기·등록 창·PNG/HTML이 공유한다. 브랜드검색 `homeType`은 공통 선택값으로 저장하고, 숨긴 로고·브랜드명·슬로건과 이전 파워링크 홍보종류 원문은 보존한다. [표시 확인 범위와 출처](ADMOCK-DISPLAY.md).
- `previewClass()`는 모바일 라이트형 베이직에만 415px 예시 폭을 적용한다. 공개 모바일 통합검색에서 같은 메인타이틀의 415px 전체 표시와 375px 말줄임을 대조했다. 소재·검색 미리보기와 PNG/HTML이 같은 프레임을 쓰고, 14자 검사·저장 원문·다른 템플릿 폭은 그대로다.
- 활성 슬라이드·서브 탭·전환 이미지 선택은 브라우저 메모리에 두고 캠페인에는 저장하지 않는다. PNG와 HTML에는 현재 보이는 장면과 가로 스크롤 위치만 고정하고, 로컬 이미지 참조는 내보낼 때 파일 안에 포함한다.
- 신규 이미지는 원본 MB 검사 없이 브라우저에서 최대 1600px PNG/JPEG 미리보기로 변환한다. `mock-images.mjs`의 `/api/ad-mock/image`는 미리보기만 받아 `data/ad-mock/images/`에 내용 기준으로 중복 없이 저장한다. 광고그룹 및 비활성 템플릿은 참조를 저장하고, 그룹 삭제 시 공유 이미지 파일은 자동 삭제하지 않는다. 이전 Data URL은 그대로 읽고 내보낸다. 원본 픽셀 수와 파일 형식 검사는 유지하며, 공통 JSON 요청 한도는 높이지 않는다.
- 새 파워링크 광고그룹은 소재 없이 설정 화면을 열고, 소재 탭 사이를 이동할 때 입력 중인 비즈채널 양식을 다시 그리지 않는다.

### 검수 결과에서 사용할 범위

- 입찰가 조정: `BidMatch.assessExport`가 선택 행을 같은 RAW 범위에 다시 1:1 매칭한다. ID·기존 입찰가·입찰가 유형이 달라지거나 값이 잘못된 행은 별도 목록으로 반환하고, 명시적으로 확인한 뒤 통과 행만 수정 CSV를 만든다. 가져오기 전체 실패·양식 오류는 생략하지 않는다. 원래 검토값은 수정하지 않는다.
- 중복 검사의 유사 보류, 검색어 검토의 표본·근거 부족, AI·대량 분석의 적합 판정, AI 카피와 목업의 규격·표현을 각각 출력 범위로 거른다. 경고 행·원본·저장 내역을 삭제하지 않는다. 중복 검사에서 대량 분석으로 넘길 때 이미 입력한 초안과 1,000개 상한을 보호한다.
