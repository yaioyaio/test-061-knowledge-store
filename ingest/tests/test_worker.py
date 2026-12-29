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
    SourceReadError,
    validate_schema_name,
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


def test_validate_schema_name_accepts_isolated_shape() -> None:
    """지시 99 D-85 — 격리 스키마 이름 형태(영문 소문자·숫자·밑줄)는 통과."""
    assert validate_schema_name("e2e_iso_a1b2c3d4e5f6") == "e2e_iso_a1b2c3d4e5f6"
    assert validate_schema_name("public") == "public"
    assert validate_schema_name("s_1") == "s_1"


def test_validate_schema_name_rejects_unsafe_values() -> None:
    """지시 99 D-85 — 어기면 시작을 거부한다. 조용히 기본 스키마로 돌아가지 않는다."""
    for bad in [
        "Public",          # 대문자
        "sch ema",         # 공백
        "sch-ema",         # 하이픈
        'sch"; DROP',      # 인용·세미콜론
        "스크림",           # 영문 소문자 아님
        "",                # 빈 값
        "1abc",            # 숫자로 시작 — 정규식은 통과시키지만 식별자는 Quote 필요
    ]:
        if bad == "1abc":
            # 식별자 인용으로 안전하므로 정규식은 통과시킨다 (숫자로 시작만 허용).
            assert validate_schema_name(bad) == bad
            continue
        with pytest.raises(ValueError):
            validate_schema_name(bad)


def test_worker_init_without_schema_keeps_default() -> None:
    """지시 99 D-85 — 스키마를 안 주면 기존 동작 그대로다 (운영 경로)."""
    worker = IngestWorker(dsn="postgresql://localhost/test")
    assert worker.db_schema is None


def test_worker_init_with_schema_keeps_value() -> None:
    """지시 99 D-85 — 준 스키마 이름을 그대로 보관한다."""
    worker = IngestWorker(dsn="postgresql://localhost/test",
                          db_schema="e2e_iso_a1b2c3d4e5f6")
    assert worker.db_schema == "e2e_iso_a1b2c3d4e5f6"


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


# ── 문서 업로드 보안 테스트 (지시 10·11, API 명세 §4.5) ─────────────────


def _doc_job(source_ref: str) -> IngestJob:
    return IngestJob(
        id="job-test",
        bucket_id="bkt-test",
        kind=JobKind.DOCUMENT,
        source_ref=source_ref,
    )


def test_read_source_text_accepts_server_relative_ref(tmp_path, monkeypatch) -> None:
    """서버가 저장하는 형식 그대로의 상대 경로({jobId}/a.md)로 읽기 성공 (지시 11-A).

    서버 source_ref는 '{jobId}/{파일명}' 상대 경로다. 워커는 업로드 루트와
    조인한 뒤 realpath로 정규화해 읽는다 — 실행 폴더가 달라도 동작해야 한다.
    """
    upload_root = tmp_path / "uploads"
    job_dir = upload_root / "job-01J8ZK5P8T00000000000001"
    job_dir.mkdir(parents=True)
    (job_dir / "a.md").write_text("# 서버 업로드 문서\n", encoding="utf-8")

    monkeypatch.setenv("UPLOAD_ROOT", str(upload_root))
    worker = IngestWorker(dsn="postgresql://localhost/test")

    job = _doc_job("job-01J8ZK5P8T00000000000001/a.md")
    assert worker._read_source_text(job) == "# 서버 업로드 문서\n"


def test_read_source_text_rejects_absolute_ref(tmp_path, monkeypatch) -> None:
    """절대 경로 ref는 거부 — SourceReadError (지시 11-A)."""
    upload_root = tmp_path / "uploads"
    upload_root.mkdir()
    outside = tmp_path / "outside.md"
    outside.write_text("# 외부\n", encoding="utf-8")

    monkeypatch.setenv("UPLOAD_ROOT", str(upload_root))
    worker = IngestWorker(dsn="postgresql://localhost/test")

    with pytest.raises(SourceReadError):
        worker._read_source_text(_doc_job(str(outside)))


