# 영수증 정리 앱 (Windows 로컬 실행)

영수증 사진을 PaddleOCR로 먼저 읽고 사용자가 직접 확인·수정한 뒤 CSV로 저장하는 로컬 우선 웹앱입니다. 여러 장 순차 처리, Python 금액 검사, 검토 완료 건의 집계/CSV/Word 보고서와 선택적 Gemini 대조 기능을 포함합니다.

## 필요한 환경

- Windows 11 64-bit
- Python 3.13 64-bit (`py -3.13`)
- 최초 PaddleOCR 모델 다운로드 시 인터넷 연결
- VS Code (선택)

검증된 주요 버전은 Python 3.13.16, PaddlePaddle CPU 3.3.0, PaddleOCR 3.8.0입니다. 전체 고정 의존성은 [requirements.txt](./requirements.txt)에 있습니다.

## 설치 (PowerShell)

VS Code에서 이 프로젝트를 열고 **터미널 → 새 터미널**을 선택합니다. 프로젝트가 아래 경로에 있다면 첫 줄부터 실행하세요.

```powershell
Set-Location "C:\Users\user\Desktop\lastproject"
py -3.13 --version
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install paddlepaddle==3.3.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
python -m pip install -r requirements.txt
python -c "import paddle, paddleocr; print('PaddlePaddle', paddle.__version__); print('PaddleOCR', paddleocr.__version__); paddle.utils.run_check()"
```

가상환경 활성화가 PowerShell 실행 정책으로 차단되면 **현재 터미널에서만** 아래를 실행한 후 다시 활성화합니다.

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

설치나 실행이 계속 실패하면 Python이 64-bit 3.13인지, `.venv`가 이 프로젝트 안에 만들어졌는지, 가상환경이 활성화되었는지 확인하세요. 오류 원인을 확인하기 전에 OCR 엔진이나 모델을 바꾸지 마세요.

## 실행

가상환경을 활성화한 프로젝트 폴더에서 실행합니다.

```powershell
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

브라우저에서 <http://127.0.0.1:8000> 을 엽니다. 서버를 종료하려면 터미널에서 `Ctrl+C`를 누릅니다. `WinError 10048` 또는 “address already in use”가 나오면 다른 서버가 8000 포트를 사용 중일 수 있으므로 `--port 8001`로 실행하고 <http://127.0.0.1:8001> 을 여세요.

새 PowerShell 터미널을 열 때는 프로젝트 폴더로 이동하고 가상환경을 다시 활성화해야 합니다.

## PaddleOCR 모델과 처리 순서

- CPU를 사용하고 한국어 인식 모델 `korean_PP-OCRv5_mobile_rec`를 명시적으로 선택합니다. 모델을 학습시키거나 다른 OCR로 자동 전환하지 않습니다.
- 최초 OCR 요청에서는 PaddleOCR가 사전 학습된 검출/분류/인식 모델을 내려받아 로컬 캐시에 둘 수 있습니다. 이때 인터넷이 필요하고 첫 요청이 더 오래 걸릴 수 있습니다.
- 필요한 모델이 캐시에 있으면 이후 추론은 로컬 PC의 CPU에서 실행됩니다.
- 앱은 EXIF 방향을 바로잡은 이미지로 추론하지만, 업로드 원본은 브라우저 메모리에서 별도로 유지합니다. OCR 텍스트, 바운딩 박스, 모델 점수도 보존합니다. 점수는 실제 정답 확률이 아닙니다.
- 한국어 합성 영수증 이미지로 실제 API 추론을 확인했습니다. 영수증 종류/촬영 조건별 정확도 평가와 실제 영수증 테스트는 하지 않았습니다. 자세한 증거와 미검증 항목은 [STATUS.md](./STATUS.md)를 확인하세요.

## 사용 흐름

1. JPG, PNG 또는 WEBP 사진을 선택하거나 카메라로 촬영합니다. 파일당 최대 10MB이며 여러 사진은 한 장씩 처리합니다.
2. 원본 사진과 OCR 근거를 보고 상호·날짜·품목·수량·금액·합계 후보를 직접 확인합니다. 값 수정 시 검토 완료가 해제됩니다.
3. Python 서버가 품목 금액과 합계를 비교합니다. 할인·세금·반품 등은 임의 보정하지 않으며 불일치는 확인 대상으로 남깁니다.
4. 선택 사항으로 Gemini 버튼을 누르면 사진과 OCR 자료를 전송할 수 있습니다. 사용자가 직접 입력한 키와 외부 전송 동의가 있어야 하며, 제안은 자동 적용되지 않습니다.
5. 확인을 마친 건만 검토 완료로 표시합니다. 검토 완료 건만 월별/비용 구분별 집계와 CSV/Word 내보내기에 포함됩니다.

## Gemini 사용 시 주의

- Gemini API 키를 앱 화면에 직접 입력하세요. 채팅에 보내거나 파일·브라우저 저장소에 저장하지 마세요. 페이지를 닫으면 입력한 키는 폐기됩니다.
- Gemini는 요청 시에만 실행됩니다. 외부 전송 전에 만 18세 이상 확인 및 동의를 요구합니다. 미성년자는 Gemini 기능을 사용하지 마세요.
- Google의 무료 서비스는 제출 콘텐츠와 응답을 제품 개선에 사용할 수 있고 사람 검토가 이뤄질 수 있다고 안내합니다. 민감·기밀·개인정보가 포함된 영수증은 전송하지 마세요. 무료/유료 티어의 정책과 사용 가능 모델은 변경될 수 있으므로 [공식 약관](https://ai.google.dev/gemini-api/docs/terms)과 [가격 안내](https://ai.google.dev/gemini-api/docs/pricing)를 다시 확인하세요.
- Gemini API 호출은 테스트용 모의 응답으로만 검증했으며 실제 API 키를 이용한 호출은 하지 않았습니다.

## 개인정보와 작업 초기화

- 계정이나 DB를 사용하지 않습니다. 사진과 작업은 브라우저 메모리에만 유지되고 새로고침/탭 닫기 후 초기화됩니다.
- PaddleOCR 요청은 로컬 FastAPI 서버가 처리합니다. Gemini를 사용하지 않으면 앱이 사진/OCR 데이터를 외부 서비스로 보내지 않습니다.
- OCR 실패 시 브라우저의 원본 파일은 유지되며 실패한 건을 다시 시도할 수 있습니다. API 키, 이미지, OCR 문자열을 앱 로그나 보고서에 저장하지 않도록 구현했습니다.

## 테스트

가상환경이 활성화된 상태에서 실행합니다.

```powershell
python -m pytest -q
```

테스트는 합성 자료와 모의 Gemini 응답을 사용합니다. 실제 카메라 장치·권한, 실제 Gemini API/무료 티어, 실영수증 정확도, 다운로드 브라우저 간 호환성, GitHub 업로드와 Vercel 배포는 검증하지 않았습니다.
