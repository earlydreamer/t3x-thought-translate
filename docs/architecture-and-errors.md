# 아키텍처, 주요 불변식 및 오류 코드 표준

이 문서는 `t3x-thought-translate` 저장소의 모듈 구조, 보안·안정성 불변식, 예외 코드 규약을 정리한 개발자용 참고 문서입니다. 일반 사용자 안내는 루트 `README.md`에서 다룹니다.

## 1. 모듈 구조와 로드 순서

플러그인 웹 UI는 `t3code-extensions` 호스트 규약에 따라 `plugin.json`의 `entries.web`에 나열된 8개 스크립트를 순서대로 결합해 단일 `new Function("host", ...)` 스코프에서 평가합니다. 따라서 웹 모듈 간에는 ES module `import`/`export`를 쓰지 않으며 top-level 식별자가 겹치지 않게 관리합니다.

| 순서 | 파일 | 역할 |
| --- | --- | --- |
| 1 | `core.js` | 공통 순수 유틸리티 (`createCodedError`, `assertHttpUrl`, URL 정규화, 텍스트 분할, 언어 감지 26종) |
| 2 | `bergamot.js` | 오프라인 Mozilla Bergamot WASM 런타임·모델 다운로드, 2-슬롯 LRU Worker 풀, 영어 중역 파이프라인 |
| 3 | `translators.js` | 설정 정규화, LRU 캐시, SSE 스트리밍, MyMemory·OpenAI 호환·Bergamot 어댑터, 병렬 스트림 세션·슬롯 프로브 |
| 4 | `web/labels.js` | 한국어·영어 UI 라벨, 진단 메시지, `error.code` 기반 오류 문구 변환(`formatTranslationError`) |
| 5 | `web/dom.js` | 추론 버블 DOM 탐색, 비동기 확장 대기, 토큰 페인트 스로틀 |
| 6 | `web/result-ui.js` | 공용 번역 결과 박스 렌더러, 스냅샷 기억, 일반·단독 경로 번역/스트림 실행기 |
| 7 | `web/settings.js` | `Settings` React 컴포넌트 (마운트 가드 `mountedRef`, 모델·슬롯 스캔, 동시 번역 슬롯 자동/수동 토글, 추천 경량 모델 관리, Bergamot UI) |
| 8 | `web.js` | `MutationObserver`, 동적 동시성 번역·요약 큐, 일반/단독/`live-work` 병렬 피드 오케스트레이션, 언로드 정리 |

백엔드 `server.mjs`는 Node ESM으로 실행되며, 상단의 `// @sync-core:start` ~ `// @sync-core:end` 블록을 `scripts/sync-core.mjs`로 `core.js`와 동일하게 동기화합니다. `npm test` 실행 시 `node scripts/sync-core.mjs --check`가 자동으로 어긋남을 차단합니다.

## 2. 핵심 보안·안정성 불변식