def test_read_source_text_rejects_dotdot(tmp_path, monkeypatch) -> None:
    """'..' 마디 포함 ref는 거부 — SourceReadError (지시 11-A, 경로 순회)."""
    upload_root = tmp_path / "uploads"
    job_dir = upload_root / "job-x"
    job_dir.mkdir(parents=True)
    (job_dir / "a.md").write_text("# 안\n", encoding="utf-8")
    (tmp_path / "secret.md").write_text("# 밖\n", encoding="utf-8")

    monkeypatch.setenv("UPLOAD_ROOT", str(upload_root))
    worker = IngestWorker(dsn="postgresql://localhost/test")

    # job-x/../../secret.md → 루트 밖
    with pytest.raises(SourceReadError):
        worker._read_source_text(_doc_job("job-x/../../secret.md"))


def test_read_source_text_rejects_symlink(tmp_path, monkeypatch) -> None:
    """심링크는 거부 — SourceReadError (지시 11-A, 합친 경로 기준)."""
    upload_root = tmp_path / "uploads"
    job_dir = upload_root / "job-x"
    job_dir.mkdir(parents=True)
    real = tmp_path / "real.md"
    real.write_text("# 실제\n", encoding="utf-8")
    (job_dir / "link.md").symlink_to(real)

    monkeypatch.setenv("UPLOAD_ROOT", str(upload_root))
    worker = IngestWorker(dsn="postgresql://localhost/test")

    with pytest.raises(SourceReadError):
        worker._read_source_text(_doc_job("job-x/link.md"))


def test_read_source_text_missing_file_raises(tmp_path, monkeypatch) -> None:
    """파일 없으면 SourceReadError — 조용한 빈 결과 아님 (지시 11-C)."""
    upload_root = tmp_path / "uploads"
    upload_root.mkdir()

    monkeypatch.setenv("UPLOAD_ROOT", str(upload_root))
    worker = IngestWorker(dsn="postgresql://localhost/test")

    with pytest.raises(SourceReadError):
        worker._read_source_text(_doc_job("job-x/nonexistent.md"))


def _note_job(source_ref: str) -> IngestJob:
    return IngestJob(
        id="job-note-test",
        bucket_id="bkt-test",
        kind=JobKind.NOTE,
        source_ref=source_ref,
    )


def test_read_source_text_note_kind_accepts_rel_ref(tmp_path, monkeypatch) -> None:
    """노트 잡은 노트 루트 기준 상대 경로를 읽는다 (지시 57 D-43 (5))."""
    notes_root = tmp_path / "notes"
    bucket_dir = notes_root / "bkt-01J8ZK4N2R"
    bucket_dir.mkdir(parents=True)
    (bucket_dir / "note-abc.md").write_text("# 노트 제목\n\n본문\n", encoding="utf-8")
    monkeypatch.setenv("NOTES_ROOT", str(notes_root))

    worker = IngestWorker(dsn="postgresql://localhost/test")
    job = _note_job("bkt-01J8ZK4N2R/note-abc.md")

    assert "# 노트 제목" in worker._read_source_text(job)


def test_read_source_text_note_kind_rejects_absolute(tmp_path, monkeypatch) -> None:
    """노트 잡의 절대 경로 참조는 거부한다 — 서버 절대 경로를 싣지 않는 규칙."""
    notes_root = tmp_path / "notes"
    notes_root.mkdir()
    outside = tmp_path / "outside.md"
    outside.write_text("# 밖\n", encoding="utf-8")
    monkeypatch.setenv("NOTES_ROOT", str(notes_root))

    worker = IngestWorker(dsn="postgresql://localhost/test")

    with pytest.raises(SourceReadError):
        worker._read_source_text(_note_job(str(outside)))


def test_read_source_text_note_kind_rejects_outside_root(tmp_path, monkeypatch) -> None:
    """노트 루트 밖 경로('..' 포함)는 거부한다."""
    notes_root = tmp_path / "notes"
    notes_root.mkdir()
    monkeypatch.setenv("NOTES_ROOT", str(notes_root))

    worker = IngestWorker(dsn="postgresql://localhost/test")

    with pytest.raises(SourceReadError):
        worker._read_source_text(_note_job("bkt-x/../../outside.md"))


