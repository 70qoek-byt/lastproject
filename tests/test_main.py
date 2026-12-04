from __future__ import annotations

import io
import zipfile
from types import SimpleNamespace

import numpy as np
import pytest
from google import genai
from pydantic import ValidationError
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import main
from backend.app.main import (
    GeminiReview,
    OCRLine,
    ReceiptFields,
    ReceiptItem,
    ReceiptPayload,
    _extract_ocr_lines,
    _parse_receipt_fields,
    check_arithmetic,
)

client = TestClient(main.app)


def test_extracts_text_position_and_model_score() -> None:
    class Result:
        json = {
            "res": {
                "rec_texts": ["가게명", "합계 12,500원"],
                "rec_scores": [0.98, 0.91],
                "rec_polys": [[[1, 2], [3, 2], [3, 4], [1, 4]], [[1, 5], [4, 5], [4, 7], [1, 7]]],
            }
        }

    lines = _extract_ocr_lines([Result()])
    assert lines[0].text == "가게명"
    assert lines[0].score == pytest.approx(0.98)
    assert lines[0].box == [[1.0, 2.0], [3.0, 2.0], [3.0, 4.0], [1.0, 4.0]]


def test_fields_only_auto_fill_unambiguous_labeled_total() -> None:
    fields, warnings = _parse_receipt_fields(
        [
            OCRLine(text="카페 예시"),
            OCRLine(text="2026-03-04"),
            OCRLine(text="아메리카노 4,500원"),
            OCRLine(text="합계 12,500원"),
        ]
    )
    assert fields.merchant == "카페 예시"
    assert fields.date == "2026-03-04"
    assert fields.total == "12500"
    assert fields.items[0].name == "아메리카노"
    assert fields.items[0].amount == "4500"
    assert warnings == []


def test_multiple_total_candidates_remain_for_manual_review() -> None:
    fields, warnings = _parse_receipt_fields(
        [OCRLine(text="매장"), OCRLine(text="합계 100원"), OCRLine(text="총액 100원")]
    )
    assert fields.total == ""
    assert any("여러 개" in warning for warning in warnings)


def test_item_parser_keeps_quantity_and_amount_as_candidates() -> None:
    fields, _ = _parse_receipt_fields(
        [OCRLine(text="카페"), OCRLine(text="아메리카노 2잔 9,000원"), OCRLine(text="합계 9,000원")]
    )
    assert fields.items == [
        ReceiptItem(
            name="아메리카노",
            quantity="2잔",
            amount="9000",
            raw_text="아메리카노 2잔 9,000원",
            ocr_line_indices=[1],
        )
    ]


def test_item_evidence_indices_keep_original_ocr_line_positions() -> None:
    fields, _ = _parse_receipt_fields(
        [
            OCRLine(text=""),
            OCRLine(text="카페"),
            OCRLine(text="커피 1,000원"),
            OCRLine(text="합계 1,000원"),
        ]
    )
    assert fields.items[0].ocr_line_indices == [2]


def test_arithmetic_does_not_adjust_discrepancy() -> None:
    result = check_arithmetic(
        ReceiptFields(total="1200", items=[ReceiptItem(amount="500"), ReceiptItem(amount="500")])
    )
    assert result["status"] == "mismatch"
    assert result["difference"] == "200"
    assert result["receipt_total"] == "1200"


def test_non_finite_or_excessive_money_values_need_review() -> None:
    assert main._money_value("NaN") is None
    assert main._money_value("1e100") is None


def test_arithmetic_needs_review_when_any_item_amount_is_missing() -> None:
    result = check_arithmetic(
        ReceiptFields(total="1000", items=[ReceiptItem(amount="1000"), ReceiptItem(name="unknown")])
    )
    assert result["status"] == "needs_review"
    assert "품목" in result["message"]


def test_csv_exports_only_reviewed_and_guards_spreadsheet_formulas() -> None:
    receipts = [
        ReceiptPayload(
            fields=ReceiptFields(
                merchant="=HYPERLINK()", total="100", items=[ReceiptItem(amount="100")]
            ),
            reviewed=True,
        ),
        ReceiptPayload(fields=ReceiptFields(merchant="미검토", total="200"), reviewed=False),
    ]
    csv_text = main.receipts_csv(receipts)
    assert "'=HYPERLINK()" in csv_text
    assert "미검토" not in csv_text


def test_export_validation_does_not_echo_an_api_key() -> None:
    api_key = "test-key-not-for-export"
    response = client.post(
        "/api/receipts/export.csv",
        json={
            "receipts": [
                {
                    "fields": {"merchant": "카페", "date": "2026-03-04", "total": "1000"},
                    "reviewed": True,
                    "gemini_api_key": api_key,
                }
            ]
        },
    )
    assert response.status_code == 422
    assert api_key not in response.text


def test_image_validation_rejects_non_image() -> None:
    response = client.post(
        "/api/receipts/ocr",
        files={"file": ("receipt.jpg", b"not an image", "image/jpeg")},
    )
    assert response.status_code == 400


