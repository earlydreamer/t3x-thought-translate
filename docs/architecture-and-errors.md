# 아키텍처, 주요 불변식 및 오류 코드 표준

이 문서는 `t3x-thought-translate` 저장소의 모듈 구조, 보안·안정성 불변식, 예외 코드 규약을 정리한 개발자용 참고 문서입니다. 일반 사용자 안내는 루트 `README.md`에서 다룹니다.

## 1. 모듈 구조와 로드 순서

플러그인 웹 UI는 `t3code-extensions` 호스트 규약에 따라 `plugin.json`의 `entries.web`에 나열된 9개 스크립트를 순서대로 결합해 단일 `new Function("host", ...)` 스코프에서 평가합니다. 따라서 웹 모듈 간에는 ES module `import`/`export`를 쓰지 않으며 top-level 식별자가 겹치지 않게 관리합니다.

| 순서 | 파일 | 역할 |
| --- | --- | --- |
| 1 | `core.js` | 공통 순수 유틸리티 (`createCodedError`, `assertHttpUrl`, URL 정규화, 텍스트 분할, 언어 감지 26종) |
| 2 | `bergamot.js` | 오프라인 Mozilla Bergamot WASM 런타임·모델 다운로드, 2-슬롯 LRU Worker 풀, 영어 중역 파이프라인 |
| 3 | `wllama.js` | 오프라인 경량 GGUF LLM (`@wllama/wllama@4.0.0` WASM/WebGPU) 런타임 SHA-256 검증, OPFS 모델 캐시 관리, PLaMo 3 / Hy-MT3 스트리밍 추론 |
| 4 | `translators.js` | 설정 정규화, LRU 캐시, SSE 스트리밍, MyMemory·OpenAI 호환·Bergamot·wllama 어댑터, 스트림 세션 |
| 5 | `web/labels.js` | 한국어·영어 UI 라벨, 진단 메시지, `error.code` 기반 오류 문구 변환(`formatTranslationError`) |
| 6 | `web/dom.js` | 추론 버블 DOM 탐색, 비동기 확장 대기, 토큰 페인트 스로틀 |
| 7 | `web/result-ui.js` | 공용 번역 결과 박스 렌더러, 스냅샷 기억, 일반·단독 경로 번역/스트림 실행기 |
| 8 | `web/settings.js` | `Settings` React 컴포넌트 (마운트 가드 `mountedRef`, 모델 스캔, Bergamot·wllama 관리 UI) |
| 9 | `web.js` | `MutationObserver`, 자동 번역·요약 큐, 일반/단독/`live-work` 오케스트레이션, 언로드 정리 |

백엔드 `server.mjs`는 Node ESM으로 실행되며, 상단의 `// @sync-core:start` ~ `// @sync-core:end` 블록을 `scripts/sync-core.mjs`로 `core.js`와 동일하게 동기화합니다. `npm test` 실행 시 `node scripts/sync-core.mjs --check`가 자동으로 어긋남을 차단합니다.

## 2. 핵심 보안·안정성 불변식

