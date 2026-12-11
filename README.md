# Thought Translate (`t3x-thought-translate`)

T3 Code의 `Thought` 추론 버블에 원클릭 번역 버튼, 선택적 자동 번역, 실험적 실시간 스트리밍 번역 기능을 추가하는 [`ZiHao256/t3code-extensions`](https://github.com/ZiHao256/t3code-extensions) 호환 플러그인입니다.

이 저장소는 **마켓플레이스 공식 배포를 기본**으로 하며, `t3code-extensions`가 아직 설치되어 있지 않은 Windows 사용자를 위해 업스트림 최신 버전을 자동으로 내려받아 설치하고 플러그인을 올려주는 **병행 원클릭 설치기**를 함께 제공합니다.

---

## 설치 방법

### 1. 확장 마켓플레이스 설치 (기본 / 권장 — macOS · Linux · Windows 공통)

이미 `T3 Code Extensions`를 사용 중이라면 별도 설치기 없이 공식 방식으로 바로 설치하고 앱 내 자동 업데이트를 받을 수 있습니다.

1. `T3 Code Extensions`에서 **Settings → Extensions → Browse**로 이동합니다.
2. **`Thought Translate`** 를 검색해 **Install**을 클릭하거나, GitHub 저장소 URL(`https://github.com/earlydreamer/t3x-thought-translate`)을 직접 입력해 설치합니다.
   - 오프라인/수동 설치가 필요하면 GitHub Release의 **`t3x-thought-translate-v*.zip`** 파일을 확장 설정 페이지에서 ZIP으로 가져올 수 있습니다.
3. 설치 후 `Thought` 버블 끝에 **`번역` / `원문`** 토글 버튼이 자동으로 나타납니다.

> **GitHub 마켓플레이스 노출 요건**: 이 저장소를 GitHub에 공개할 때 저장소 Topic에 `t3code-extension`을 추가하고 `v*` 태그로 Release를 발행하면 `T3 Code Extensions` 커뮤니티 마켓에 자동 노출됩니다.

---

### 2. 원클릭 설치기 (병행 배포 — Windows, `t3code-extensions` 미설치 사용자용)

`t3code-extensions`를 따로 설치하기 번거로운 경우 GitHub Release의 **`t3-thought-translate-installer-win-x64-v*.zip`** 을 사용합니다.

- 업스트림 `ZiHao256/t3code-extensions` 코드를 저장소에 복제(벤더링)하지 않고, 설치 실행 시 **공식 업스트림 최신 릴리즈를 직접 내려받아 그대로 설치**한 뒤 `Thought Translate` 플러그인을 자동 등록합니다.
- 공식 T3 Code 원본 파일은 수정하지 않으며, Node.js가 없어도 공식 T3 Code의 내장 Electron 런타임으로 동작합니다.

1. 실행 중인 공식 T3 Code를 종료합니다.
2. `t3-thought-translate-installer-win-x64-v*.zip` 압축을 풀고 **`Install.cmd`** 를 실행합니다.
   - 기본값(**공유 모드**, Enter): 기존 `~/.t3` 대화 기록·설정 유지
   - 독립 모드(`--isolated`): `%APPDATA%\t3-extensions-profile` 및 포트 `3775`로 분리 실행
   - 특정 업스트림 버전 고정 필요 시: `Install.cmd --upstream-ref v0.12.1`
3. 시작 메뉴의 **`T3 Code Extensions`** 를 실행합니다.
4. **제거**: Windows **설정 → 앱 → 설치된 앱**에서 `T3 Code Extensions (Thought Translate)` 제거 또는 **`Uninstall.cmd`** 실행 (공식 T3 Code와 `~/.t3` 대화 기록은 보존됩니다).

---

## 주요 기능

- **전 추론 버블 비침습 번역**: 완료된 토글 버블(`div[data-v2-item-type="reasoning"]`), 진행 중 비토글 버블, 도구 호출 없는 첫 추론 그룹(`s1` 단독 컨테이너), 진행 중 미리보기(`work-live`)까지 감지해 버블 끝에 `번역` / `원문` / `스트리밍 중` 토글 버튼을 제공합니다(접힌 버블에서 누르면 자동 펼침 후 번역).
- **수동 우선 + 세밀한 자동화 토글 (`Settings → Extensions → Thought Translate`)**:
  - **자동 번역** (기본 꺼짐): 펼쳐진 버블이 안정화되면(700ms) 자동 번역(최대 동시 2개).
  - **실시간 스트리밍 번역 (실험적, 기본 꺼짐)**: 진행 중 `Thinking` 버블을 완성된 문장·문단 단위로 `250ms` 스로틀 증분 번역합니다. 로컬 LLM 사용 시 OpenAI 호환 **`stream: true` SSE 토큰 스트리밍**으로 첫 토큰부터 실시간 표시합니다.
  - **접힌 버블 1줄 요약 번역** (기본 꺼짐): 접힌 `Thought` 버블을 펼치지 않고 화면에 보이는 항목부터 헤더의 1줄 요약을 번역합니다.
  - **새 추론 버블 자동 펼치기 (실험적, 기본 꺼짐)**: 대화 중 새로 생성되는 `Thinking` / `Thought` 버블만 1회 자동으로 펼칩니다. 스레드 로드/전환 시 과거 버블 배치는 건드리지 않아 스크롤 폭주를 방지하며, 직접 접은 버블은 다시 펼치지 않습니다.
  - 그 외 **표시 방식**(`원문 대체` / `원문 아래 병기`), **플러그인 UI 언어**(`자동` / `한국어` / `English`), **목표 언어**(`ko`, `en`, `ja`, `zh-CN`), **이미 목표 언어면 자동 번역 건너뛰기**를 지원합니다.
- **검증된 번역 엔진 2종 + 명시적 폴백 체인 (어댑터 레지스트리 기반)**:
  - **MyMemory (기본)**: API 키 없이 즉시 동작하는 무료 공개 REST API(420자 청킹·일일 무료 한도 감지). 원문 텍스트가 MyMemory 공개 API로 전송됩니다.
  - **로컬 / 사설 LLM (Ollama · LM Studio · llama.cpp)**: 실행 중인 Ollama(`11434`), LM Studio(`1234`), 또는 직접 입력한 OpenAI 호환 서버의 모델 목록을 자동 감지해 드롭다운으로 제공합니다(`Enter` 또는 `다시 감지`, 실패 시 Mixed Content / HTTP 403 / CORS / non-JSON 원인 진단 표시). Gemma 4 · Qwen3 같은 추론 가능 소형 모델의 번역 지연을 막기 위해 `chat_template_kwargs: { enable_thinking: false }`와 `reasoning_effort: "none"`을 자동 적용하고, 미지원 서버(`400`/`422`)에서는 자동으로 제거해 재시도합니다.
  - **명시적 폴백 엔진** (기본 `사용 안 함`): 로컬 원문이 동의 없이 외부로 전송되지 않도록 기본은 비활성이며, 사용자가 예비 엔진을 직접 선택한 경우에만 1차 실패 시 폴백으로 전환하고 `(폴백)` 배지를 표시합니다. 폴백까지 실패하면 각 엔진의 실패 원인을 함께 안내합니다.
  - **백엔드 우선 + 렌더러 직접 폴백**: `t3x-server`(`server.mjs`)가 활성화된 환경에서는 Node 백엔드에서 CORS·Mixed Content 제약 없이 통신하며, `rpc.pipe`가 없는 환경(웹 클라이언트 또는 공식 `t3.exe serve` 상시 서비스 공유 시)에서는 렌더러 직접 `fetch()`로 자동 전환합니다.
- **이중 LRU 캐시**: 클라이언트 메모리 LRU(300건) + 백엔드 디스크 LRU(500건).

## 로컬 LLM 연결 참고 (브라우저 직접 연결 모드)

`T3 Code Extensions`가 자체 `t3x-server` 백엔드로 실행 중이면 별도 CORS 설정 없이 로컬·사설 서버에 바로 연결됩니다. 다만 공식 `t3.exe serve` 백그라운드 서비스와 공유 실행 중이라 `rpc.pipe`가 없는 경우에는 렌더러 `fetch()`로 폴백되며, 공식 T3 Code가 외부 요청의 `Origin` 헤더를 제거하므로 다음 조건이 필요합니다.

- **LM Studio**: `lms server start --cors`로 루프백 CORS 활성화 (테스트·사용 후 `lms server stop; lms server start`로 원복 가능).
- **원격 사설 서버**: 평문 `http://`는 Electron Secure Context에서 Mixed Content로 차단되므로 HTTPS 엔드포인트가 필요합니다.

## 로드맵

1. **v0.1 (현재)**: MyMemory + 로컬/사설 OpenAI 호환 LLM, 명시적 폴백 체인, SSE 토큰 스트리밍 & reasoning 자동 비활성화, 전 추론 DOM 스트리밍·접힌 요약·자동 펼치기 지원
2. **다음 단계**: Firefox 방식 오픈소스 로컬 WASM 번역 엔진(`Bergamot` / MarianMT int8) PoC 및 오프라인 엔진 추가
3. **확장**: 추가 번역 프로바이더(DeepL 등) 실기 검증 후 순차 추가

---

## 개발 및 릴리즈

```powershell
# 문법 검사 및 전체 단위 테스트
npm test

# 배포 아티팩트 생성 (dist/)
npm run dist            # 플러그인 ZIP + Windows 원클릭 설치기 ZIP 모두 생성
npm run dist:plugin     # 마켓플레이스/수동 설치용 순수 플러그인 ZIP만 생성
npm run dist:installer  # Windows 원클릭 설치기 ZIP만 생성

# 로컬 설치/상태/제거 CLI
node installer/manage.cjs install --dry-run
npm run status
npm run uninstall
```

`v*` 태그를 푸시하면 `.github/workflows/release.yml`이 테스트와 2종 `.zip` 빌드를 실행하고 GitHub Release에 자동으로 첨부합니다.

---

## 라이선스 및 서드파티 고지

- 이 저장소의 모든 코드는 [MIT License](./LICENSE)로 배포됩니다.
- 이 플러그인은 [`ZiHao256/t3code-extensions`](https://github.com/ZiHao256/t3code-extensions) (MIT License) 확장 호스트 규격을 따르며, 병행 원클릭 설치기는 실행 시 공식 업스트림 릴리즈를 내려받아 실행합니다.
