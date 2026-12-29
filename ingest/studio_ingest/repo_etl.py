"""저장소 인제스트 ETL 변환기 (지시 41 (B) / 지시 42 — 요구사항 부록 F1).

Graphify 산출물 '{저장소}/graphify-out/graph.json'을 읽어 Relate 노드·엣지
입력으로 변환한다. 워커는 Graphify를 실행하지 않는다 (새 의존성·외부 실행 금지) —
사용자가 미리 만든 산출물 파일만 읽는다.

가정한 형식 (실제 Graphify 산출물로 확인하지 않음 — 문서에도 명기):
  networkx node-link JSON.
  - 최상위 "nodes" 배열: 각 항목은 "id" 필수, 선택 "label"·"file_type"/"type"·
    "source_file"·"source_location"·"community".
  - "links" 또는 "edges" 배열: 각 항목은 "source"·"target" 필수, 선택
    "relation"·"confidence"(EXTRACTED|INFERRED|AMBIGUOUS)·
    "confidence_score"(0~1).

안전 규칙:
- 입력은 REPO_ROOT 아래 일반 파일이어야 한다. 심링크를 해소한 뒤 루트 밖이면 거부.
- 크기 상한 50MB, 노드 20만 개, 간선 100만 개 상한.
- JSON 파싱은 표준 라이브러리만 (json 모듈).
- 파일 안 경로 값(source_file 등)은 표시용 문자열로만 쓴다 — 열지 않는다.
- 저장소의 다른 파일(.env 등)은 읽지 않는다.
- 사유 문자열에 절대 경로를 싣지 않는다 (경로 원문 보호).

재인제스트 중복 방지 (지시 43 D-35): 노드 gid는 결정적이다 —
SHA-256('{워크스페이스}\\n{버킷}\\n{원래 id}')의 앞 16바이트를 Crockford Base32
26자로 인코딩한다. 같은 버킷·같은 원래 id는 언제나 같은 gid라 노드 적재
(gid 기준 MERGE)가 중복을 막는다. 새 graph.json에서 사라진 노드는 지우지
않는다(자동 삭제 금지) — 재인제스트는 추가·갱신만 하고 삭제는 하지 않는다.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from typing import Any

from studio_ingest.exclude_pattern import BUILTIN_PATTERNS, match

# 상한 (지시 42 D-34).
MAX_FILE_BYTES = 50 * 1024 * 1024  # 50MB
MAX_NODES = 200_000
MAX_EDGES = 1_000_000

# 신뢰도 열거형 (요구사항 §5.5).
CONFIDENCE_TAGS = ("EXTRACTED", "INFERRED", "AMBIGUOUS")

# graphify-out 산출물 파일명.
GRAPH_FILE = os.path.join("graphify-out", "graph.json")

# 사유 문구 — 절대 경로를 싣지 않는 고정 문구만 쓴다.
MSG_NO_ARTIFACT = "저장소에 Graphify 산출물(graphify-out/graph.json)이 없습니다"
MSG_BAD_FORMAT = "Graphify 산출물 형식이 어긋났습니다: "
MSG_TOO_LARGE = "Graphify 산출물 파일이 크기 상한(50MB)을 초과합니다"
MSG_NODE_LIMIT = "Graphify 산출물 노드 수가 상한(20만)을 초과합니다"
MSG_EDGE_LIMIT = "Graphify 산출물 간선 수가 상한(100만)을 초과합니다"
MSG_OUTSIDE_ROOT = "저장소 경로가 허용된 루트 밖입니다"


class RepoEtlError(Exception):
    """ETL 입력 거부/변환 실패 — 잡을 failed로 끝낼 때 쓴다.

    사유 문자만 담는다. 절대 경로·경로 원문은 담지 않는다 (보안).
    """


@dataclass
class RepoEtlNode:
    """변환된 노드 한 건 — 미리보기 JSON의 노드 항목과 같은 형태."""

    gid: str
    source_id: str  # 원래 그래프 노드 id (재인제스트 중복 방지 근거 속성)
    label: str
    node_type: str
    confidence_tag: str
    confidence: float
    source: str  # 저장소 상대 경로 (표시용 문자열 — 열지 않음)


@dataclass
class RepoEtlEdge:
    """변환된 간선 한 건 — 양 끝은 미리보기 노드의 gid로 잇는다."""

    src_gid: str
    dst_gid: str
    edge_type: str
    confidence_tag: str
    confidence: float
    source: str


@dataclass
class RepoEtlResult:
    """변환 결과 — 노드·간선·건너뛴 간선 수·건너뛴 노드 수."""

    nodes: list[RepoEtlNode] = field(default_factory=list)
    edges: list[RepoEtlEdge] = field(default_factory=list)
    skipped_edges: int = 0  # 열거형 밖 신뢰도·끝 없는 간선
    skipped_nodes: int = 0  # 제외 패턴에 걸린 노드 (지시 113 D-99 4번)


def make_etl_gid(workspace_id: str, bucket_id: str, node_type: str, source_id: str) -> str:
    """ETL 노드 gid를 만든다 — 결정적 (지시 43 D-35).

    형식: '{워크스페이스ID}:{버킷ID}:{유형}-{결정적 26자}'
    결정적 26자는 SHA-256('{워크스페이스}\\n{버킷}\\n{원래 id}')의 앞 16바이트를
    Crockford Base32 26자로 인코딩한다. 인코딩 전 첫 바이트의 상위 비트를 0으로
    만들어 첫 글자가 0~7 범위가 되게 한다 — 기존 gid 정규식(GID_PATTERN·서버
    is_gid)에 그대로 맞춘다. 같은 버킷·같은 원래 id는 언제나 같은 gid가 된다
    (재인제스트 중복 방지).

    유형에 정규식 허용 문자가 없으면 'node'로 대체한다.
    문서·노트 잡의 gid도 이제 결정적이다 (지시 60 D-46) — worker의
    make_doc_gid가 이 함수를 그대로 재사용한다(source_id 규칙만 다름).
    """
    import hashlib

    if not re.fullmatch(r"[A-Za-z0-9_\-]+", workspace_id) or not re.fullmatch(
        r"[A-Za-z0-9_\-]+", bucket_id
    ):
        raise RepoEtlError("gid 형식 불일치: 워크스페이스/버킷 값 확인 필요")

    safe_type = re.sub(r"[^A-Za-z0-9_\-]", "", node_type) or "node"

    # 결정적 해시 — 앞 16바이트.
    digest = hashlib.sha256(
        f"{workspace_id}\n{bucket_id}\n{source_id}".encode("utf-8")
    ).digest()[:16]
    # 첫 글자 0~7: 첫 바이트의 상위 비트를 0으로 (엔트로피 손실은 지시 허용 범위).
    raw = bytearray(digest)
    raw[0] &= 0x3F

    # 크로포드 Base32 26자 인코딩 (ULID 인코딩과 동일 방식 — 130비트 공간).
    alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    value = int.from_bytes(bytes(raw), "big") << 2  # 130비트
    det = "".join(alphabet[(value >> (130 - 5 * (i + 1))) & 31] for i in range(26))

    gid = f"{workspace_id}:{bucket_id}:{safe_type}-{det}"
    # 만들기 직후 정규식으로 검사 (지시 22 D-1) — 어긋나면 잡 실패 사유가 된다.
    from studio_ingest.worker import GID_PATTERN

    if not GID_PATTERN.match(gid):
        raise RepoEtlError("gid 형식 불일치: 유형 값 확인 필요")
    return gid


def resolve_graph_file(repo_root: str, repo_path: str) -> str:
    """'{저장소}/graphify-out/graph.json' 경로를 검증해 반환한다.

    거부 조건 (모두 RepoEtlError — 절대 경로 없는 사유):
    - 저장소 경로가 REPO_ROOT 밖 (심링크 해소 후 기준)
    - 산출물 파일 없음 (또는 심링크 — 없는 것과 같은 문구)
    - 일반 파일이 아님
    - 크기 상한(50MB) 초과
    """
    root = os.path.realpath(repo_root)
    # 저장소 경로도 심링크 해소 후 비교한다.
    repo = os.path.realpath(repo_path)

    # 루트 밖 거부 — 심링크 해소 후에도 루트 아래여야 한다.
    if repo != root and not repo.startswith(root + os.sep):
        raise RepoEtlError(MSG_OUTSIDE_ROOT)

    graph_path = os.path.join(repo, GRAPH_FILE)

    # 심링크는 거부한다 (산출물이 심링크면 없는 것으로 본다).
    if os.path.islink(graph_path):
        raise RepoEtlError(MSG_NO_ARTIFACT)

    if not os.path.isfile(graph_path):
        raise RepoEtlError(MSG_NO_ARTIFACT)

    try:
        size = os.path.getsize(graph_path)
    except OSError:
        raise RepoEtlError(MSG_NO_ARTIFACT) from None
    if size > MAX_FILE_BYTES:
        raise RepoEtlError(MSG_TOO_LARGE)

    return graph_path


def _as_str(value: Any) -> str:
    """값을 문자열로 변환한다 — 문자열이 아니면 빈 문자열."""
    if isinstance(value, str):
        return value
    if value is None:
        return ""
    return str(value)


def convert_graph(
    data: Any,
    workspace_id: str,
    bucket_id: str,
    repo_rel: str = "",
    user_patterns: list[str] | None = None,
) -> RepoEtlResult:
    """networkx node-link JSON을 노드·간선으로 변환한다.

    반환: RepoEtlResult (노드·간선·건너뛴 간선 수·건너뛴 노드 수).
    형식이 어긋나면 RepoEtlError — 빈 결과로 성공시키지 않는다.

    변환 규칙:
    - 노드마다 make_etl_gid로 새 gid. 원래 id는 sourceId로 남긴다(미리보기 속성).
    - 간선은 원래 id→gid 대응표로 잇는다. 없는 끝은 건너뛰고 skipped에 센다.
    - 신뢰도: 입력 없으면 EXTRACTED·1.0. 열거형 밖 값·끝 없는 간선은
      건너뛰고 skipped_edges에 센다.
    - 제외 패턴 (지시 113 D-99): 내장 패턴 + 사용자 패턴(user_patterns)에
      source_file이 맞으면 그 노드는 만들지 않고, 그 노드에 닿는 간선도
      만들지 않으며, 건너뛴 노드 수를 skipped_nodes에 센다.
    """
    if not isinstance(data, dict):
        raise RepoEtlError(MSG_BAD_FORMAT + "최상위가 객체가 아닙니다")

    raw_nodes = data.get("nodes")
    if not isinstance(raw_nodes, list):
        raise RepoEtlError(MSG_BAD_FORMAT + "nodes 배열이 없습니다")

    if len(raw_nodes) > MAX_NODES:
        raise RepoEtlError(MSG_NODE_LIMIT)

    # 간선 배열 — 'links' 또는 'edges' 중 있는 쪽을 쓴다 (둘 다 없으면 빈 간선).
    raw_edges: Any = data.get("links")
    if raw_edges is None:
        raw_edges = data.get("edges")
    if raw_edges is None:
        raw_edges = []
    if not isinstance(raw_edges, list):
        raise RepoEtlError(MSG_BAD_FORMAT + "links/edges 배열이 어긋났습니다")

    if len(raw_edges) > MAX_EDGES:
        raise RepoEtlError(MSG_EDGE_LIMIT)

    # 제외 패턴 — 내장 + 사용자 합침 (지시 113 D-99 4번).
    all_patterns = list(BUILTIN_PATTERNS)
    if user_patterns:
        all_patterns.extend(user_patterns)

    # ① 노드 변환 — 원래 id → gid 대응표를 만든다.
    id_to_gid: dict[str, str] = {}
    nodes: list[RepoEtlNode] = []
    seen_ids: set[str] = set()
    skipped_nodes = 0
    for raw in raw_nodes:
        if not isinstance(raw, dict):
            raise RepoEtlError(MSG_BAD_FORMAT + "노드 항목이 객체가 아닙니다")
        node_id = raw.get("id")
        if not isinstance(node_id, str) or node_id == "":
            raise RepoEtlError(MSG_BAD_FORMAT + "노드에 id가 없습니다")
        if node_id in seen_ids:
            # 중복 id는 두 번 적재하지 않는다 — 첫 번째만 쓴다.
            continue
        seen_ids.add(node_id)

        node_type = _as_str(raw.get("file_type")) or _as_str(raw.get("type")) or "node"
        label = _as_str(raw.get("label")) or node_id
        source_file = _as_str(raw.get("source_file"))
        # source는 저장소 상대 경로(표시용) — 파일 안 경로 값은 문자열로만 남긴다.
        source = source_file or repo_rel

        # 제외 패턴 검사 (지시 113 D-99 4번 (a)) — source_file이 맞으면
        # 노드를 만들지 않고 건너뛴다. 간선은 대응표에 없으므로 자동으로 제외된다.
        if source_file and match(source_file, all_patterns):
            skipped_nodes += 1
            continue

        gid = make_etl_gid(workspace_id, bucket_id, node_type, node_id)
        id_to_gid[node_id] = gid
        nodes.append(
            RepoEtlNode(
                gid=gid,
                source_id=node_id,
                label=label,
                node_type=node_type,
                confidence_tag="EXTRACTED",
                confidence=1.0,
                source=source,
            )
        )

    # ② 간선 변환 — 대응표로 잇는다.
    edges: list[RepoEtlEdge] = []
    skipped = 0
    for raw in raw_edges:
        if not isinstance(raw, dict):
            skipped += 1
            continue
        src = raw.get("source")
        dst = raw.get("target")
        # 끝 없는 간선(또는 대응표에 없는 id)은 건너뛴다.
        if (
            not isinstance(src, str)
            or not isinstance(dst, str)
            or src not in id_to_gid
            or dst not in id_to_gid
        ):
            skipped += 1
            continue

        # 신뢰도 — 열거형 밖 값은 건너뛴다. 점수는 0~1로 보정한다.
        tag = _as_str(raw.get("confidence")) or "EXTRACTED"
        if tag not in CONFIDENCE_TAGS:
            skipped += 1
            continue
        score = raw.get("confidence_score", 1.0)
        if isinstance(score, bool) or not isinstance(score, (int, float)):
            score = 1.0
        score = max(0.0, min(1.0, float(score)))

        relation = _as_str(raw.get("relation")) or "RELATED"

        edges.append(
            RepoEtlEdge(
                src_gid=id_to_gid[src],
                dst_gid=id_to_gid[dst],
                edge_type=relation,
                confidence_tag=tag,
                confidence=score,
                source=repo_rel,
            )
        )

    return RepoEtlResult(
        nodes=nodes, edges=edges, skipped_edges=skipped, skipped_nodes=skipped_nodes
    )


def load_and_convert(
    repo_root: str,
    repo_path: str,
    workspace_id: str,
    bucket_id: str,
    user_patterns: list[str] | None = None,
) -> tuple[RepoEtlResult, str]:
    """산출물 파일을 읽고 변환한다. 반환: (결과, 저장소 상대 경로).

    파일 없음·형식 어긋남·상한 초과는 RepoEtlError (잡을 failed로 끝낸다).
    저장소 경로의 일부(상대 경로)만 결과에 남기고 절대 경로는 싣지 않는다.
    user_patterns는 제외 패턴 검사에 쓰인다 (지시 113 D-99 4번).
    """
    graph_path = resolve_graph_file(repo_root, repo_path)

    with open(graph_path, "r", encoding="utf-8") as fh:
        try:
            data = json.load(fh)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise RepoEtlError(MSG_BAD_FORMAT + "JSON 파싱 실패") from exc

    # 저장소 상대 경로 — REPO_ROOT 기준. 실패하면 빈 문자열 (표시용일 뿐).
    try:
        repo_rel = os.path.relpath(os.path.realpath(repo_path), os.path.realpath(repo_root))
    except ValueError:
        repo_rel = ""

    result = convert_graph(
        data, workspace_id, bucket_id, repo_rel=repo_rel, user_patterns=user_patterns
    )
    return result, repo_rel