def test_read_source_text_repository_kind_unchanged(tmp_path) -> None:
    """저장소(repository) 잡의 로컬 경로 처리는 기존 방식 유지 (지시 10·11)."""
    f = tmp_path / "repo.md"
    f.write_text("# 저장소\n", encoding="utf-8")

    worker = IngestWorker(dsn="postgresql://localhost/test")
    job = IngestJob(
        id="job-repo",
        bucket_id="bkt-test",
        kind=JobKind.REPOSITORY,
        source_ref=str(f),
    )
    assert worker._read_source_text(job) == "# 저장소\n"


def test_upload_root_default_matches_server_repo_layout() -> None:
    """워커 기본 업로드 루트가 저장소 구조 기준 서버 폴더와 같은지 (지시 11-B).

    서버 기본값: 저장소 루트/server/uploads (서버는 저장소 루트에서 실행).
    워커 기본값: 이 모듈 위치에서 ../../server/uploads.
    두 값이 같은 절대 경로를 가리켜야 한다 — 실행 폴더가 달라도.
    """
    import os

    # 환경변수 없이 계산
    saved = os.environ.pop("UPLOAD_ROOT", None)
    try:
        worker = IngestWorker(dsn="postgresql://localhost/test")
        worker_root = os.path.realpath(worker._upload_root())

        # 저장소 루트 = 이 테스트 파일 기준 2단계 위 (ingest/tests/test_worker.py → 루트)
        here = os.path.dirname(os.path.abspath(__file__))
        repo_root = os.path.abspath(os.path.join(here, "..", ".."))
        server_root = os.path.realpath(os.path.join(repo_root, "server", "uploads"))

        assert worker_root == server_root, (
            f"워커 기본값({worker_root})과 서버 기본값({server_root}) 불일치"
        )
    finally:
        if saved is not None:
            os.environ["UPLOAD_ROOT"] = saved


def test_notes_root_default_matches_server() -> None:
    """워커 기본 노트 루트가 서버 기본값과 같은지 (지시 58 D-44).

    서버 기본값: 실행 폴더 기준 'ws-local/notes' — 서버는 저장소의 server 폴더에서
    실행되므로 실제 폴더는 저장소 루트/server/ws-local/notes 다.
    워커 기본값(단독 실행용): 이 모듈 위치에서 계산 — 같은 폴더를 가리켜야 한다.
    평상시에는 서버가 NOTES_ROOT를 항상 넘기므로 이 기본값은 단독 실행에만 쓰인다.
    """
    import os

    saved = os.environ.pop("NOTES_ROOT", None)
    try:
        worker = IngestWorker(dsn="postgresql://localhost/test")
        worker_root = os.path.realpath(worker._notes_root())

        # 저장소 루트 = 이 테스트 파일 기준 2단계 위 (ingest/tests/test_worker.py → 루트)
        here = os.path.dirname(os.path.abspath(__file__))
        repo_root = os.path.abspath(os.path.join(here, "..", ".."))
        server_root = os.path.realpath(os.path.join(repo_root, "server", "ws-local", "notes"))

        assert worker_root == server_root, (
            f"워커 기본 노트 루트({worker_root}) ≠ 서버 기본 노트 루트({server_root})"
        )
    finally:
        if saved is not None:
            os.environ["NOTES_ROOT"] = saved


