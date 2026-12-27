"""Problem Details 테스트 — API 명세 §2.4 규격 검증."""

from __future__ import annotations

import json

from studio_ingest.problem import (
    BASE_URL,
    CODE_BUCKET_NOT_FOUND,
    CODE_INTERNAL_ERROR,
    CODE_STORE_BUSY,
    Problem,
    new,
)


def test_new_builds_documented_shape() -> None:
    """New가 API 명세 §2.4 예시 형식을 만드는지."""
    p = new(CODE_STORE_BUSY, 409)
    assert p.type == BASE_URL + CODE_STORE_BUSY
    assert p.title == "Store Busy"
    assert p.status == 409


def test_to_dict_omits_empty_fields() -> None:
    """빈 필드가 딕셔너리에 포함되지 않는지 (omitempty)."""
    p = new(CODE_INTERNAL_ERROR, 500)
    d = p.to_dict()
    assert "detail" not in d
    assert "instance" not in d
    assert "requirement" not in d
    assert "traceId" not in d


def test_to_dict_includes_all_fields() -> None:
    """모든 필드가 채워지면 전부 포함되는지."""
    p = Problem(
        type=BASE_URL + CODE_BUCKET_NOT_FOUND,
        title="Bucket Not Found",
        status=404,
        detail="버킷을 찾을 수 없습니다.",
        instance="/api/v1/buckets/bkt-01J8ZK4N2R",
        requirement="R-BKT",
        trace_id="01J8ZK7R9W",
    )
    d = p.to_dict()
    for key in ("type", "title", "status", "detail", "instance", "requirement", "traceId"):
        assert key in d


def test_to_json_is_valid_json() -> None:
    """JSON 문자열이 파싱 가능한지."""
    p = new(CODE_STORE_BUSY, 409)
    p.detail = "스토어가 바쁨"
    parsed = json.loads(p.to_json())
    assert parsed["status"] == 409
    assert parsed["detail"] == "스토어가 바쁨"
