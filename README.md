<div align="center">
  <h1>Thought Translate</h1>
  <p>T3 Code의 Thought(추론) 버블을 바로 번역해 읽는 T3 Code Extensions 플러그인</p>
</div>

<div align="center">

[![릴리스][release-shield]][release-url] [![T3 Code Extensions][host-shield]][host-url] [![MIT 라이선스][license-shield]][license-url] [![빌드][checks-shield]][checks-url]

</div>

---

T3 Code의 추론 버블에 `번역` / `원문` 버튼을 추가해 복사 없이 바로 읽을 수 있게 해 주는 플러그인입니다.

유료 API 없이 무료 공개 번역(MyMemory), 오프라인 번역기, 로컬·사설 LLM(Ollama, LM Studio 등) 중 원하는 방식을 골라 쓸 수 있으며, 한국어·영어·일본어·중국어 등 25개 언어를 지원합니다.

## 설치

### T3 Code Extensions 사용 중 (macOS · Linux · Windows)

1. **Settings → Extensions → Browse**에서 `Thought Translate`를 검색하거나 저장소 주소를 입력해 설치합니다.
2. 직접 설치하려면 [릴리스 페이지][release-url]에서 `t3x-thought-translate-v*.zip`을 받아 확장 설정에서 가져옵니다.

### Windows 원클릭 설치기 (`t3code-extensions` 미설치 시)

1. 실행 중인 T3 Code를 종료합니다.
2. [릴리스 페이지][release-url]에서 `t3-thought-translate-installer-win-x64-v*.zip`을 받아 압축을 푼 뒤 `Install.cmd`를 실행합니다.
3. 시작 메뉴에서 `T3 Code Extensions`를 실행합니다.

지우려면 Windows **설정 → 앱 → 설치된 앱**에서 `T3 Code Extensions (Thought Translate)`를 제거하거나 `Uninstall.cmd`를 실행합니다. 기존 T3 Code와 대화 기록은 유지됩니다.

## 사용 방법

추론 버블 끝의 `번역` 버튼을 누르면 번역되고, `원문` 버튼으로 되돌릴 수 있습니다.

**Settings → Extensions → Thought Translate**에서 번역 엔진, 목표 언어, 자동 번역, 실시간 스트리밍 번역, 표시 방식(`원문 대체` · `원문 아래 병기`), 오프라인·로컬 모델을 설정할 수 있습니다.

### 로컬 / 사설 LLM 빠른 설정 (Ollama · LM Studio)

- **엔진 미감지 시 Ollama 설치 안내**: `로컬 / 사설 LLM`을 선택했을 때 실행 중인 로컬 엔진이 없으면, OS에 맞는 설치 명령(`winget install Ollama.Ollama`, `brew install ollama`, `curl -fsSL https://ollama.com/install.sh | sh`) 복사와 공식 다운로드 페이지 링크를 표시합니다. 기존 개발 환경을 건드리지 않기 위해 자동 설치나 전역 환경변수 수정은 수행하지 않습니다.
- **추천 경량 번역 모델 원클릭 내려받기**: 로컬 Ollama가 감지되면 설정 화면에서 `PLaMo 3 Translate 0.8B`(Q4 `547 MB` / Q3 `464 MB`, 22개 언어 지원)와 `Hy-MT3 1.8B`(Q4 `1.29 GB`, 102개 언어 지원)를 바로 내려받아 적용하거나 삭제할 수 있습니다. 코딩용 대형 모델 등 다른 작업용 모델이 Ollama VRAM에 이미 올라가 있다면 모델 스왑이 일어나지 않도록 VRAM 여유를 확인해 주세요.
- **전용 번역 프롬프트 자동 매칭**: `PLaMo 3 Translate` 또는 `Hy-MT3` 계열 모델을 선택하면 일반 LLM 프롬프트 대신 각 모델의 공식 번역 프롬프트(Ollama의 경우 `Hy-MT3` raw 템플릿 `/api/generate` 경로 포함)를 자동으로 적용합니다.

별도의 개발자 서버로 데이터를 수집하지 않습니다. MyMemory나 외부 LLM 서버를 선택한 경우에만 해당 서비스로 번역할 텍스트가 전송됩니다.

## 문의 및 라이선스

버그 제보와 기능 제안은 [GitHub Issues](https://github.com/earlydreamer/t3x-thought-translate/issues)로 받습니다.

이 저장소는 [MIT 라이선스](LICENSE)를 따릅니다. 오프라인 번역에는 Mozilla Firefox Translations / Bergamot(MPL-2.0)와 OpenCC(Apache-2.0)를 사용하며, 사용자가 로컬 Ollama에서 선택해 내려받는 추천 경량 모델은 각 모델의 라이선스(PLaMo Community License · Apache-2.0)를 따릅니다.

[release-shield]: https://img.shields.io/github/v/release/earlydreamer/t3x-thought-translate?style=flat-square&color=5B5BD6
[release-url]: https://github.com/earlydreamer/t3x-thought-translate/releases
[host-shield]: https://img.shields.io/badge/T3_Code_Extensions-api_v6-1F2937?style=flat-square
[host-url]: https://github.com/ZiHao256/t3code-extensions
[license-shield]: https://img.shields.io/badge/license-MIT-blue?style=flat-square
[license-url]: https://github.com/earlydreamer/t3x-thought-translate/blob/main/LICENSE
[checks-shield]: https://img.shields.io/github/actions/workflow/status/earlydreamer/t3x-thought-translate/release.yml?style=flat-square&label=release
[checks-url]: https://github.com/earlydreamer/t3x-thought-translate/actions/workflows/release.yml
