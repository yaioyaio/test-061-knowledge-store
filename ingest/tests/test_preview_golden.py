"""미리보기 기준 파일(golden) 비교 테스트 — 지시 82 D-68, 지시 83 D-69.

워커의 실제 변환 경로(가짜 LLM 응답 → 파싱 → extract_to_nodes → build_preview,
graph.json 픽스처 → convert_graph → build_repo_preview)의 출력이 기준 파일과
정확히 같은지 본다. 기준 파일은 손으로 쓰지 않고 워커 코드가 실제로 만든
결과다 — 형식을 바꾸면 UPDATE_GOLDEN=1 로 다시 만들고 이 테스트를 통과시켜야 한다.

테스트가 SemanticNode·RepoEtlNode 를 직접 만들지 않는다 — 실제 변환 경로를
거치게 하려고다 (지시 83 D-69).

고정 입력(짧은 본문, 고정 식별자, 고정 graph.json 픽스처)이라 결정적 gid
(지시 60 D-46) 덕분에 실행마다 결과가 같다. 미리보기에 실행 시점 값(시각 등)은
없다 — 전부 입력에서 온다.
"""

from __future__ import annotations

import json
from pathlib import Path

from studio_ingest.llm import LlmClient
from studio_ingest.repo_etl import convert_graph
from studio_ingest.worker import build_preview, build_repo_preview, extract_to_nodes

GOLDEN_DIR = Path(__file__).parent / "golden"

# 고정 입력 — 실행마다 같아야 한다 (결정적 gid).
WS = "ws-local"
BKT = "bkt-01H2ZK8S4YGOLDEN000001"

DOC_TEXT = "프로젝트당 Relate 스토어는 1개로 고정한다. 임계는 기본 10건이다. 백업 주기는 운영 결정으로 미룬다."
NOTE_TEXT = "노트는 재색인해도 같은 문장·유형·라벨이면 같은 gid가 나온다."

# 가짜 LLM 응답 — LlmClient 가 실제로 받는 원문 형식 (JSON 배열 문자열).
# 신뢰도 태그 규칙 (llm.py 파싱): 0.7 이상 EXTRACTED, 0.3 초과 INFERRED, 0.3 이하 AMBIGUOUS.
DOC_LLM_RESPONSE = json.dumps(
    [
        {"label": "스토어 분할 규칙", "type": "개념", "confidence": 0.9, "excerpt": "프로젝트당 Relate 스토어는 1개로 고정한다."},
        {"label": "검수 큐 임계", "type": "개념", "confidence": 0.5, "excerpt": "임계는 기본 10건이다."},
        {"label": "백업 주기 미정", "type": "결정", "confidence": 0.2, "excerpt": "백업 주기는 운영 결정으로 미룬다."},
    ],
    ensure_ascii=False,
)

NOTE_LLM_RESPONSE = json.dumps(
    [
        {"label": "재색인된 노트 개념", "type": "개념", "confidence": 0.85, "excerpt": "노트는 재색인해도 같은 gid가 나온다."},
    ],
    ensure_ascii=False,
)


def _load(name: str) -> dict:
    return json.loads((GOLDEN_DIR / name).read_text(encoding="utf-8"))


def _load_graph() -> dict:
    return json.loads((GOLDEN_DIR / "input-graph.json").read_text(encoding="utf-8"))


def test_document_preview_matches_golden() -> None:
    """문서 인제스트 미리보기가 기준 파일과 정확히 같은지 — 실제 변환 경로."""
    client = LlmClient("ollama", "http://localhost:11434", "test-model")
    result = client._parse_response(DOC_LLM_RESPONSE, "job-001/spec.md")
    nodes = extract_to_nodes(result, WS, BKT, "document", "job-001/spec.md")
    assert build_preview(nodes) == _load("document-preview.json")


def test_note_preview_matches_golden() -> None:
    """노트 재색인 미리보기가 기준 파일과 정확히 같은지 — 실제 변환 경로."""
    client = LlmClient("ollama", "http://localhost:11434", "test-model")
    result = client._parse_response(NOTE_LLM_RESPONSE, f"{BKT}/note-ABC.md")
    nodes = extract_to_nodes(result, WS, BKT, "note", f"{BKT}/note-ABC.md")
    assert build_preview(nodes) == _load("note-preview.json")


def test_repo_preview_matches_golden() -> None:
    """저장소 ETL 미리보기가 기준 파일과 정확히 같은지 — 실제 변환 경로."""
    graph = _load_graph()
    result = convert_graph(graph, WS, BKT, "repos/myrepo")
    assert build_repo_preview(result) == _load("repo-preview.json")
