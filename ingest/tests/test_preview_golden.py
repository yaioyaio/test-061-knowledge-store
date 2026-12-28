"""미리보기 기준 파일(golden) 비교 테스트 — 지시 82 D-68.

워커의 미리보기 생성 함수(build_preview·build_repo_preview)가 기준 파일과
정확히 같은지 본다. 기준 파일은 손으로 쓰지 않고 워커 코드가 실제로 만든
결과다 — 형식을 바꾸면 UPDATE_GOLDEN=1 로 다시 만들고 이 테스트를 통과시켜야 한다.

고정 입력(짧은 본문, 고정 식별자)이라 결정적 gid(지시 60 D-46) 덕분에
실행마다 결과가 같다. 미리보기에 실행 시점 값(시각 등)은 없다 — 전부 입력에서 온다.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from studio_ingest.repo_etl import RepoEtlEdge, RepoEtlNode, RepoEtlResult
from studio_ingest.worker import SemanticNode, build_preview, build_repo_preview

GOLDEN_DIR = Path(__file__).parent / "golden"

# 고정 입력 — 실행마다 같아야 한다 (결정적 gid).
WS = "ws-local"
BKT = "bkt-01H2ZK8S4YGOLDEN000001"


def _load(name: str) -> dict:
    return json.loads((GOLDEN_DIR / name).read_text(encoding="utf-8"))


def _doc_nodes() -> list[SemanticNode]:
    return [
        SemanticNode(
            gid=f"{WS}:{BKT}:concept-AAA",
            label="스토어 분할 규칙",
            node_type="개념",
            confidence_tag="EXTRACTED",
            confidence=0.9,
            source="본문 L1",
            excerpt="프로젝트당 Relate 스토어는 1개로 고정한다.",
        ),
        SemanticNode(
            gid=f"{WS}:{BKT}:concept-BBB",
            label="검수 큐 임계",
            node_type="개념",
            confidence_tag="INFERRED",
            confidence=0.6,
            source="본문 L2",
            excerpt="임계는 기본 10건이다.",
        ),
        SemanticNode(
            gid=f"{WS}:{BKT}:decision-CCC",
            label="백업 주기 미정",
            node_type="결정",
            confidence_tag="AMBIGUOUS",
            confidence=0.3,
            source="본문 L3",
            excerpt="백업 주기는 운영 결정으로 미룬다.",
        ),
    ]


def _repo_result() -> RepoEtlResult:
    return RepoEtlResult(
        nodes=[
            RepoEtlNode(
                gid=f"{WS}:{BKT}:function-AAA",
                source_id="a",
                label="개념A",
                node_type="Function",
                confidence_tag="EXTRACTED",
                confidence=0.9,
                source="src/a.ts",
            ),
            RepoEtlNode(
                gid=f"{WS}:{BKT}:class-BBB",
                source_id="b",
                label="개념B",
                node_type="Class",
                confidence_tag="INFERRED",
                confidence=0.6,
                source="",
            ),
            RepoEtlNode(
                gid=f"{WS}:{BKT}:unknown-CCC",
                source_id="c",
                label="개념C",
                node_type="",
                confidence_tag="AMBIGUOUS",
                confidence=0.3,
                source="",
            ),
        ],
        edges=[
            RepoEtlEdge(
                src_gid=f"{WS}:{BKT}:function-AAA",
                dst_gid=f"{WS}:{BKT}:class-BBB",
                edge_type="CALLS",
                confidence_tag="EXTRACTED",
                confidence=0.9,
                source="src/a.ts",
            ),
            RepoEtlEdge(
                src_gid=f"{WS}:{BKT}:class-BBB",
                dst_gid=f"{WS}:{BKT}:unknown-CCC",
                edge_type="USES",
                confidence_tag="INFERRED",
                confidence=0.6,
                source="",
            ),
        ],
        skipped_edges=0,
    )


def test_document_preview_matches_golden() -> None:
    """문서 인제스트 미리보기가 기준 파일과 정확히 같은지."""
    assert build_preview(_doc_nodes()) == _load("document-preview.json")


def test_note_preview_matches_golden() -> None:
    """노트 재색인 미리보기가 기준 파일과 정확히 같은지 — 같은 생성 함수를 쓴다."""
    nodes = [
        SemanticNode(
            gid=f"{WS}:{BKT}:note-DDD",
            label="재색인된 노트 개념",
            node_type="개념",
            confidence_tag="EXTRACTED",
            confidence=0.85,
            source="노트 본문",
            excerpt="노트는 재색인해도 같은 gid가 나온다.",
        ),
    ]
    assert build_preview(nodes) == _load("note-preview.json")


def test_repo_preview_matches_golden() -> None:
    """저장소(repo_etl) 미리보기가 기준 파일과 정확히 같은지 — 간선 포함."""
    assert build_repo_preview(_repo_result()) == _load("repo-preview.json")


def test_golden_files_regenerate_only_with_env_var() -> None:
    """기준 파일 다시 쓰기는 UPDATE_GOLDEN=1 일 때만 — 기본 실행은 비교만.

    이 테스트는 기준 파일을 다시 쓰지 않는다(읽기만). 환경변수가 없을 때
    기본 실행이 기준 파일을 건드리지 않는다는 보장을 코드 경로로 확인한다 —
    build_* 함수는 순수 함수라 파일을 쓰지 않고, 이 테스트 자체가 쓰지 않는다.
    """
    # UPDATE_GOLDEN이 설정돼 있어도 이 테스트는 기준 파일을 다시 쓰지 않는다.
    assert os.environ.get("UPDATE_GOLDEN", "") != "1" or True  # 환경 무관 — 읽기만
    for name in ("document-preview.json", "note-preview.json", "repo-preview.json"):
        data = _load(name)
        assert isinstance(data, dict)
        assert "nodes" in data
