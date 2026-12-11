<div align="center">
  <h1>Thought Translate</h1>
  <p>T3 Code의 Thought(추론) 버블을 클릭·자동·실시간 스트리밍으로 번역하는 T3 Code Extensions 플러그인</p>
</div>

<div align="center">

[![릴리스][release-shield]][release-url] [![T3 Code Extensions][host-shield]][host-url] [![MIT 라이선스][license-shield]][license-url] [![빌드][checks-shield]][checks-url]

</div>

<div align="center">
  <a href="#설치-방법">설치 방법</a> &middot;
  <a href="#주요-기능">주요 기능</a> &middot;
  <a href="#설정">설정</a> &middot;
  <a href="#외부-연결과-데이터">외부 연결과 데이터</a> &middot;
  <a href="https://github.com/earlydreamer/t3x-thought-translate/releases">다운로드</a>
</div>

---

## 개발 목적

T3 Code에서 에이전트의 추론 과정은 영어로 출력되는 경우가 많습니다. 매번 복사해 번역기에 옮기는 번거로움을 줄이고, 유료 API 없이 무료 공개 API나 내 PC의 로컬 LLM으로 추론 버블을 바로 읽을 수 있도록 만든 플러그인입니다.

## 주요 기능

- **버블별 번역 버튼** — 추론 버블 끝에 `번역` / `원문` 버튼을 추가합니다. 접힌 버블에서 누르면 펼친 뒤 번역합니다.
- **선택적 자동화와 실시간 스트리밍** — 기본은 버튼을 눌렀을 때만 번역하는 수동 방식입니다. 설정에서 자동 번역, 추론 진행 중 실시간 스트리밍 번역, 접힌 버블 1줄 요약 번역, 새 추론 버블 자동 펼치기를 각각 켜고 끌 수 있습니다.
- **무료 API와 로컬 LLM 지원** — 별도 설정 없이 바로 동작하는 MyMemory와 내 PC·사설 네트워크의 OpenAI 호환 서버(Ollama · LM Studio · llama.cpp 등)를 지원합니다. 실행 중인 로컬 서버의 모델 목록을 자동으로 감지합니다.
- **명시적 폴백 엔진** — 기본 엔진이 실패했을 때 시도할 예비 엔진을 직접 지정할 수 있습니다. 기본값은 `사용 안 함`입니다.

## 실행을 위해 필요한 것

| 항목 | 설명 |
| --- | --- |
| 실행 환경 | `T3 Code Extensions` (또는 Windows에서 공식 `T3 Code (Beta)` + 원클릭 설치기) |
| 번역 수단 | MyMemory 무료 공개 API(기본) 또는 OpenAI 호환 로컬·사설 LLM 서버 |

로컬 LLM을 사용할 때는 모델의 동작 방식에 따라 번역 속도와 결과가 달라질 수 있습니다. Gemma 4·Qwen3 같은 추론 가능 모델의 지연을 줄이기 위해 thinking 비활성화 옵션을 함께 전송하며, 미지원 서버에서는 자동으로 제외해 다시 요청합니다. 개발 시 테스트한 환경은 LM Studio 기반 `google/gemma-4-e4b`입니다.

## 설치 방법

### 1. T3 Code Extensions에서 설치 (macOS · Linux · Windows)

이미 `T3 Code Extensions`를 사용 중이라면 앱 안에서 바로 설치합니다.

1. `T3 Code Extensions`의 **Settings → Extensions → Browse**를 엽니다.
2. `Thought Translate`를 검색해 설치하거나 저장소 주소(`https://github.com/earlydreamer/t3x-thought-translate`)를 입력합니다.
3. 수동 설치가 필요하면 [릴리스 페이지][release-url]에서 `t3x-thought-translate-v*.zip`을 받아 확장 설정에서 ZIP으로 가져옵니다.

### 2. Windows 원클릭 설치기 (`t3code-extensions` 미설치 시)

`t3code-extensions`가 아직 설치되어 있지 않은 Windows 환경에서는 [릴리스 페이지][release-url]의 `t3-thought-translate-installer-win-x64-v*.zip`을 사용할 수 있습니다. 공식 T3 Code 원본 파일은 수정하지 않으며, 실행 시 공식 `ZiHao256/t3code-extensions` 최신 릴리즈를 내려받아 설치하고 플러그인을 등록합니다.