1. **SSRF·URL 자격 증명 차단 및 단일 공유 데드라인 (`core.js` · `server.mjs` · `translators.js`)**: `assertHttpUrl()` 및 `isBlockedAddressHost()`는 `http:`/`https:` 외 프로토콜, `user:pass@host` 형태 자격 증명, 다중 `%` IPv6 zone-ID를 제거한 뒤 `0.0.0.0/8`, `::`, `169.254.*`, `fe80::/10`, `fd00:ec2::254`, IPv4-mapped(`::ffff:*`), IPv4-translated(`::ffff:0:*`), IPv4-compatible(`::a.b.c.d`/`::hhhh:hhhh`), NAT64(`64:ff9b::`/`64:ff9b::1`/`64:ff9b:1::`)를 차단합니다. `server.mjs`는 `redirect: "error"`와 `readBoundedText()`(2 MB 상한)로 업스트림 응답을 제한하며, `PROVIDERS["openai-compatible"]`과 직접 요청 경로(`translateWithOpenAiDirect`·`parseJsonResponse`)는 폴백 재시도와 응답 본문 읽기 전체에 단일 45초 데드라인(`deadlineAt`)을 공유해 만료 시 유예 없이 즉시 `TimeoutError`로 거부합니다. 브라우저 직접 스트림에서 CORS/403 차단된 오리진은 60초 TTL 동안 백엔드 RPC 경로로 우회합니다.
2. **fail-closed 무결성 검증 (`bergamot.js` · `installer/upstream.cjs`)**: CDN 런타임·모델·OpenCC 다운로드 시 Web Crypto SHA-256 검증을 강제하며 해시 계산이 불가능하거나 불일치하면 캐시하지 않고 거부합니다. 설치기 또한 최신 릴리즈 태그 조회 실패 시 `main`으로 임의 폴백하지 않고 `ERR_UPSTREAM_TAG_NOT_FOUND`로 중단하며, 추출 전 ZIP Central Directory를 검사해 `..` 경로 순회·심볼릭 링크·크기 초과를 차단합니다.
3. **무동의 외부 폴백 금지 (`bergamot.js` · `translators.js`)**: 오프라인 Bergamot에서 미지원 출발·도착 언어 쌍을 만나면 `ERR_BERGAMOT_UNSUPPORTED_PAIR`를 반환하며, 사용자가 `fallbackEngine`을 명시적으로 설정한 경우에만 상위 어댑터가 2차 엔진을 시도합니다.
4. **동시성·캐시 플러시 직렬화 (`server.mjs` · `bergamot.js`)**: 디스크 캐시 쓰기는 `flushPromise`로 직렬화하고 `dispose()`가 완료를 대기해 종료 직전 파일 쓰기와 디렉터리 삭제가 겹치지 않게 합니다. Bergamot 워커 풀은 초기화 중이거나 요청 처리 중인 busy 슬롯을 LRU 축출 대상에서 제외합니다.
5. **로컬 Ollama·LM Studio 관리 경계 (`core.js` · `server.mjs` · `translators.js`)**: `pullOllamaModel`·`deleteOllamaModel` RPC는 고정 루프백 주소(`http://127.0.0.1:11434`), `downloadLmStudioModel`·`getLmStudioDownloadStatus` RPC는 고정 루프백 주소(`http://127.0.0.1:1234`)와 추천 번역 모델 허용 목록(`RECOMMENDED_OLLAMA_MODELS`)에만 허용하며, `jobId`는 `.`·`..`를 명시 거부하고 `/^[A-Za-z0-9._:-]{1,128}$/` 패턴으로 경로 순회를 차단합니다. LM Studio 프로브는 `/api/v1/models` → `/api/v0/models` → `/v1/models` 순으로 폴백하며 임베딩·결정 모델(`type: "embedding"` / `"decision"`)을 제외합니다. OS 전역 환경변수(`OLLAMA_ORIGINS`) 수정이나 프로세스 자동 설치·재시작은 수행하지 않습니다.
6. **로컬 LLM 활성 슬롯 감지 및 무추측 동시성 제어 (`core.js` · `server.mjs` · `translators.js`)**: `detectLocalServerSlots` RPC 및 직접 프로브는 SSRF 가드(`assertHttpUrl`)를 통과한 `http`/`https` 엔드포인트에 대해 LM Studio `/api/v1/models`의 `loaded_instances[].config.parallel`, llama.cpp `/props` (`total_slots`)·`/slots` 배열 길이 순으로 명시적 슬롯 수를 조회합니다. LM Studio 0.4+가 미지원 경로(`/props`·`/slots`)에 HTTP 200과 JSON `{"error": ...}`를 반환하는 경우는 `error` 필드 검증으로 차단하며, Ollama 등 슬롯 API를 제공하지 않는 서버나 모델 미로드 상태에서는 `auto` 모드에서 임의로 슬롯 수를 추측·변경하지 않고 기본 직렬/보수적 큐로 동작합니다(LM Studio 미로드 상태나 짧은 첫 수동 번역 완료 후에는 백그라운드 재감지로 자동 연동). 서버에서 슬롯 수가 감지된 `auto` 모드(30초 TTL 만료 후에도 직전 감지 상한을 유지하며 백그라운드로 재갱신하는 stale-while-revalidate 적용) 또는 사용자가 `manual` 토글로 슬롯 수(`1..16`)를 지정한 경우 모두 해당 상한까지 단일 버블 분할 번역, 스트리밍 병렬 피드, 전역 세마포어를 적용하며 `createStreamSession`과 `executeTranslate`는 완료 순서와 무관하게 원문 순서대로 출력과 스냅샷을 재조립합니다.
7. **스트리밍 정합성·소유권·단일 DOM 추출 및 테스트 격리 (`translators.js` · `web/dom.js` · `web/result-ui.js` · `web.js` · `scripts/build-dist.mjs`)**: 원문 추출은 `replace`/`below` 모드와 무관하게 `extractTextFromHidden()` 단일 경로로 통일해 `TD`/`TH` 셀 단위 추출과 `<pre>` 보존을 유지합니다. T3 Code `0.1.18` 대응으로 `WorkLogLine` `beside` 중첩 토글(`getBubbleToggle`), `ActivityShimmerOverlay`(`.live-activity-focus`)·`[data-streaming]` 활성 감지, `TurnItemDetailStatus` 지연 로딩 플레이스홀더 필터, 11개 로케일 `Thought` 라벨과 프랑스어 `Réflexion` 동형 판별, `liveThoughtLine` 헤딩 전환 450ms 정착 flush, `chat.header` 슬롯(`apiVersion: 10`) 기반 팝아웃 `Document` 관찰 브릿지를 지원합니다. 직렬·병렬 스트리밍 `flush`는 공용 `splitFlushIncompleteBoundary()`로 닫힌 코드 펜스(`computeFencedCodeRanges`)를 잠그고 미완성 꼬리만 롤백(`flushedIncomplete`)해 중복 출력을 막으며, 로딩 표시와 중단·재시작 경합은 소유권 토큰(`loadingOwner`/`streamLoadingOwner`/`expandToken`, `releaseOwnedLoading`)과 세대 가드(`streamRunGen`/`sessionGen`/`runningPromise`)로 분리합니다. 배포 아카이브 빌드(`buildPluginDist`/`buildInstallerDist`)는 순수 Node `zlib` ZIP 빌더로 플랫폼 무관 POSIX `/` 경로 구분자를 강제해 Windows `Compress-Archive` 백슬래시 거부(`t3xUnzip`) 문제를 방지하며, `distDir` 인자를 지원해 `tests/installer.test.mjs`가 `os.tmpdir()` 격리 디렉터리에서만 실행됩니다.
8. **통합 용어 사전(TSV 정본·로컬 파일·단일 패스 복원) (`glossary/*` · `scripts/sync-core.mjs` · `core.js` · `bergamot.js` · `translators.js` · `server.mjs` · `web/settings.js`)**: 내장 프리셋의 정본은 저장소 `glossary/builtin-dnt.txt` · `glossary/builtin-core.tsv` · `glossary/builtin-llm.tsv`에 두고 `scripts/sync-core.mjs`(`--check` 포함)가 `core.js`(`@sync-glossary`)와 `server.mjs`(`@sync-core`)를 3중 동기화합니다. `ko`·`ja`·`zh-CN`·`zh-TW` 4개 언어는 Tier 1(공통 안전 177개)과 Tier 2(로컬 LLM 전용 +94개, 총 271개)로 분리되고 타 언어는 공통 DNT 36개를 적용합니다. 런타임 사용자 사전은 `host.storage`와 백엔드 고정 경로 `path.join(dataDir, "glossary.tsv")`(최대 128 KB, 원자적 쓰기 직렬화, `readCustomGlossaryFile` · `writeCustomGlossaryFile` · `openCustomGlossaryFile` RPC)로 양방향 연동됩니다. 오프라인 Bergamot은 `XCODE`/`XTERM` 단일 패스 복원 및 한국어 받침 조사 보정을 적용하고, 로컬/사설 LLM은 코드 펜스·백틱 제외 매칭 용어만 동적 주입하며 클라이언트·서버 캐시 키 모두 활성 사전 구성을 포함합니다.

