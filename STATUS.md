# 구현 및 검증 상태

**상태:** 로컬 MVP 구현 완료, 기능 및 평가 일부 미검증  
**기록일:** 2026-12-04  
**환경:** Windows 11 x64, Python 3.13.16, PaddlePaddle CPU 3.3.0, PaddleOCR 3.8.0

## 구현된 기능

- FastAPI 로컬 앱, 업로드 이미지 형식/용량/해상도 검증, EXIF 방향 보정.
- CPU PaddleOCR와 `korean_PP-OCRv5_mobile_rec` 명시적 선택. PaddleOCR 3.8 기본 동적 실행 엔진의 Windows 동작을 사용.
- OCR 텍스트·바운딩 박스·모델 점수와 구조화 필드를 분리 보존. OCR 점수는 정답 확률이 아님.
- 상호/날짜/품목/수량/금액/합계 후보, Python 금액 비교, 직접 편집, 편집 시 검토 완료 해제.
- 다중 사진의 순차 대기열, 건별 실패/재시도, 중복 의심 알림.
- 선택 동의 및 만 18세 이상 확인 후 호출하도록 구성한 Gemini UI, JSON Schema/Pydantic 검증, 선택 제안 적용.
- 검토 완료 항목만 CSV/Word/월별·비용 구분별 집계에 포함.
- 브라우저 메모리 작업, 새로고침 안내, 카메라 정리 로직.

## 실제 확인한 증거

- Windows Python 3.13.16 가상환경에 고정 의존성 설치 완료. `paddle.utils.run_check()` 결과: “PaddlePaddle works well on 1 CPU.”
- 합성 한국어 이미지로 실제 로컬 `/api/receipts/ocr` 실행 성공. 지정 모델, 4개 인식 문자열, 바운딩 박스, 점수 및 상호/날짜/품목/합계 구조화 응답을 확인. 모델 파일이 캐시에 있는 상태에서 새 서버 프로세스의 첫 요청은 7.84초, 같은 프로세스의 다음 요청은 4.30초였다. 첫 요청에는 파이프라인 초기화가 포함되며, 최초 다운로드·초기화·순수 추론 시간을 각각 분리한 측정은 아님.
- `python -m pytest -q`: 18개 테스트 통과. OCR 변환/필드 파싱·원본 줄 인덱스, 불완전 금액 검토, CSV 수식 방어, 집계/Word, Gemini 동의·API 키 요구·모의 SDK Schema 요청, API 키가 422 검증 오류에 반사되지 않는지 확인 포함.
- 로컬 FastAPI health/UI 응답 확인.
- 브라우저에서 두 파일 순차 대기열을 모의 OCR로 확인하고 실제 Python 금액 검사·월별/비용 구분 집계·CSV API 응답까지 확인. 편집 후 검토 완료 해제와 두 완료 건의 내보내기 요청도 확인. 브라우저 다운로드 이벤트 자체는 완료 확인하지 못함.
- Gemini UI는 모의 응답으로 검증. 실제 Google API 호출·무료 티어·API 키 사용은 하지 않음.

## 공식 문서 확인 (2026-12-04)

- Paddle Windows 설치 문서는 Python 3.9–3.13 및 CPU `paddlepaddle==3.3.0` 명령을 제시. PaddleOCR 설치 문서는 Python 3.9+를 제시.
- PaddleOCR 로컬 엔진 문서는 `paddle_dynamic`을 지원하는 실행 엔진으로 열거. 프로젝트는 동일 PaddleOCR/모델에서 이 엔진을 선택.
- Google 모델 문서는 `gemini-3.5-flash-lite`가 Stable이며 이미지 입력 및 구조화 출력 지원으로 표시. 설치된 `google-genai==1.20.0`에서 `response_schema` 설정을 구성하고 모의 호출 통과.
- Google 약관/가격 문서는 무료 서비스 콘텐츠가 제품 개선에 사용될 수 있고 사람 검토가 가능하며, 민감·기밀·개인정보를 보내지 말라고 안내. 약관상 Gemini API는 만 18세 이상 사용 대상.

공식 링크:
- [PaddlePaddle Windows 설치](https://www.paddlepaddle.org.cn/documentation/docs/en/install/pip/windows-pip.html)
- [PaddleOCR 설치](https://www.paddleocr.ai/latest/en/version3.x/installation.html)
- [PaddleOCR 추론 엔진](https://www.paddleocr.ai/latest/en/version3.x/inference_deployment/local_inference/inference_engine.html)
- [한국어 인식 모델 목록](https://www.paddleocr.ai/latest/en/version3.x/module_usage/text_recognition.html)
- [Gemini 3.5 Flash-Lite 모델](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)
- [Gemini 이미지 입력](https://ai.google.dev/gemini-api/docs/image-understanding)
- [Gemini 구조화 출력](https://ai.google.dev/gemini-api/docs/structured-output)
- [Gemini 무료/유료 티어](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini API 약관/데이터 처리](https://ai.google.dev/gemini-api/docs/terms)

## 미검증 및 제한

- 실제 영수증/촬영본 정확도, 품목 관계 및 할인·세금·반품의 다양한 표기 평가를 하지 않음. 합성 입력 1종은 파일럿 정확도 목표 달성을 증명하지 않음.
- 첫 모델 다운로드 시간/크기, 캐시 후 대량 처리 시간, 메모리 사용량은 분리 측정하지 않음.
- 실제 Gemini API 호출, 키의 실제 Google 전송, 무료 티어 쿼터/모델 가용성은 미검증.
- 실제 카메라 기기, 권한 승인/거부 및 미디어 트랙 종료는 미검증.
- 브라우저가 시작한 파일 다운로드 이벤트는 확인하지 않았으며, 서버 응답과 Python 내보내기 테스트까지만 확인.
- GitHub 업로드, Vercel 배포/호환성 조사 및 배포는 미실시. NODE 독립 문법검사는 Node.js가 없어 실행하지 않았으나 브라우저에서 UI 코드를 로드하고 상호작용 확인.
