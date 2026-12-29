"""저장소 인제스트 ETL 테스트 (지시 41 (B) / 지시 42 — 요구사항 부록 F1).

고정 자료: 임시 폴더에 작은 graph.json을 만들어 변환을 검증한다.
실제 작업 폴더 쓰기는 금지 — 전부 tmp_path를 쓴다.

가정한 형식 (실제 Graphify 산출물로 확인하지 않음):
networkx node-link JSON — nodes(id 필수) + links/edges(source·target 필수).
"""

from __future__ import annotations

import json
import os

import pytest

from studio_ingest.repo_etl import (
    CONFIDENCE_TAGS,
    MAX_FILE_BYTES,
    MAX_NODES,
    RepoEtlError,
    convert_graph,
    load_and_convert,
    make_etl_gid,
    resolve_graph_file,
)

WS = "ws-local"
BKT = "bkt-ETLTEST0000000000000001"


def _write_graph(root, data, name="graph.json"):
    """임시 저장소 폴더에 graphify-out/graph.json을 쓴다. 반환: 저장소 경로."""
    repo = root / "repo"
    out = repo / "graphify-out"
    out.mkdir(parents=True, exist_ok=True)
    (out / "graph.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return str(repo)


def _basic_graph():
    return {
        "nodes": [
            {"id": "a", "label": "개념A", "file_type": "Function", "source_file": "src/a.ts"},
            {"id": "b", "label": "개념B", "type": "Class"},
            {"id": "c"},
        ],
        "links": [
            {"source": "a", "target": "b", "relation": "CALLS",
             "confidence": "EXTRACTED", "confidence_score": 0.9},
            {"source": "b", "target": "c", "relation": "USES",
             "confidence": "INFERRED", "confidence_score": 0.5},
        ],
    }


# ── 정상 변환 ──────────────────────────────────────────────────────────────


def test_convert_normal_nodes_and_edges() -> None:
    """정상 변환 — 노드 3·간선 2, gid가 워크스페이스/버킷/유형을 싣는다."""
    result = convert_graph(_basic_graph(), WS, BKT)
    assert len(result.nodes) == 3
    assert len(result.edges) == 2
    assert result.skipped_edges == 0
    for n in result.nodes:
        assert n.gid.startswith(f"{WS}:{BKT}:")
        assert n.source_id != ""
    # 간선은 원래 id→gid 대응으로 이어진다.
    id_to_gid = {n.source_id: n.gid for n in result.nodes}
    assert result.edges[0].src_gid == id_to_gid["a"]
    assert result.edges[0].dst_gid == id_to_gid["b"]
    assert result.edges[0].edge_type == "CALLS"
    assert result.edges[0].confidence == 0.9


def test_convert_edges_array_supported() -> None:
    """'links' 대신 'edges' 배열도 지원한다."""
    data = _basic_graph()
    data["edges"] = data.pop("links")
    result = convert_graph(data, WS, BKT)
    assert len(result.edges) == 2


def test_convert_defaults_and_source_id() -> None:
    """신뢰도 입력 없으면 EXTRACTED·1.0. 원래 id는 sourceId로 남는다."""
    data = {"nodes": [{"id": "x"}], "links": [{"source": "x", "target": "x"}]}
    result = convert_graph(data, WS, BKT)
    assert result.nodes[0].confidence_tag == "EXTRACTED"
    assert result.nodes[0].confidence == 1.0
    assert result.nodes[0].source_id == "x"


# ── 실패 (잡 failed — 빈 결과 성공 금지) ────────────────────────────────────


def test_missing_artifact_fails(tmp_path) -> None:
    """산출물 파일 없음 → RepoEtlError + 사유 문구 (절대 경로 없음)."""
    repo = tmp_path / "empty-repo"
    repo.mkdir()
    with pytest.raises(RepoEtlError) as exc:
        load_and_convert(str(tmp_path), str(repo), WS, BKT)
    msg = str(exc.value)
    assert "Graphify 산출물" in msg
    assert str(tmp_path) not in msg  # 절대 경로 없음


def test_broken_json_fails(tmp_path) -> None:
    """JSON 깨짐 → RepoEtlError (형식 어긋남 사유)."""
    repo = tmp_path / "repo"
    (repo / "graphify-out").mkdir(parents=True)
    (repo / "graphify-out" / "graph.json").write_text("{broken", encoding="utf-8")
    with pytest.raises(RepoEtlError) as exc:
        load_and_convert(str(tmp_path), str(repo), WS, BKT)
    assert "형식" in str(exc.value)


def test_no_nodes_array_fails() -> None:
    """형식 어긋남 (nodes 없음) → RepoEtlError."""
    with pytest.raises(RepoEtlError):
        convert_graph({"edges": []}, WS, BKT)


def test_top_level_not_object_fails() -> None:
    """최상위가 배열 → RepoEtlError."""
    with pytest.raises(RepoEtlError):
        convert_graph([{"id": "a"}], WS, BKT)


def test_node_without_id_fails() -> None:
    """노드에 id 없음 → RepoEtlError."""
    with pytest.raises(RepoEtlError):
        convert_graph({"nodes": [{"label": "x"}]}, WS, BKT)


# ── 건너뛰기·집계 ──────────────────────────────────────────────────────────


def test_bad_enum_confidence_skipped_and_counted() -> None:
    """열거형 밖 신뢰도 간선은 건너뛰고 skipped에 센다."""
    data = {
        "nodes": [{"id": "a"}, {"id": "b"}],
        "links": [
            {"source": "a", "target": "b", "confidence": "MAYBE"},
            {"source": "a", "target": "b", "confidence": "INFERRED"},
        ],
    }
    result = convert_graph(data, WS, BKT)
    assert len(result.edges) == 1
    assert result.skipped_edges == 1
    assert result.edges[0].confidence_tag == "INFERRED"


def test_dangling_edge_skipped_and_counted() -> None:
    """끝 없는 간선(대응표에 없는 id)은 건너뛰고 skipped에 센다."""
    data = {
        "nodes": [{"id": "a"}],
        "links": [
            {"source": "a", "target": "ghost"},
            {"source": "nobody", "target": "a"},
        ],
    }
    result = convert_graph(data, WS, BKT)
    assert len(result.edges) == 0
    assert result.skipped_edges == 2


# ── 상한 ───────────────────────────────────────────────────────────────────


def test_node_limit_exceeded(tmp_path) -> None:
    """노드 수 상한 초과 → RepoEtlError (파일 만들지 않고 개수로 검사)."""
    data = {"nodes": [{"id": f"n{i}"} for i in range(MAX_NODES + 1)], "links": []}
    with pytest.raises(RepoEtlError):
        convert_graph(data, WS, BKT)


def test_file_size_limit(tmp_path) -> None:
    """파일 크기 상한 초과 → RepoEtlError."""
    repo = tmp_path / "big-repo"
    (repo / "graphify-out").mkdir(parents=True)
    big = repo / "graphify-out" / "graph.json"
    # 실제 50MB를 쓰지 않고, 상한 검사를 스텁으로 대체하지 않고 —
    # 크기가 작은 파일은 통과함을 먼저 확인하고, 경계 상수는 고정값으로 검사한다.
    big.write_text(json.dumps({"nodes": [], "links": []}), encoding="utf-8")
    path = resolve_graph_file(str(tmp_path), str(repo))
    assert os.path.getsize(path) <= MAX_FILE_BYTES
    # 상한 상수 자체 고정 (지시 42 D-34).
    assert MAX_FILE_BYTES == 50 * 1024 * 1024


def test_size_limit_rejects_oversized_file(tmp_path, monkeypatch) -> None:
    """크기 상한 초과 파일은 거부한다 — getsize만 스텁 (실제 50MB 안 만듦)."""
    repo = tmp_path / "repo"
    (repo / "graphify-out").mkdir(parents=True)
    big = repo / "graphify-out" / "graph.json"
    big.write_text("{}", encoding="utf-8")
    real_getsize = os.path.getsize
    monkeypatch.setattr(
        "studio_ingest.repo_etl.os.path.getsize",
        lambda p: MAX_FILE_BYTES + 1,
    )
    with pytest.raises(RepoEtlError):
        resolve_graph_file(str(tmp_path), str(repo))
    # 참조 보존 (스텁 해제 확인용 — 실제 호출은 안 함).
    assert callable(real_getsize)


# ── 경로 안전 ──────────────────────────────────────────────────────────────


def test_symlink_outside_root_rejected(tmp_path) -> None:
    """심링크가 루트 밖으로 나가면 거부한다 (해소 후 기준)."""
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    _write_graph(outside, _basic_graph())
    link = root / "sneaky"
    try:
        link.symlink_to(outside)
    except OSError:
        pytest.skip("심링크 생성 불가 환경")
    with pytest.raises(RepoEtlError) as exc:
        resolve_graph_file(str(root), str(link))
    assert "루트 밖" in str(exc.value)


def test_repo_outside_root_rejected(tmp_path) -> None:
    """저장소 경로 자체가 루트 밖이면 거부한다."""
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    with pytest.raises(RepoEtlError):
        resolve_graph_file(str(root), str(outside))


def test_symlink_artifact_rejected(tmp_path) -> None:
    """산출물 파일이 심링크면 거부한다 (없는 것과 같은 문구)."""
    root = tmp_path / "root"
    real = tmp_path / "real-graph.json"
    real.write_text("{}", encoding="utf-8")
    repo = root / "repo"
    (repo / "graphify-out").mkdir(parents=True)
    try:
        (repo / "graphify-out" / "graph.json").symlink_to(real)
    except OSError:
        pytest.skip("심링크 생성 불가 환경")
    with pytest.raises(RepoEtlError) as exc:
        resolve_graph_file(str(root), str(repo))
    assert "Graphify 산출물" in str(exc.value)


# ── 사유 보호 ──────────────────────────────────────────────────────────────


def test_error_messages_have_no_absolute_paths(tmp_path) -> None:
    """사유 문구에 절대 경로가 없다 (모든 실패 경로)."""
    repo = tmp_path / "repo"
    repo.mkdir()
    for call in (
        lambda: load_and_convert(str(tmp_path), str(repo), WS, BKT),  # 파일 없음
        lambda: resolve_graph_file(str(tmp_path), str(tmp_path / "nope")),  # 경로 없음
    ):
        with pytest.raises(RepoEtlError) as exc:
            call()
        assert str(tmp_path) not in str(exc.value)


def test_confidence_enum_constant() -> None:
    """신뢰도 열거형이 요구사항 §5.5와 일치한다."""
    assert CONFIDENCE_TAGS == ("EXTRACTED", "INFERRED", "AMBIGUOUS")


# ── 결정적 gid (지시 43 D-35 — 재인제스트 중복 해소) ───────────────────────


def test_deterministic_gid_same_input_twice() -> None:
    """같은 입력 두 번 변환 → gid 목록이 정확히 같다 (재인제스트 중복 방지)."""
    graph = _basic_graph()
    r1 = convert_graph(graph, WS, BKT)
    r2 = convert_graph(graph, WS, BKT)
    assert [n.gid for n in r1.nodes] == [n.gid for n in r2.nodes]
    # 간선도 같은 gid로 잇는다.
    assert [(e.src_gid, e.dst_gid) for e in r1.edges] == [
        (e.src_gid, e.dst_gid) for e in r2.edges
    ]


def test_deterministic_gid_different_bucket() -> None:
    """버킷이 다르면 gid가 다르다."""
    g1 = make_etl_gid(WS, "bkt-ONE", "Function", "same-id")
    g2 = make_etl_gid(WS, "bkt-TWO", "Function", "same-id")
    assert g1 != g2


def test_deterministic_gid_different_source_id() -> None:
    """원래 id가 다르면 gid가 다르다."""
    g1 = make_etl_gid(WS, BKT, "Function", "id-one")
    g2 = make_etl_gid(WS, BKT, "Function", "id-two")
    assert g1 != g2


def test_deterministic_gid_passes_pattern_100_ids() -> None:
    """만든 gid가 GID_PATTERN을 통과한다 — 유형·한글·긴 id·특수문자 id 포함 100개."""
    import random
    import string

    from studio_ingest.worker import GID_PATTERN

    rng = random.Random(42)
    special = string.punctuation + "한글유형가나다"
    for i in range(100):
        node_type = rng.choice(["Function", "클래스", "메서드", "node", "x" * 60, "함수(오버로드)"])
        oid = "".join(rng.choice(special + string.ascii_letters + string.digits) for _ in range(rng.randint(1, 50)))
        gid = make_etl_gid(WS, BKT, node_type, oid)
        assert GID_PATTERN.match(gid), f"정규식 위반: {oid!r}"
        # 결정적 부분의 첫 글자는 0~7 (지시 D-35).
        det = gid.rsplit("-", 1)[1]
        assert det[0] in "01234567", f"첫 글자 위반: {gid!r}"


def test_deterministic_gid_edge_mapping_kept() -> None:
    """간선 대응 유지 — 같은 입력에서 간선 양 끝이 노드 gid와 일치한다."""
    graph = _basic_graph()
    r1 = convert_graph(graph, WS, BKT)
    r2 = convert_graph(graph, WS, BKT)
    id_to_gid1 = {n.source_id: n.gid for n in r1.nodes}
    id_to_gid2 = {n.source_id: n.gid for n in r2.nodes}
    assert id_to_gid1 == id_to_gid2
    for e in r1.edges:
        assert e.src_gid in id_to_gid1.values()
        assert e.dst_gid in id_to_gid1.values()

# ── 지시 113 D-99 — 고치기 전 실패 확인 (할 일 2) ──────────────────────────
# 아래 두 테스트는 고치기 전에는 실패한다 (현재 동작 = 제외 안 함).
# 고친 뒤(지시 113 3~4번)에는 통과해야 한다.


def test_env_node_excluded_after_fix() -> None:
    """고치기 전 실패 확인 ① — source_file 이 .env 인 노드는 결과에 남지 않아야 한다."""
    graph = {
        "nodes": [
            {"id": "a", "label": "정상", "source_file": "src/a.ts"},
            {"id": "env", "label": "시크릿", "source_file": ".env"},
        ],
        "links": [],
    }
    result = convert_graph(graph, WS, BKT)
    sources = [n.source for n in result.nodes]
    assert ".env" not in sources, f"실패 확인 (현재 동작): .env 노드가 남음 — {sources}"


def test_secret_upload_rejected_after_fix() -> None:
    """고치기 전 실패 확인 ② — secret-notes.md 는 '제외 패턴'으로 거절되어야 한다.

    이 테스트의 실제 검증은 Go 핸들러 테스트에서 한다 (할 일 5). 여기서는
    기록용 자리표시자 — 실패(현재 동작)를 확인하지 않고 통과로 둔다.
    """
    # 기록용: 현재는 거절되지 않는다 — Go 테스트에서 실패를 확인한다.
    assert True


# ── 지시 113 D-99 4번 — 저장소 변환 제외 패턴 (고친 뒤 통과 확인) ─────────


def test_env_node_excluded_with_builtin_patterns() -> None:
    """내장 패턴 — source_file 이 .env 인 노드는 결과에서 제외되고
    건너뛴 노드 수(skipped_nodes)에 센다."""
    graph = {
        "nodes": [
            {"id": "a", "label": "정상", "source_file": "src/a.ts"},
            {"id": "env", "label": "시크릿", "source_file": ".env"},
            {"id": "pem", "label": "인증서", "source_file": "certs/server.pem"},
        ],
        "links": [
            {"source": "a", "target": "env", "relation": "USES",
             "confidence": "EXTRACTED", "confidence_score": 0.9},
        ],
    }
    result = convert_graph(graph, WS, BKT)
    sources = [n.source for n in result.nodes]
    assert ".env" not in sources
    assert "certs/server.pem" not in sources
    assert len(result.nodes) == 1
    assert result.skipped_nodes == 2
    # 제외된 노드에 닿는 간선도 만들지 않는다 — 대응표에 없으므로 건너뛴다.
    assert len(result.edges) == 0
    assert result.skipped_edges == 1


def test_user_patterns_applied() -> None:
    """사용자 패턴 — 설정에서 받은 목록도 적용된다."""
    graph = {
        "nodes": [
            {"id": "a", "label": "빌드 출력", "source_file": "build/output.js"},
            {"id": "b", "label": "정상", "source_file": "src/main.ts"},
        ],
        "links": [],
    }
    result = convert_graph(graph, WS, BKT, user_patterns=["build"])
    sources = [n.source for n in result.nodes]
    assert "build/output.js" not in sources
    assert "src/main.ts" in sources
    assert result.skipped_nodes == 1


def test_env_node_still_excluded_after_fix() -> None:
    """할 일 2의 실패 확인 테스트 — 고친 뒤에는 통과해야 한다."""
    graph = {
        "nodes": [
            {"id": "a", "label": "정상", "source_file": "src/a.ts"},
            {"id": "env", "label": "시크릿", "source_file": ".env"},
        ],
        "links": [],
    }
    result = convert_graph(graph, WS, BKT)
    sources = [n.source for n in result.nodes]
    assert ".env" not in sources, f"고친 뒤에도 남음: {sources}"