## 3. 코드 주석·예외·로그 규약

- **주석·예외·기술 로그 언어**: 코드 주석, 내부 `throw` 메시지, 기술 로그는 영문(English)으로 작성합니다.
- **중요 지점 주석 병용**: 보안 경계, 동시성/락 순서, 비직관적 DOM 우회처럼 빠른 맥락 복원이 필요한 지점에는 영문 주석에 짧은 한국어 요약을 병용하고, 구조 설계·오류 규격은 본 문서로 분리해 관리합니다.
- **예외 작성 및 표현 계층 분리**: 내부 예외는 표준 예외 타입(`TypeError`, `RangeError`, `SyntaxError`, `Error`)과 `UPPER_SNAKE_CASE` `code`를 함께 반환합니다. 사용자에게 노출되는 UI(`web/labels.js` `formatTranslationError`) 및 CLI(`installer/manage.cjs` `formatCliError`) 표현 계층에서만 `error.code`를 기준으로 한국어/영어 안내 문구로 변환합니다.

## 4. 표준 예외 코드 레퍼런스

### 4.1 코어·URL·번역 엔진 (`core.js`, `bergamot.js`, `translators.js`, `server.mjs`)

| 코드 | 표준 타입 | 발생 조건 및 의미 |
| --- | --- | --- |
| `ERR_INVALID_ARG_VALUE` | `TypeError` | 빈 문자열 등 필수 URL/인자 누락 |
| `ERR_INVALID_ARG_TYPE` | `TypeError` | `fetchImpl` 등 필수 함수 인자 타입 불일치 |
| `ERR_INVALID_URL` | `TypeError` | URL 구문 파싱 실패 |
| `ERR_INVALID_URL_SCHEME` | `RangeError` | `http:`/`https:` 외 프로토콜 사용 |
| `ERR_URL_CREDENTIALS_FORBIDDEN` | `RangeError` | URL 내 사용자/비밀번호 자격 증명 포함 |
| `ERR_URL_HOST_FORBIDDEN` | `RangeError` | 링크로컬 또는 미지정 주소 접근 시도 |
| `ERR_MISSING_MODEL` | `TypeError` | `openai-compatible` 엔진에서 `model` 미입력 |
| `ERR_UNSUPPORTED_ENGINE` | `RangeError` | 등록되지 않은 번역 엔진 ID 요청 |
| `ERR_UNSUPPORTED_TARGET_LANG` | `RangeError` | 허용 목록(25개 언어) 외 `targetLang` 요청 |
| `ERR_INPUT_TOO_LARGE` | `RangeError` | 서버 번역 입력 길이 상한(`MAX_INPUT_CHARS`) 초과 |
| `ERR_RESPONSE_TOO_LARGE` | `RangeError` | 업스트림 JSON 응답 본문 크기 상한 초과 |
| `ERR_INVALID_JSON_RESPONSE` | `SyntaxError` | 업스트림 응답 JSON 파싱 실패 |
| `ERR_FETCH_UNAVAILABLE` | `Error` | 런타임에 `fetch` 구현 부재 |
| `ERR_TIMEOUT` | `Error` | 네트워크 또는 스트림 타임아웃 만료 |
| `ERR_MIXED_CONTENT` | `Error` | HTTPS/보안 컨텍스트에서 비-루프백 평문 HTTP 차단 |
| `ERR_NETWORK_UNREACHABLE` | `Error` | 로컬/원격 서버 오프라인 또는 브라우저 CORS 차단 |
| `ERR_UPSTREAM_HTTP` | `Error` | 업스트림 HTTP 4xx/5xx 실패 (`error.status` 포함) |
| `ERR_UPSTREAM_STATUS` | `Error` | MyMemory API JSON `responseStatus !== 200` |
| `ERR_MYMEMORY_QUOTA_EXCEEDED` | `Error` | MyMemory 일일 무료 할당량 소진 |
| `ERR_EMPTY_RESPONSE` | `Error` | 번역 API 또는 SSE 스트림이 빈 본문 반환 |
| `ERR_ENGINE_UNAVAILABLE` | `Error` | 현재 런타임에서 해당 엔진 어댑터 사용 불가 |
| `ERR_INVALID_SERVER_RESPONSE` | `Error` | `t3x-server` RPC 응답 객체 형식 불량 |
| `ALL_ENGINES_FAILED` | `Error` | 기본 엔진과 명시적 폴백 엔진 모두 실패 |
| `ERR_OLLAMA_UNSUPPORTED_MODEL` | `RangeError` | 추천 로컬 번역 모델 허용 목록(`RECOMMENDED_OLLAMA_MODELS`) 외 모델 요청 |
| `ERR_OLLAMA_PULL_FAILED` | `Error` | 로컬 Ollama `POST /api/pull` 응답에 오류 발생 |
| `ERR_OLLAMA_ABORTED` | `Error` | 사용자 취소 또는 언마운트로 인한 Ollama 모델 다운로드 중단 |
| `ERR_INVALID_PARAM` | `RangeError` | `jobId` 등 API 인자 형식 검증 실패 (`.`/`..` 거부 포함) |
| `ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED` | `Error` | LM Studio 0.4+ 네이티브 다운로드 API(`/api/v1/models/download`) 미지원(HTTP 404/405) |
| `ERR_LMSTUDIO_JOB_NOT_FOUND` | `Error` | LM Studio 다운로드 작업 ID 미발견(HTTP 404 — 재시작 또는 만료) |
| `ERR_LMSTUDIO_STATUS_FAILED` | `Error` | LM Studio 다운로드 상태 조회 중 HTTP/네트워크/타임아웃 실패 |
| `ERR_LMSTUDIO_DOWNLOAD_FAILED` | `Error` | LM Studio 모델 다운로드 실패·타임아웃·비정상 상태 또는 `job_id` 누락 |
| `ERR_LMSTUDIO_ABORTED` | `Error` | 사용자 취소 또는 언마운트로 인한 LM Studio 모델 다운로드 중단 |
| `ERR_GLOSSARY_FILE_TOO_LARGE` | `RangeError` | 로컬 사용자 사전 파일(`glossary.tsv`) 128 KB 크기 상한 초과 |
| `ERR_BERGAMOT_INVALID_MANIFEST` | `TypeError`/`RangeError` | Bergamot 모델 매니페스트 구조/SHA-256 형식 위반 |
| `ERR_BERGAMOT_UNSAFE_PATH` | `RangeError` | 모델 매니페스트 `part.path` 경로 규칙 위반 |
| `ERR_BERGAMOT_MANIFEST_TOO_LARGE` | `RangeError` | 모델 매니페스트 `totalBytes` 상한 초과 |
| `ERR_BERGAMOT_PAYLOAD_TOO_LARGE` | `RangeError` | 다운로드 바이트 스트림 64 MB 상한 초과 |
| `ERR_SHA256_UNAVAILABLE` | `Error` | `crypto.subtle` 미지원으로 무결성 검증 불가 |
| `ERR_SHA256_MISMATCH` | `Error` | 다운로드/조립 바이너리 SHA-256 불일치 |
| `ERR_BERGAMOT_DOWNLOAD_FAILED` | `Error` | 모든 jsDelivr 미러에서 다운로드 실패 |
| `ERR_BERGAMOT_MODEL_UNAVAILABLE` | `RangeError` | 요청 언어 쌍에 해당하는 오프라인 모델 부재 |
| `ERR_BERGAMOT_UNSUPPORTED_PAIR` | `RangeError` | 오프라인 피벗/직통 모두 미지원인 언어 쌍 |
| `ERR_WORKER_UNAVAILABLE` | `Error` | 런타임에 Web Worker 미지원 |
| `ERR_BERGAMOT_WORKER_NOT_RUNNING` | `Error` | 비활성 워커 슬롯에 요청 전달 시도 |
| `ERR_BERGAMOT_WORKER_TIMEOUT` | `Error` | Bergamot Worker 추론/초기화 타임아웃 |
| `ERR_BERGAMOT_WORKER_UNLOADED` | `Error` | 진행 중 워커 슬롯 언로드로 요청 취소 |
| `ERR_BERGAMOT_WORKER_ERROR` | `Error` | Worker 내부에서 전달된 실행 오류 |
| `ERR_BERGAMOT_WORKER_CRASHED` | `Error` | Worker 비정상 종료(`onerror`) |