def test_job_fails_on_source_read_error(monkeypatch, tmp_path) -> None:
    """소스 읽기 거부 시 잡이 failed로 끝나고 사유가 기록되는지 (지시 11-C).

    LLM이 활성인 상태로 만들어 _read_source_text까지 도달하게 한다.
    DB 연동 없이 _transition/_save_preview/_load_llm_setting을 모의하고,
    실패 사유에 경로 원문이 없는 것도 함께 검사한다 (보안).
    """
    transitions: list[tuple[str, str]] = []

    worker = IngestWorker(dsn="postgresql://localhost/test")

    def fake_transition(job_id: str, state, error: str = "") -> None:
        transitions.append((state.value, error))

    monkeypatch.setattr(worker, "_transition", fake_transition)
    monkeypatch.setattr(worker, "_save_preview", lambda job_id, preview: None)
    monkeypatch.setattr(
        worker,
        "_load_llm_setting",
        lambda: ("ollama", "http://localhost:11434", ""),
    )

    # LlmClient가 활성으로 보이게 — 추출 직전 _read_source_text에서 거부된다
    class _FakeClient:
        enabled = True

        def extract(self, text, source):
            raise AssertionError("읽기 거부 후 추출에 도달하면 안 됨")

    # 지시 38 D-31: 클라이언트는 (provider, endpoint, model) 으로 만든다.
    monkeypatch.setattr("studio_ingest.worker.LlmClient", lambda p, e, m="": _FakeClient())

    monkeypatch.setattr(
        worker,
        "_load_job",
        lambda job_id: IngestJob(
            id=job_id,
            bucket_id="bkt-test",
            kind=JobKind.DOCUMENT,
            source_ref="/etc/passwd",  # 절대 경로 — 거부 대상
        ),
    )

    code = worker.run_job("job-fail-test")
    assert code == 1

    # queued→running 전이 후, 실패 전이가 사유와 함께 발생
    states = [s for s, _ in transitions]
    assert "running" in states
    assert "failed" in states

    # 실패 사유에 경로 원문이 없어야 함 (보안)
    failed_errors = [e for s, e in transitions if s == "failed"]
    assert failed_errors, "failed 전이에 사유가 없음"
    for err in failed_errors:
        assert "/etc/passwd" not in err
        assert err  # 사유가 비어 있지 않음

# ── 지시 22: gid 형식 테스트 / 지시 60 D-46: 문서·노트 결정적 gid ───────────


def test_make_doc_gid_format() -> None:
    """gid가 3마디이고 가운데가 버킷 ID인지 (지시 22 D-1, 지시 60 D-46)."""
    from studio_ingest.worker import make_doc_gid

    ws_id = "ws-01H2ZK8S4X"
    bkt_id = "bkt-01H2ZK8S4Y"
    gid = make_doc_gid(ws_id, bkt_id, "note", f"{bkt_id}/note-X.md", "개념", "스토어 분할")

    parts = gid.split(":")
    assert len(parts) == 3, f"gid가 3마디가 아님: {gid}"
    assert parts[0] == ws_id
    assert parts[1] == bkt_id  # 가운데는 버킷 ID
    assert parts[2]  # 결정적 26자 붙음


def test_make_doc_gid_invalid_raises() -> None:
    """정규식 불일치 시 예외 (지시 22 D-1) — make_etl_gid가 검사한다."""
    from studio_ingest.repo_etl import RepoEtlError
    from studio_ingest.worker import make_doc_gid

    # 워크스페이스에 콜론 (4마디가 됨)
    with pytest.raises(RepoEtlError):
        make_doc_gid("ws:extra", "bkt", "note", "b/n.md", "개념", "라벨")

    # 빈 문자열
    with pytest.raises(RepoEtlError):
        make_doc_gid("", "bkt", "note", "b/n.md", "개념", "라벨")


def test_make_doc_gid_same_note_twice_same_gid() -> None:
    """같은 노트·같은 추출 결과를 두 번 처리하면 gid가 모두 같다 (지시 60 D-46)."""
    from studio_ingest.worker import make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    ref = f"{bkt_id}/note-ABC.md"
    first = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "스토어 분할 규칙")
    second = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "스토어 분할 규칙")
    assert first == second


def test_make_doc_gid_label_normalization() -> None:
    """라벨의 대소문자·공백·NFC 차이는 같은 gid (지시 60 D-46)."""
    from studio_ingest.worker import make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    ref = f"{bkt_id}/note-ABC.md"
    base = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "Store Split")

    # 대소문자 차이 (casefold)
    assert make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "store split") == base
    # 앞뒤 공백·연속 공백
    assert make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "  store   split ") == base
    # 유니코드 NFC — 분해형(e + ◌́)과 합성형(é)은 같은 글자로 본다
    decomposed = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "cafe\u0301 split")
    composed = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "café split")
    assert decomposed == composed


def test_make_doc_gid_different_type_different_gid() -> None:
    """유형이 다르면 다른 gid (지시 60 D-46)."""
    from studio_ingest.worker import make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    ref = f"{bkt_id}/note-ABC.md"
    concept = make_doc_gid(ws_id, bkt_id, "note", ref, "개념", "스토어 분할")
    decision = make_doc_gid(ws_id, bkt_id, "note", ref, "결정", "스토어 분할")
    assert concept != decision