1. **SSRF 및 URL 자격 증명 차단 (`core.js` · `server.mjs`)**: `assertHttpUrl()`은 `http:`/`https:` 외 프로토콜, `user:pass@host` 형태 자격 증명, 미지정·링크로컬 주소(`0.0.0.0`, `::`, `169.254.*`, `fe80::/10`)를 차단합니다. `server.mjs`는 `redirect: "error"`와 `readBoundedText()`(2 MB 상한)로 업스트림 응답을 제한합니다.
2. **fail-closed 무결성 검증 (`bergamot.js` · `wllama.js` · `installer/upstream.cjs`)**: CDN 런타임·모델·OpenCC 다운로드 시 Web Crypto SHA-256 검증을 강제하며 해시 계산이 불가능하거나 불일치하면 캐시하지 않고 거부합니다. `wllama.js` 또한 `@wllama/wllama@4.0.0` JS·WASM 런타임에 SHA-256을 강제하고, Hugging Face GGUF 파일은 커밋 SHA 고정 URL과 바이트 크기 검증으로 변조를 차단합니다. 설치기 또한 최신 릴리즈 태그 조회 실패 시 `main`으로 임의 폴백하지 않고 `ERR_UPSTREAM_TAG_NOT_FOUND`로 중단하며, 추출 전 ZIP Central Directory를 검사해 `..` 경로 순회·심볼릭 링크·크기 초과를 차단합니다.
3. **무동의 외부 폴백 금지 (`bergamot.js` · `wllama.js` · `translators.js`)**: 오프라인 Bergamot에서 미지원 언어 쌍을 만나면 `ERR_BERGAMOT_UNSUPPORTED_PAIR`를, 오프라인 wllama 모델에서 미지원 목표 언어를 만나면 `ERR_WLLAMA_UNSUPPORTED_LANG`을 반환하며, 사용자가 `fallbackEngine`을 명시적으로 설정한 경우에만 상위 어댑터가 2차 엔진을 시도합니다.
4. **동시성·캐시 플러시 직렬화 (`server.mjs` · `bergamot.js` · `wllama.js`)**: 디스크 캐시 쓰기는 `flushPromise`로 직렬화하고 `dispose()`가 완료를 대기해 종료 직전 파일 쓰기와 디렉터리 삭제가 겹치지 않게 합니다. Bergamot 워커 풀은 초기화 중이거나 요청 처리 중인 busy 슬롯을 LRU 축출 대상에서 제외합니다. wllama 엔진은 `acquireModelSlot`으로 동일 모델 최대 3슬롯 연속 배치(`n_parallel: 3`, `cont_batching: true`, `kv_unified: true`)를 허용하되, 모델 전환 시에는 in-flight 슬롯 드레인 후 언로드하며, 컨텍스트 초과(`Context size has been exceeded.`) 발생 시 공유 슬롯을 먼저 반납한 뒤 단독 슬롯(`exclusive`)에서 자동 재분할·재시도를 수행합니다.

## 3. 코드 주석·예외·로그 규약

- **주석·예외·기술 로그 언어**: 코드 주석, 내부 `throw` 메시지, 기술 로그는 영문(English)으로 작성합니다.
- **중요 지점 주석 병용**: 보안 경계, 동시성/락 순서, 비직관적 DOM 우회처럼 빠른 맥락 복원이 필요한 지점에는 영문 주석에 짧은 한국어 요약을 병용하고, 구조 설계·오류 규격은 본 문서로 분리해 관리합니다.
- **예외 작성 및 표현 계층 분리**: 내부 예외는 표준 예외 타입(`TypeError`, `RangeError`, `SyntaxError`, `Error`)과 `UPPER_SNAKE_CASE` `code`를 함께 반환합니다. 사용자에게 노출되는 UI(`web/labels.js` `formatTranslationError`) 및 CLI(`installer/manage.cjs` `formatCliError`) 표현 계층에서만 `error.code`를 기준으로 한국어/영어 안내 문구로 변환합니다.

## 4. 표준 예외 코드 레퍼런스

### 4.1 코어·URL·번역 엔진 (`core.js`, `bergamot.js`, `wllama.js`, `translators.js`, `server.mjs`)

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
| `ERR_CRYPTO_UNAVAILABLE` | `Error` | wllama 런타임 SHA-256 검증용 Web Crypto API 부재 |
| `ERR_INTEGRITY_MISMATCH` | `Error` | wllama 런타임 SHA-256 또는 GGUF 파일 바이트 크기 불일치 |
| `ERR_WLLAMA_UNSUPPORTED_LANG` | `RangeError` | 선택한 오프라인 GGUF 모델의 미지원 목표 언어 요청 |
| `ERR_WLLAMA_RUNTIME_LOAD` | `Error` | wllama WASM/ESM 런타임 로드 또는 초기화 실패 |
| `ERR_WLLAMA_DOWNLOAD_FAILED` | `Error` | 오프라인 GGUF 모델 다운로드 실패 |
| `ERR_WLLAMA_ABORTED` | `Error` | 사용자 요청에 의한 오프라인 GGUF 모델 다운로드 취소 |
| `ERR_WLLAMA_CONTEXT_EXCEEDED` | `RangeError` | 단독 슬롯 자동 재분할 재시도 후에도 오프라인 GGUF 컨텍스트 한도 초과 |
| `ERR_WLLAMA_INFERENCE_FAILED` | `Error` | wllama 모델 로드 또는 추론 실행 실패 |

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