### 4.2 Windows 설치기·업스트림 풀 (`installer/*.cjs`)

| 코드 | 표준 타입 | 발생 조건 및 의미 |
| --- | --- | --- |
| `ERR_CLI_MISSING_ARG` | `TypeError` | `--source`/`--upstream-ref`/`--upstream-dir` 값 누락 |
| `ERR_INVALID_SHA256` | `RangeError` | 64자리 16진 SHA-256 해시 형식 불일치 |
| `ERR_CLI_UNKNOWN_ARG` | `RangeError` | 지원하지 않는 CLI 옵션 전달 |
| `ERR_CLI_CONFLICTING_FLAGS` | `RangeError` | `--shared`와 `--isolated` 동시 사용 |
| `ERR_CLI_UNKNOWN_COMMAND` | `RangeError` | `install`/`uninstall`/`status`/`help` 외 명령 전달 |
| `ERR_INSTALLER_INVALID_LAYOUT` | `Error` | `plugin.json` 또는 `installer/manage.cjs` 루트 구조 미발견 |
| `ERR_INSTALLER_OFFICIAL_T3_NOT_FOUND` | `Error` | 공식 T3 Code (Beta) 설치 경로 미발견 |
| `ERR_INSTALLER_UNSAFE_REMOVE_TARGET` | `Error` | `t3-extensions.json` 마커 미검증 폴더 삭제 거부 |
| `ERR_INSTALLER_APP_LOCKED` | `Error` | 실행 중인 앱 파일 잠금으로 폴더 이동 실패 |
| `ERR_INSTALLER_MISSING_PLUGIN_DIR` | `Error` | 설치 패키지에 `plugin/` 페이로드 누락 |
| `ERR_INSTALLER_T3_VERSION_MISMATCH` | `Error` | 공식 T3 Code 버전과 업스트림 호스트 대상 `t3Version` 불일치 |
| `ERR_UPSTREAM_INVALID_REF` | `RangeError` | 허용되지 않는 Git 태그/브랜치 이름 형식 |
| `ERR_UPSTREAM_FETCH_UNAVAILABLE` | `Error` | Node `fetch` API 부재 |
| `ERR_UPSTREAM_TAG_NOT_FOUND` | `Error` | 업스트림 최신 릴리즈 태그 조회 실패 |
| `ERR_UPSTREAM_DISALLOWED_HOST` | `RangeError` | 허용 목록(`github.com` 등) 외 또는 비-HTTPS 아카이브 URL |
| `ERR_UPSTREAM_ARCHIVE_TOO_LARGE` | `RangeError` | 업스트림 ZIP 다운로드 크기 20 MB 상한 초과 |
| `ERR_UPSTREAM_HTTP` | `Error` | 업스트림 GitHub 아카이브 다운로드 HTTP 실패 |
| `ERR_UPSTREAM_SHA256_MISMATCH` | `Error` | 지정된 `--upstream-sha256` 기대치와 불일치 |
| `ERR_UPSTREAM_INVALID_DIR` | `Error` | 로컬 업스트림 디렉터리에 `package.json`/`install.cjs` 부재 |
| `ERR_ZIP_INVALID` | `SyntaxError` | EOCD/Central Directory 손상 또는 엔트리 수 불일치 |
| `ERR_ZIP_UNSUPPORTED_ZIP64` | `RangeError` | ZIP64 확장 아카이브 미지원 |
| `ERR_ZIP_TOO_MANY_ENTRIES` | `RangeError` | ZIP 엔트리 수 상한(2,000개) 초과 |
| `ERR_ZIP_UNCOMPRESSED_TOO_LARGE` | `RangeError` | 압축 해제 총량 50 MB 상한 초과 |
| `ERR_ZIP_PATH_TRAVERSAL` | `RangeError` | `..`, 절대경로, NUL 바이트 포함 위험 엔트리 감지 |
| `ERR_ZIP_SYMLINK_FORBIDDEN` | `RangeError` | Unix 심볼릭 링크 ZIP 엔트리 감지 |
| `ERR_SEED_ANCHOR_MISMATCH` | `Error` | 업스트림 `runtime` 앵커 불일치 (비엄격 모드에서는 경고 후 순정 설치 폴백) |