def test_make_doc_gid_different_note_different_gid() -> None:
    """다른 노트(다른 source_ref)는 다른 gid (지시 60 D-46)."""
    from studio_ingest.worker import make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    first = make_doc_gid(ws_id, bkt_id, "note", f"{bkt_id}/note-AAA.md", "개념", "스토어 분할")
    second = make_doc_gid(ws_id, bkt_id, "note", f"{bkt_id}/note-BBB.md", "개념", "스토어 분할")
    assert first != second


def test_make_doc_gid_document_same_filename_same_gid() -> None:
    """문서는 잡 ID가 달라도 파일명이 같으면 같은 gid (지시 60 D-46).

    문서 source_ref는 '{jobId}/{파일명}' — 업로드마다 잡 ID가 달라지므로
    파일명만 source_id에 쓴다.
    """
    from studio_ingest.worker import make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    first = make_doc_gid(ws_id, bkt_id, "document", "job-AAAA/spec.md", "개념", "게이트웨이 설계")
    second = make_doc_gid(ws_id, bkt_id, "document", "job-BBBB/spec.md", "개념", "게이트웨이 설계")
    assert first == second

    # 다른 파일명이면 다른 gid
    other = make_doc_gid(ws_id, bkt_id, "document", "job-AAAA/other.md", "개념", "게이트웨이 설계")
    assert other != first


def test_make_doc_gid_matches_etl_gid_hash() -> None:
    """해시·인코딩은 make_etl_gid를 그대로 쓴다 — 같은 입력이면 같은 결과 (지시 60 D-46)."""
    from studio_ingest.repo_etl import make_etl_gid
    from studio_ingest.worker import doc_source_id, make_doc_gid

    ws_id, bkt_id = "ws-test", "bkt-test"
    gid = make_doc_gid(ws_id, bkt_id, "note", f"{bkt_id}/note-ABC.md", "개념", "스토어 분할")
    expected = make_etl_gid(
        ws_id, bkt_id, "개념",
        doc_source_id("note", f"{bkt_id}/note-ABC.md", "개념", "스토어 분할"),
    )
    assert gid == expected


def test_doc_gid_passes_gid_pattern() -> None:
    """결정적 gid가 GID_PATTERN을 통과한다 (지시 22 D-1)."""
    from studio_ingest.worker import GID_PATTERN, make_doc_gid

    for label, kind, ref in [
        ("스토어 분할", "note", "bkt-X/note-A.md"),
        ("GateWay 설계", "document", "job-Z/spec.md"),
        ("이름 없는", "note", "bkt-X/note-B.md"),
    ]:
        gid = make_doc_gid("ws-01H2ZK8S4X", "bkt-01H2ZK8S4Y", kind, ref, "개념", label)
        assert GID_PATTERN.match(gid), f"정규식 불일치: {kind} {label}"


def test_extract_dedups_gid_within_one_result(monkeypatch: pytest.MonkeyPatch) -> None:
    """한 추출 결과 안에서 같은 gid가 둘 이상이면 첫 번째만 남는다 (지시 60 D-46)."""
    from studio_ingest.llm import ExtractionNode, ExtractionResult

    worker = IngestWorker(dsn="postgresql://localhost/test")

    monkeypatch.setattr(worker, "_transition", lambda job_id, state, error="": None)
    monkeypatch.setattr(worker, "_save_preview", lambda job_id, preview: None)
    monkeypatch.setattr(
        worker, "_load_llm_setting", lambda: ("ollama", "http://localhost:11434", ""),
    )

    class _FakeClient:
        enabled = True

        def extract(self, text, source):
            # 같은 라벨·유형·문장 — 결정적 gid라 완전히 같은 노드가 두 개 나온다
            node = ExtractionNode(
                label="스토어 분할", node_type="개념", confidence_tag="EXTRACTED",
                confidence=0.9, source="본문", excerpt="문장",
            )
            return ExtractionResult(nodes=[node, node], skipped=[])

    monkeypatch.setattr("studio_ingest.worker.LlmClient", lambda p, e, m="": _FakeClient())
    monkeypatch.setattr(
        worker, "_get_workspace_id", lambda bucket_id: "ws-test",
    )
    monkeypatch.setattr(
        worker, "_read_source_text", lambda job: "문장",
    )
    monkeypatch.setattr(
        worker, "_load_job",
        lambda job_id: IngestJob(
            id=job_id, bucket_id="bkt-test", kind=JobKind.NOTE,
            source_ref="bkt-test/note-ABC.md",
        ),
    )

    # 저장된 미리보기를 가로챈다 — 가로채기 전에 실행하면 노드를 볼 수 없다
    saved: list[dict] = []
    monkeypatch.setattr(worker, "_save_preview", lambda job_id, preview: saved.append(preview))

    code = worker.run_job("job-dedup-test")
    assert code == 0
    assert saved, "미리보기가 저장되지 않음"
    nodes = saved[-1]["nodes"]
    assert len(nodes) == 1, f"중복 gid 제거 후 노드 수 = {len(nodes)}, 기대 1"
    assert nodes[0]["gid"]


