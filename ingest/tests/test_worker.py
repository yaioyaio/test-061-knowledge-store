"""인제스트 워커 테스트 — 스텁 추출 + 상태 전이 검증.

실제 DB 연동은 통합 테스트 범위 (별도 파일, BUILD 태그).
"""

from __future__ import annotations

import pytest

from studio_ingest.worker import (
    IngestJob,
    IngestWorker,
    JobKind,
    JobState,
    SemanticNode,
)


def test_job_state_enum_values() -> None:
    """JobState가 DB 스키마 job_state 열거형과 일치하는지."""
    expected = {
        "queued",
        "running",
        "preview_ready",
        "committed",
        "failed",
        "cancelled",
    }
    actual = {s.value for s in JobState}
    assert actual == expected


def test_job_kind_enum_values() -> None:
    """JobKind가 DB 스키마 job_kind 열거형과 일치하는지."""
    expected = {"repository", "document", "note"}
    actual = {k.value for k in JobKind}
    assert actual == expected


def test_ingest_job_defaults() -> None:
    """IngestJob 기본값이 스키마 기본값과 일치하는지."""
    job = IngestJob(
        id="job-01J8ZK5P8T00000000000001",
        bucket_id="bkt-01J8ZK4N2R00000000001",
        kind=JobKind.DOCUMENT,
    )
    assert job.state == JobState.QUEUED
    assert job.preview is None
    assert job.skipped == []


def test_semantic_node_fields() -> None:
    """SemanticNode가 검수 큐 적재에 필요한 필드를 갖췄는지."""
    node = SemanticNode(
        gid="ws1:bucket:node1",
        label="테스트 노드",
        node_type="Decision",
        confidence_tag="EXTRACTED",
        confidence=0.95,
        source="test.md#L1",
    )
    assert node.gid
    assert node.confidence_tag == "EXTRACTED"
    assert 0.0 <= node.confidence <= 1.0


def test_worker_init() -> None:
    """워커 초기화가 로그 포함 동작하는지."""
    worker = IngestWorker(dsn="postgresql://localhost/test")
    assert worker.log is not None
    assert worker.dsn == "postgresql://localhost/test"


def test_extract_returns_empty_for_stub() -> None:
    """스텁 추출이 빈 결과를 반환하는지 (실제 LLM 연동 전)."""
    worker = IngestWorker(dsn="postgresql://localhost/test")
    job = IngestJob(
        id="job-test",
        bucket_id="bkt-test",
        kind=JobKind.DOCUMENT,
        source_ref="test.md",
    )
    nodes = worker._extract(job)
    assert nodes == []


# ── 문서 업로드 보안 테스트 (지시 10, API 명세 §4.5 v0.10) ────────────────


def test_read_source_text_rejects_outside_upload_root(tmp_path) -> None:
    """업로드 루트 밖 경로는 읽지 않고 빈 문자열을 반환하는지 (보안 가이드 §4.2)."""
    import os

    worker = IngestWorker(dsn="postgresql://localhost/test")

    # 임시 업로드 루트 생성
    upload_root = tmp_path / "uploads"
    upload_root.mkdir()
    os.environ["UPLOAD_ROOT"] = str(upload_root)

    # 루트 밖 파일 생성
    outside_file = tmp_path / "outside.md"
    outside_file.write_text("# 외부 파일\n", encoding="utf-8")

    job = IngestJob(
        id="job-test",
        bucket_id="bkt-test",
        kind=JobKind.DOCUMENT,
        source_ref=str(outside_file),
    )

    result = worker._read_source_text(job)
    assert result == ""

    # 환경변수 정리
    del os.environ["UPLOAD_ROOT"]


def test_read_source_text_rejects_symlink(tmp_path) -> None:
    """심링크는 읽지 않고 빈 문자열을 반환하는지 (보안 가이드 §4.2)."""
    import os

    worker = IngestWorker(dsn="postgresql://localhost/test")

    # 임시 업로드 루트 생성
    upload_root = tmp_path / "uploads"
    upload_root.mkdir()
    os.environ["UPLOAD_ROOT"] = str(upload_root)

    # 실제 파일과 심링크 생성
    real_file = upload_root / "real.md"
    real_file.write_text("# 실제 파일\n", encoding="utf-8")

    symlink = upload_root / "link.md"
    symlink.symlink_to(real_file)

    job = IngestJob(
        id="job-test",
        bucket_id="bkt-test",
        kind=JobKind.DOCUMENT,
        source_ref=str(symlink),
    )

    result = worker._read_source_text(job)
    assert result == ""

    # 환경변수 정리
    del os.environ["UPLOAD_ROOT"]


def test_read_source_text_accepts_inside_upload_root(tmp_path) -> None:
    """업로드 루트 안 파일은 정상적으로 읽는지."""
    import os

    worker = IngestWorker(dsn="postgresql://localhost/test")

    # 임시 업로드 루트 생성
    upload_root = tmp_path / "uploads"
    upload_root.mkdir()
    os.environ["UPLOAD_ROOT"] = str(upload_root)

    # 루트 안 파일 생성
    inside_file = upload_root / "inside.md"
    inside_file.write_text("# 내부 파일\n", encoding="utf-8")

    job = IngestJob(
        id="job-test",
        bucket_id="bkt-test",
        kind=JobKind.DOCUMENT,
        source_ref=str(inside_file),
    )

    result = worker._read_source_text(job)
    assert result == "# 내부 파일\n"

    # 환경변수 정리
    del os.environ["UPLOAD_ROOT"]