def test_ocr_endpoint_preserves_cpu_result_without_model_download(monkeypatch: pytest.MonkeyPatch) -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")

    def fake_run(image: np.ndarray) -> tuple[list[OCRLine], str]:
        assert image.shape == (20, 20, 3)
        return [OCRLine(text="상점", box=[[1, 1], [3, 1], [3, 3], [1, 3]], score=0.8)], ""

    monkeypatch.setattr(main, "_run_ocr", fake_run)
    response = client.post(
        "/api/receipts/ocr",
        files={"file": ("receipt.png", buffer.getvalue(), "image/png")},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["ocr_text"] == "상점"
    assert body["ocr_lines"][0]["score"] == pytest.approx(0.8)
    assert body["recognition_model"] == main.OCR_RECOGNITION_MODEL


def test_root_and_local_assets_are_served() -> None:
    assert client.get("/").status_code == 200
    assert "영수증 정리" in client.get("/").text
    assert client.get("/app.js").status_code == 200


def test_export_and_summary_include_only_reviewed_receipts() -> None:
    batch = {
        "receipts": [
            {
                "fields": {
                    "merchant": "카페",
                    "date": "2026-03-04",
                    "total": "1200",
                    "expense_category": "식비",
                    "items": [],
                },
                "reviewed": True,
            },
            {
                "fields": {"merchant": "미검토", "date": "2026-03-04", "total": "500"},
                "reviewed": False,
            },
        ]
    }
    summary = client.post("/api/receipts/summary", json=batch).json()
    assert summary["total"] == "1200"
    assert summary["reviewed_count"] == 1
    assert summary["excluded_count"] == 1
    assert summary["by_month"] == {"2026-03": "1200"}
    csv_response = client.post("/api/receipts/export.csv", json=batch)
    assert "카페" in csv_response.content.decode("utf-8-sig")
    assert "미검토" not in csv_response.content.decode("utf-8-sig")
    docx_response = client.post("/api/receipts/export.docx", json=batch)
    assert docx_response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(docx_response.content)) as report:
        contents = report.read("word/document.xml").decode("utf-8")
    assert "카페" in contents
    assert "미검토" not in contents


def test_gemini_request_is_blocked_without_external_transfer_consent() -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")
    response = client.post(
        "/api/receipts/gemini",
        data={
            "ocr_text": "synthetic",
            "fields_json": '{"merchant":"x"}',
            "arithmetic_json": "{}",
            "consent": "false",
        },
        files={"file": ("sample.png", buffer.getvalue(), "image/png")},
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Gemini 전송 동의가 필요합니다."


def test_gemini_request_requires_a_user_supplied_key_after_consent() -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")
    response = client.post(
        "/api/receipts/gemini",
        data={
            "ocr_text": "synthetic",
            "fields_json": '{"merchant":"x"}',
            "arithmetic_json": "{}",
            "consent": "true",
        },
        files={"file": ("sample.png", buffer.getvalue(), "image/png")},
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Gemini API 키를 입력하세요."


def test_gemini_review_uses_schema_without_exposing_key(monkeypatch: pytest.MonkeyPatch) -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")
    call: dict[str, object] = {}

    class FakeModels:
        def generate_content(self, **kwargs: object) -> SimpleNamespace:
            call.update(kwargs)
            return SimpleNamespace(text='{"issues":[],"summary":"원본을 확인하세요."}')

    class FakeClient:
        def __init__(self, *, api_key: str) -> None:
            call["api_key"] = api_key
            self.models = FakeModels()

    monkeypatch.setattr(genai, "Client", FakeClient)
    response = client.post(
        "/api/receipts/gemini",
        data={
            "ocr_text": "synthetic",
            "fields_json": '{"merchant":"x"}',
            "arithmetic_json": "{}",
            "consent": "true",
        },
        files={"file": ("sample.png", buffer.getvalue(), "image/png")},
        headers={"X-Gemini-Api-Key": "test-key-not-for-storage"},
    )
    assert response.status_code == 200
    assert response.json() == {"issues": [], "summary": "원본을 확인하세요."}
    assert call["model"] == "gemini-3.5-flash-lite"
    assert call["api_key"] == "test-key-not-for-storage"
    assert response.text.find("test-key-not-for-storage") == -1
    config = call["config"]
    assert config.response_mime_type == "application/json"
    assert config.response_schema == GeminiReview


def test_gemini_schema_requires_evidence_and_reason() -> None:
    schema = GeminiReview.model_json_schema()
    assert set(schema["required"]) == {"issues", "summary"}
    issue_schema = schema["$defs"]["GeminiIssue"]
    assert set(issue_schema["required"]) == {
        "field",
        "original_value",
        "suggested_value",
        "reason",
        "image_evidence",
    }
    assert issue_schema["additionalProperties"] is False
    with pytest.raises(ValidationError):
        GeminiReview.model_validate({"issues": [], "summary": "확인", "unexpected": "value"})
