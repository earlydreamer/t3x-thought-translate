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

- **엔진 미감지 시 Ollama 설치 안내 & 추천 모델 미리보기**: `로컬 / 사설 LLM`을 선택했을 때 실행 중인 로컬 엔진이 없으면, OS에 맞는 설치 명령(`winget install Ollama.Ollama`, `brew install ollama`, `curl -fsSL https://ollama.com/install.sh | sh`) 복사와 공식 다운로드 페이지 링크를 표시하며 추천 경량 모델의 CLI 설치 명령(`ollama pull` / `lms get`)도 함께 안내합니다. (참고: 브라우저 직접 연결 모드에서 LM Studio 모델이 안 보이면 Developer 탭의 **Local Server 실행 + Enable CORS**를 켜 주세요.)
- **추천 경량 번역 모델 원클릭 내려받기 (Ollama · LM Studio 0.4+)**: 로컬 Ollama 또는 LM Studio가 감지되면 모델이 0개이더라도 설정 화면에 `추천 경량 번역 모델`(`PLaMo 3 Translate 0.8B` Q4 `547 MB` / Q3 `464 MB` · `Hy-MT3 1.8B` Q4 `1.29 GB`)이 표시되어 바로 내려받아 적용할 수 있습니다(구버전 LM Studio는 `lms get` 복사 안내, Ollama는 삭제 포함). LM Studio `/api/v1/models` 조회 시 임베딩 모델은 목록에서 자동으로 제외합니다.
- **전용 번역 프롬프트 자동 매칭**: `PLaMo 3 Translate` 또는 `Hy-MT3` 계열 모델을 선택하면 일반 LLM 프롬프트 대신 각 모델의 공식 번역 프롬프트(Ollama의 경우 `Hy-MT3` raw 템플릿 `/api/generate` 경로 포함)를 자동으로 적용합니다.
- **동시 번역 슬롯 자동 연동 · 수동 조절**: LM Studio 0.4+(로드된 인스턴스의 `parallel` 설정)나 llama.cpp 서버가 활성 슬롯 수를 보고하면 `자동 (서버 연동)` 모드에서 해당 슬롯 수만큼 단일 긴 버블·실시간 스트리밍·대기 버블을 병렬 번역합니다. Ollama처럼 서버가 슬롯 수를 제공하지 않는 경우에는 임의로 추정하지 않고 기본 직렬로 유지하며, 서버 병렬 처리를 직접 늘린 경우 설정의 토글을 `수동`으로 바꿔 1~16 슬롯을 직접 지정할 수 있습니다.
- **기술 용어 사전 (Glossary)**: 오프라인 Bergamot(플레이스홀더 치환 + 한국어 받침 기반 조사 자동 보정)과 로컬/사설 LLM(`PLaMo 3 Translate` `[plamo-translate]` · `Hy-MT3` 공식 Terminology Intervention · 일반 LLM 동적 프롬프트 주입)이 공통 용어 사전을 참조합니다. 저장소의 편집 가능한 정본 파일(`glossary/builtin-core.tsv` · `builtin-llm.tsv` · `builtin-dnt.txt`) 기반 한국어·일본어·중국어 간체/번체(`ko`·`ja`·`zh-CN`·`zh-TW`) 2계층 프리셋과 설정 화면의 **표(행 단위) 비주얼 편집기**(검색·수정·삭제·프리셋 칩 클릭 제외/복원·텍스트 일괄 편집·CSV/TSV 가져오기 및 내보내기), 그리고 로컬 사용자 사전 파일(`dataDir/glossary.tsv` 파일 열기·폴더 열기·다시 읽기)을 지원합니다.

별도의 개발자 서버로 데이터를 수집하지 않습니다. MyMemory나 외부 LLM 서버를 선택한 경우에만 해당 서비스로 번역할 텍스트가 전송됩니다.

## 문의 및 라이선스

버그 제보와 기능 제안은 [GitHub Issues](https://github.com/earlydreamer/t3x-thought-translate/issues)로 받습니다.

이 저장소는 [MIT 라이선스](LICENSE)를 따릅니다. 오프라인 번역에는 Mozilla Firefox Translations / Bergamot(MPL-2.0)와 OpenCC(Apache-2.0)를, 기본 기술 용어 프리셋에는 공개 용어집(`RanolP/ko-translation-terms`, Unlicense) 참고 큐레이션을 사용하며, 사용자가 로컬 Ollama에서 선택해 내려받는 추천 경량 모델은 각 모델의 라이선스(PLaMo Community License · Apache-2.0)를 따릅니다.

[release-shield]: https://img.shields.io/github/v/release/earlydreamer/t3x-thought-translate?style=flat-square&color=5B5BD6
[release-url]: https://github.com/earlydreamer/t3x-thought-translate/releases
[host-shield]: https://img.shields.io/badge/T3_Code_Extensions-api_v10-1F2937?style=flat-square
[host-url]: https://github.com/ZiHao256/t3code-extensions
[license-shield]: https://img.shields.io/badge/license-MIT-blue?style=flat-square
[license-url]: https://github.com/earlydreamer/t3x-thought-translate/blob/main/LICENSE
[checks-shield]: https://img.shields.io/github/actions/workflow/status/earlydreamer/t3x-thought-translate/release.yml?style=flat-square&label=release
[checks-url]: https://github.com/earlydreamer/t3x-thought-translate/actions/workflows/release.yml