def test_database_url_required(monkeypatch: pytest.MonkeyPatch) -> None:
    """DATABASE_URL 없을 때 종료 코드 2 (지시 22-3)."""
    import os
    import sys

    from studio_ingest.__main__ import main

    # 환경변수 제거
    monkeypatch.delenv("DATABASE_URL", raising=False)

    # 인자 제공 (run job-xxx)
    monkeypatch.setattr(sys, "argv", ["studio_ingest", "run", "job-test"])

    code = main()
    assert code == 2


def test_safe_error_message_hides_dsn() -> None:
    """접속 문자열 모양이 든 예외는 error_detail에 '://'가 없어야 함 (지시 23 A3)."""
    from studio_ingest.worker import safe_error_message

    # DB 드라이버 스타일 예외 — 접속 문자열이 메시지에 섞임
    class DriverError(Exception):
        pass

    e = DriverError("connection failed: postgresql://user:pass@db:5432/knowledge")
    msg = safe_error_message(e)
    assert "://" not in msg, f"접속 문자열 노출: {msg}"
    assert "user" not in msg
    assert "DriverError" in msg


def test_safe_error_message_keeps_our_exceptions() -> None:
    """우리 예외(SourceReadError)의 메시지는 그대로 허용 (지시 23 A3)."""
    from studio_ingest.worker import SourceReadError, safe_error_message

    e = SourceReadError("소스 참조 없음")
    msg = safe_error_message(e)
    assert "소스 참조 없음" in msg
    assert "://" not in msg


def test_run_job_failed_detail_no_dsn(monkeypatch) -> None:
    """실행 중 접속 문자열 모양 예외가 나면 error_detail에 '://'가 없음 (지시 23 A3)."""
    from studio_ingest import worker as worker_mod

    captured: dict[str, str] = {}

    class DriverError(Exception):
        pass

    def fake_load_job(self, job_id):  # type: ignore[no-untyped-def]
        return worker_mod.IngestJob(
            id=job_id,
            bucket_id="bkt-01H2ZK8S4X00000000000001",
            kind=worker_mod.JobKind.DOCUMENT,
        )

    def fake_extract(self, job):  # type: ignore[no-untyped-def]
        # 접속 문자열이 섞인 드라이버 예외를 던진다
        raise DriverError("connection failed: postgresql://user:pass@db:5432/knowledge")

    def fake_transition(self, job_id, state, error=""):  # type: ignore[no-untyped-def]
        if state == worker_mod.JobState.FAILED:
            captured["error"] = error

    monkeypatch.setattr(worker_mod.IngestWorker, "_load_job", fake_load_job)
    monkeypatch.setattr(worker_mod.IngestWorker, "_extract", fake_extract)
    monkeypatch.setattr(worker_mod.IngestWorker, "_transition", fake_transition)

    worker = worker_mod.IngestWorker("postgresql://invalid@localhost/db")
    code = worker.run_job("job-test-a3")

    assert code == 1
    assert "://" not in captured.get("error", ""), f"접속 문자열 노출: {captured.get('error')}"
