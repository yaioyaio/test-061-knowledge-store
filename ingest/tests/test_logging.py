"""로깅 테스트 — 코딩 규칙 §1.5 규격 검증."""

from __future__ import annotations

import io
import json
import sys

from studio_ingest.logging import Logger, mask_secrets


def _capture(coro_factory):
    """stdout을 가로채 라인列表을 반환."""
    buf = io.StringIO()
    original = sys.stdout
    sys.stdout = buf
    try:
        coro_factory()
    finally:
        sys.stdout = original
    return buf.getvalue().strip().split("\n")


def test_info_produces_single_line_json() -> None:
    """info 이벤트가 JSON 한 줄로 직렬화되는지."""
    def run():
        Logger().info("test message")

    lines = _capture(run)
    assert len(lines) == 1
    event = json.loads(lines[0])
    for field in ("ts", "level", "svc", "msg"):
        assert field in event
    assert event["svc"] == "ingest"
    assert event["level"] == "info"


def test_error_includes_err_field() -> None:
    """error 레벨이 err 필드를 갖는지."""
    def run():
        Logger().error("connection failed", err=ValueError("timeout"))

    lines = _capture(run)
    event = json.loads(lines[0])
    assert event["level"] == "error"
    assert "err" in event


def test_correlation_fields_preserved() -> None:
    """상관 필드(traceId·jobId 등)가 순서대로 포함되는지."""
    def run():
        Logger().info(
            "job started",
            traceId="01J8ZK7R9W",
            jobId="job-01J8ZK5P8T",
            bucketId="bkt-01J8ZK4N2R",
        )

    lines = _capture(run)
    event = json.loads(lines[0])
    assert event["traceId"] == "01J8ZK7R9W"
    assert event["jobId"] == "job-01J8ZK5P8T"
    assert event["bucketId"] == "bkt-01J8ZK4N2R"


def test_mask_secrets_redacts() -> None:
    """시크릿 마스킹."""
    assert mask_secrets("password=hunter2") == "[REDACTED]"
    assert mask_secrets("Bearer token123") == "[REDACTED]"
    assert mask_secrets("normal message") == "normal message"