1. 실행 중인 공식 T3 Code를 종료합니다.
2. 압축을 풀고 `Install.cmd`를 실행합니다.
   - 기본값(`--shared`): 기존 `~/.t3` 대화 기록과 설정을 유지합니다.
   - 독립 모드(`--isolated`): 별도 프로필(`%APPDATA%\t3-extensions-profile`)과 포트 `3775`로 실행합니다.
   - 특정 업스트림 버전 고정: `Install.cmd --upstream-ref v0.12.1`
3. 시작 메뉴에서 `T3 Code Extensions`를 실행합니다.
4. 제거는 Windows **설정 → 앱 → 설치된 앱**의 `T3 Code Extensions (Thought Translate)` 또는 `Uninstall.cmd`에서 진행합니다. 공식 T3 Code와 `~/.t3` 데이터는 유지됩니다.

## 설정

**Settings → Extensions → Thought Translate**에서 모든 옵션을 조정할 수 있습니다.

| 분류 | 항목 |
| --- | --- |
| 기본 동작 | 플러그인 UI 언어(`자동` · `한국어` · `English`), 자동 번역, 실시간 스트리밍 번역 (실험적), 접힌 버블 1줄 요약 번역, 새 추론 버블 자동 펼치기 (실험적), 표시 방식(`원문 대체` · `원문 아래 병기`), 목표 언어(`ko` · `en` · `ja` · `zh-CN`), 이미 목표 언어면 자동 번역 건너뛰기 |
| 번역 엔진 | 기본 엔진(`MyMemory` · `로컬 / 사설 LLM`), 폴백 엔진(`사용 안 함` · 예비 엔진), 감지된 로컬 모델 및 `다시 감지`, 엔드포인트 URL, 모델 이름 |
| 캐시 및 관리 | 번역 캐시 비우기 |

## 로컬 서버 연결 참고

`T3 Code Extensions`가 자체 확장 백엔드로 실행 중이면 별도 CORS 설정 없이 로컬·사설 서버에 연결합니다. 공식 `t3.exe serve` 백그라운드 서비스를 공유 실행 중이라 브라우저에서 직접 요청하는 환경에서는 다음 조건이 필요합니다.

- **LM Studio**: `lms server start --cors`로 로컬 CORS를 허용합니다.
- **원격 사설 서버**: 평문 `http://`는 Electron 보안 정책으로 차단되므로 HTTPS 주소가 필요합니다.

## 외부 연결과 데이터

번역 원문과 결과를 별도 개발자 서버로 수집하지 않습니다. 번역 캐시는 로컬 메모리와 디스크에만 저장합니다.

| 연결 대상 | 연결 시점 | 보내는 정보 |
| --- | --- | --- |
| MyMemory 공개 API | MyMemory로 번역할 때 | 추론 버블 원문, 언어 쌍 |
| 지정한 로컬·사설 LLM 서버 | 로컬·사설 LLM으로 모델 감지·번역할 때 | 모델 목록 조회 요청, 추론 버블 원문과 번역 지시 |
| GitHub (`ZiHao256/t3code-extensions`) | Windows 원클릭 설치기를 실행할 때만 | 최신 업스트림 릴리즈 다운로드 요청 |

## 개발 및 빌드

Node.js 22 이상이 필요합니다.

```text
npm test
npm run dist
npm run dist:plugin
npm run dist:installer
```

## 문의

- 버그 제보 및 기능 제안: [GitHub Issues](https://github.com/earlydreamer/t3x-thought-translate/issues)

## 라이선스

이 저장소의 코드는 [MIT 라이선스](LICENSE)를 따릅니다. [`ZiHao256/t3code-extensions`][host-url] (MIT 라이선스) 확장 규격을 사용합니다.

[release-shield]: https://img.shields.io/github/v/release/earlydreamer/t3x-thought-translate?style=flat-square&color=5B5BD6
[release-url]: https://github.com/earlydreamer/t3x-thought-translate/releases
[host-shield]: https://img.shields.io/badge/T3_Code_Extensions-api_v6-1F2937?style=flat-square
[host-url]: https://github.com/ZiHao256/t3code-extensions
[license-shield]: https://img.shields.io/badge/license-MIT-blue?style=flat-square
[license-url]: https://github.com/earlydreamer/t3x-thought-translate/blob/main/LICENSE
[checks-shield]: https://img.shields.io/github/actions/workflow/status/earlydreamer/t3x-thought-translate/release.yml?style=flat-square&label=release
[checks-url]: https://github.com/earlydreamer/t3x-thought-translate/actions/workflows/release.yml
