"""인제스트 워커 — 잡 실행 파이프라인.

착수 5단계: 저장소/문서 → 시맨틱 추출 → 미리보기 저장.
R-ING-1: 장시간 잡 직렬 실행 — 같은 버킷의 잡은 하나씩.

실행 형상: 잡 구동형 (확정 T-6) — 상시 서버가 아니라 잡 단위 실행.
지시 23 D-5: 커밋 경로는 Go 서버가 담당 — 워커는 추출→미리보기까지만.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import unicodedata
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

from studio_ingest.llm import ExtractionResult, LlmClient
from studio_ingest.logging import Logger
from studio_ingest.repo_etl import RepoEtlError, RepoEtlResult, load_and_convert, make_etl_gid


# 지시 22 D-1: gid 형식 — '{워크스페이스ID}:{버킷ID}:{유형}-{ULID}'
GID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$")


# 지시 23 A3: 우리가 만든 예외 — 메시지는 그대로 노출 허용 (접속 문자열을 싣지 않기로 설계됨)
_SAFE_ERROR_TYPES = ("SourceReadError", "ValueError", "RepoEtlError")


def safe_error_message(e: BaseException) -> str:
    """예외를 error_detail/로그에 남길 안전한 문자열로 변환한다 (지시 23 A3).

    DB 드라이버 예외 문자열에는 접속 주소·계정이 섞일 수 있다.
    우리가 만든 예외(SourceReadError, ValueError)의 메시지는 그대로 허용하고,
    그 외에는 예외 클래스 이름과 미리 정한 짧은 사유만 남긴다.
    접속 문자열 모양('://')이 섞이면 무조건 일반 문구로 대체한다.
    """
    type_name = type(e).__name__
    if type_name in _SAFE_ERROR_TYPES:
        msg = str(e)
        if "://" not in msg:
            return f"{type_name}: {msg}"
    return f"{type_name}: 내부 오류 (사유 미기록 — 접속 정보 보호)"


def normalize_label(label: str) -> str:
    """라벨을 정규화한다 — 결정적 gid의 근거로 쓴다 (지시 60 D-46).

    유니코드 NFC + 앞뒤 공백 제거 + 연속 공백 한 칸 + casefold.
    같은 개념을 가리키는 라벨의 표기 차이(대소문자·공백·유니코드 합성/분해)를
    같은 값으로 맞춘다.
    """
    text = unicodedata.normalize("NFC", label)
    text = " ".join(text.split())
    return text.casefold()


def doc_source_id(kind: str, source_ref: str, node_type: str, label: str) -> str:
    """문서·노트 추출 노드의 source_id를 만든다 (지시 60 D-46).

    형식: '{kind}\\n{원본 식별자}\\n{유형}\\n{정규화한 라벨}'
    - 노트: 원본 식별자는 source_ref 그대로('{bucketId}/{noteId}.md' — 노트마다 고정).
    - 문서: source_ref('{jobId}/{파일명}')에서 잡 ID 부분을 뺀 파일명 —
      업로드마다 잡 ID가 달라지므로 파일명만 써야 같은 파일을 다시 올려도
      같은 source_id가 된다.
    """
    if kind == "document":
        original = source_ref.rsplit("/", 1)[-1]
    else:
        original = source_ref
    return f"{kind}\n{original}\n{node_type}\n{normalize_label(label)}"


def make_doc_gid(workspace_id: str, bucket_id: str, kind: str, source_ref: str,
                 node_type: str, label: str) -> str:
    """문서·노트 추출 노드의 gid를 만든다 — 결정적 (지시 60 D-46).

    해시·인코딩은 저장소 ETL의 make_etl_gid를 그대로 재사용한다(새 구현 금지).
    같은 노트를 다시 재색인하거나 같은 문서를 다시 올려도 같은 문장·같은
    유형·같은 라벨이면 같은 gid가 된다 — 재인제스트 중복 방지(D-35의 원리를
    문서·노트 잡으로 넓힌다).
    """
    return make_etl_gid(
        workspace_id, bucket_id, node_type,
        doc_source_id(kind, source_ref, node_type, label),
    )


def build_preview(nodes: list[SemanticNode]) -> dict[str, Any]:
    """문서·노트 미리보기 dict를 만든다 — 순수 함수 (지시 82 D-68).

    워커가 미리보기를 저장할 때 쓰는 dict의 유일한 생성 지점이다.
    기준 파일(ingest/tests/golden)과 서버 파싱 테스트가 이 형태를 묶는다 —
    형식을 바꾸면 기준 파일을 다시 만들고 양쪽 테스트를 통과시킨다.
    """
    return {
        "nodes": [
            {
                "gid": n.gid,
                "label": n.label,
                "type": n.node_type,
                "confidenceTag": n.confidence_tag,
                "confidence": n.confidence,
                "source": n.source,
                "excerpt": n.excerpt,
            }
            for n in nodes
        ]
    }


def build_repo_preview(result: RepoEtlResult) -> dict[str, Any]:
    """저장소(repo_etl) 미리보기 dict를 만든다 — 순수 함수 (지시 82 D-68).

    문서·노트와 달리 간선을 싣는다(지시 42 D-34) — 기준 파일과 서버 파싱
    테스트가 이 형태를 묶는다. 지시 113 D-99 4번: 건너뛴 노드 수를
    skippedNodes로 싣는다 — 잡 미리보기에 그 수가 보인다.
    """
    return {
        "nodes": [
            {
                "gid": n.gid,
                "label": n.label,
                "type": n.node_type,
                "confidenceTag": n.confidence_tag,
                "confidence": n.confidence,
                "source": n.source,
                "sourceId": n.source_id,
            }
            for n in result.nodes
        ],
        "edges": [
            {
                "srcGid": e.src_gid,
                "dstGid": e.dst_gid,
                "edgeType": e.edge_type,
                "confidenceTag": e.confidence_tag,
                "confidence": e.confidence,
                "source": e.source,
            }
            for e in result.edges
        ],
        "skippedNodes": result.skipped_nodes,
    }


def extract_to_nodes(
    result: ExtractionResult,
    workspace_id: str,
    bucket_id: str,
    kind: str,
    source_ref: str,
) -> list[SemanticNode]:
    """추출 결과 → SemanticNode 변환 — 순수 함수 (지시 83 D-69).

    LLM 응답(ExtractionResult)을 워커의 실제 변환 경로(gid 계산·중복 제거)로
    SemanticNode 목록으로 바꾼다. _extract 에서 이 함수를 호출한다 — 기준 파일
    테스트가 이 실제 경로를 거치게 하려고다.
    """
    nodes: list[SemanticNode] = []
    # 지시 60 D-46: 결정적 gid — 한 결과 안에서 같은 gid가 둘 이상 나오면
    # 첫 번째만 남긴다(로그에는 건수만).
    seen_gids: set[str] = set()
    duplicate_count = 0
    for en in result.nodes:
        gid = make_doc_gid(
            workspace_id, bucket_id, kind,
            source_ref, en.node_type, en.label,
        )
        if gid in seen_gids:
            duplicate_count += 1
            continue
        seen_gids.add(gid)
        nodes.append(
            SemanticNode(
                gid=gid,
                label=en.label,
                node_type=en.node_type,
                confidence_tag=en.confidence_tag,
                confidence=en.confidence,
                source=en.source,
                excerpt=en.excerpt,
            )
        )
    if duplicate_count:
        # 중복 건수는 로그에만 남긴다 — 반환값에 싣지 않는다 (기존 동작 그대로).
        pass
    return nodes


SCHEMA_NAME_PATTERN = re.compile(r"^[a-z0-9_]+$")


def validate_schema_name(name: str) -> str:
    """STUDIO_DB_SCHEMA 값을 좁힌다 — 영문 소문자·숫자·밑줄만 (지시 99 D-85).

    이 값은 search_path에 식별자로 들어간다. 값이 어기면 워커는 시작을 거부하고
    종료 코드 2를 낸다 — 조용히 기본 스키마로 돌아가면 격리 없이 돌게 되므로
    실패를 숨기지 않는다.
    """
    if not SCHEMA_NAME_PATTERN.match(name):
        raise ValueError(
            "STUDIO_DB_SCHEMA 값이 잘못됨 — 영문 소문자·숫자·밑줄만 허용"
        )
    return name


class JobState(str, Enum):
    """인제스트 잡 상태 — DB 스키마 job_state 열거형과 동일."""

    QUEUED = "queued"
    RUNNING = "running"
    PREVIEW_READY = "preview_ready"
    COMMITTED = "committed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class JobKind(str, Enum):
    """인제스트 잡 종류 — DB 스키마 job_kind 열거형과 동일."""

    REPOSITORY = "repository"
    DOCUMENT = "document"
    NOTE = "note"


class SourceReadError(Exception):
    """소스 읽기 거부/실패 — 잡을 failed로 끝낼 때 쓴다 (지시 11-C).

    사유 문자만 담는다. 경로 원문은 담지 않는다 (보안 — 로그·error_detail 미기록).
    """


@dataclass
class IngestJob:
    """인제스트 잡 도메인 모델 — ingest_job 테이블과 매핑."""

    id: str
    bucket_id: str
    kind: JobKind
    state: JobState = JobState.QUEUED
    source_ref: str = ""
    preview: dict[str, Any] | None = None
    error_detail: str = ""
    skipped: list[str] = field(default_factory=list)


@dataclass
class SemanticNode:
    """시맨틱 추출 결과 노드 — 검수 큐에 적재될 항목."""

    gid: str
    label: str
    node_type: str
    confidence_tag: str  # EXTRACTED | INFERRED | AMBIGUOUS
    confidence: float
    source: str
    excerpt: str = ""


class IngestWorker:
    """인제스트 워커 — 잡을 받아 파이프라인을 실행한다.

    책임 (지시 23 D-5 이후):
    1. 잡 조회/생성 (PG)
    2. 소스 수집 (저장소 클론 또는 파일 읽기)
    3. 시맨틱 추출 (LLM 백엔드 — R-ING-2, 로컬 Ollama 우선)
    4. 미리보기 저장 (ingest_job.preview)
    5. 상태 전이 기록 (ingest_job)

    커밋(검수 큐 적재·그래프 반영)은 Go 서버가 담당한다.
    """

    def __init__(self, dsn: str, db_schema: str | None = None) -> None:
        self.dsn = dsn
        # 지시 99 D-85: 선택 환경변수 STUDIO_DB_SCHEMA. 값이 있으면 접속 직후
        # search_path를 이 스키마로 고정한다. 없으면 지금과 완전히 같은 동작.
        self.db_schema = validate_schema_name(db_schema) if db_schema else None
        self.log = Logger()

    def connect(self):
        """DB 접속을 연다. 스키마 지정이 있으면 접속 직후 search_path를 고정한다.

        스키마 이름은 식별자 인용(psycopg.Identifier)으로 넣는다 — SQL 문에
        문자열로 끼워 넣지 않는다. 값 자체는 이미 validate_schema_name으로
        좁혔지만 인용은 두 번째 방어다.
        """
        import psycopg
        from psycopg import sql

        conn = psycopg.connect(self.dsn)
        if self.db_schema:
            with conn.cursor() as cur:
                cur.execute(sql.SQL("SET search_path TO {}").format(
                    sql.Identifier(self.db_schema)))
            conn.commit()
        return conn

    def run_job(self, job_id: str) -> int:
        """잡 1건을 실행한다. 반환: 종료 코드 (0 성공)."""
        self.log.info(
            "잡 실행 시작",
            jobId=job_id,
        )

        # 1. 잡 조회
        job = self._load_job(job_id)
        if job is None:
            self.log.error("잡을 찾을 수 없음", jobId=job_id)
            return 1

        # 2. 상태 전이: queued → running
        self._transition(job_id, JobState.RUNNING)

        try:
            # 지시 42 D-34: 저장소 잡은 ETL 경로 — Graphify 산출물을 읽고 변환한다.
            # Graphify를 실행하지 않고 산출물 파일만 읽으며, 실패는 잡 실패로 이어진다
            # (빈 결과 성공 금지). 미리보기 JSON에 간선을 함께 싣는다.
            if job.kind == JobKind.REPOSITORY:
                result, repo_rel = self._extract_repo(job)
                preview = build_repo_preview(result)
                self._save_preview(job_id, preview)
                self._transition(job_id, JobState.PREVIEW_READY)
                self.log.info(
                    "미리보기 준비 완료",
                    jobId=job_id,
                    nodeCount=len(result.nodes),
                    edgeCount=len(result.edges),
                    skippedEdges=result.skipped_edges,
                    repo=repo_rel,
                )
                return 0

            # 3. 소스 수집 + 시맨틱 추출
            nodes = self._extract(job)

            # 4. 미리보기 저장 — 순수 함수 build_preview (지시 82 D-68)
            preview = build_preview(nodes)
            self._save_preview(job_id, preview)

            # 5. 상태 전이: running → preview_ready
            self._transition(job_id, JobState.PREVIEW_READY)

            self.log.info(
                "미리보기 준비 완료",
                jobId=job_id,
                nodeCount=len(nodes),
            )
            return 0

        except Exception as e:
            # 지시 23 A3: 접속 문자열 보호 — 안전한 메시지 변환 후 기록
            safe_msg = safe_error_message(e)
            self._transition(job_id, JobState.FAILED, error=safe_msg)
            self.log.error("잡 실패", errorType=type(e).__name__, jobId=job_id)
            return 1

    # 지시 23 D-5: 커밋 경로는 Go 서버가 담당한다.
    # 워커는 추출→미리보기까지만 — commit 하위 명령과 검수 큐 적재는 삭제됨.

    # ── 내부 메서드 ──────────────────────────────────────────────────────

    def _load_job(self, job_id: str) -> IngestJob | None:
        """PG에서 잡을 조회한다."""
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT id, bucket_id, kind, state, source_ref, preview, error_detail "
                    "FROM ingest_job WHERE id = %s",
                    (job_id,),
                ).fetchone()
        except Exception as e:
            self.log.error("잡 조회 실패", err=e)
            return None

        if row is None:
            return None

        return IngestJob(
            id=row[0],
            bucket_id=row[1],
            kind=JobKind(row[2]),
            state=JobState(row[3]),
            source_ref=row[4] or "",
            preview=row[5],
            error_detail=row[6] or "",
        )

    def _transition(self, job_id: str, state: JobState, error: str = "") -> None:
        """잡 상태를 전이한다."""
        try:
            with self.connect() as conn:
                if state == JobState.RUNNING:
                    conn.execute(
                        "UPDATE ingest_job SET state = %s, started_at = now() WHERE id = %s",
                        (state.value, job_id),
                    )
                elif state in (JobState.COMMITTED, JobState.FAILED, JobState.CANCELLED):
                    conn.execute(
                        "UPDATE ingest_job SET state = %s, finished_at = now(), error_detail = %s WHERE id = %s",
                        (state.value, error or None, job_id),
                    )
                else:
                    conn.execute(
                        "UPDATE ingest_job SET state = %s WHERE id = %s",
                        (state.value, job_id),
                    )
                conn.commit()
        except Exception as e:
            self.log.error("상태 전이 실패", err=e, jobId=job_id)

    def _save_preview(self, job_id: str, preview: dict[str, Any]) -> None:
        """미리보기 결과를 저장한다."""
        try:
            with self.connect() as conn:
                conn.execute(
                    "UPDATE ingest_job SET preview = %s WHERE id = %s",
                    (json.dumps(preview, ensure_ascii=False), job_id),
                )
                conn.commit()
        except Exception as e:
            self.log.error("미리보기 저장 실패", err=e, jobId=job_id)

    def _extract_repo(self, job: IngestJob) -> tuple[RepoEtlResult, str]:
        """저장소 잡 ETL (지시 42 D-34) — Graphify 산출물을 읽고 변환한다.

        워커는 Graphify를 실행하지 않는다. 연결 저장소 폴더 안의 사용자가
        미리 만든 '{저장소}/graphify-out/graph.json'만 읽는다.
        파일 없음·JSON 깨짐·형식 어긋남은 RepoEtlError — run_job이 잡을
        failed로 끝내고 사유를 error_detail에 기록한다 (빈 결과 성공 금지).

        제외 패턴 (지시 113 D-99 4번): 설정에서 사용자 패턴을 읽어 변환에
        넘긴다. 설정을 못 읽으면 내장 패턴만 적용하고 warn 로그 한 줄을
        남긴다 — 로그에 패턴 값 외 다른 것은 싣지 않는다.

        반환: (변환 결과, 저장소 상대 경로). 사유에 절대 경로를 싣지 않는다.
        """
        import os

        repo_root = os.environ.get("REPO_ROOT", "")
        if not repo_root:
            raise RepoEtlError("저장소 루트 미설정")

        user_patterns = self._load_excluded_patterns()
        workspace_id = self._get_workspace_id(job.bucket_id)
        result, repo_rel = load_and_convert(
            repo_root, job.source_ref, workspace_id, job.bucket_id,
            user_patterns=user_patterns,
        )
        self.log.info(
            "저장소 ETL 변환 완료",
            jobId=job.id,
            nodeCount=len(result.nodes),
            edgeCount=len(result.edges),
            skippedEdges=result.skipped_edges,
            skippedNodes=result.skipped_nodes,
        )
        return result, repo_rel

    def _load_excluded_patterns(self) -> list[str]:
        """설정 테이블에서 인제스트 제외 패턴을 읽는다 (지시 113 D-99 4번).

        실패 시 빈 목록 — 내장 패턴만 적용된다 (호출자가 warn 로그를 남긴다).
        설정 키는 저장 키 'ingestExcludedPatterns' (settinghandler 매핑).
        """
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT value FROM setting WHERE key = 'ingestExcludedPatterns'"
                ).fetchone()
        except Exception as e:
            self.log.warn("제외 패턴 설정 조회 실패 — 내장 패턴만 적용", err=e)
            return []
        if row is None:
            return []
        # psycopg가 jsonb를 이미 파이썬 값으로 디코딩한다 (문자열 배열).
        value = row[0]
        if not isinstance(value, list):
            return []
        return [str(v) for v in value if isinstance(v, str)]

    def _extract(self, job: IngestJob) -> list[SemanticNode]:
        """시맨틱 추출 — 설정의 LLM 백엔드로 노드 후보를 추출한다 (R-ING-2).

        동작:
        - 설정(llmBackendProvider/llmBackendEndpoint/llmBackendModel)에서
          클라이언트 생성 — 모델은 지시 38 D-31, 빈 값이면 기본 모델
        - 문서/노트: 본문 텍스트를 읽어 LLM 추출
        - 저장소: R-ING-1 — 구조 그래프화는 자동, 문서는 선별 추출 (여기서는
          소스 참조만 기록 — 저장소 파일 파싱은 후속)
        - 추출 실패는 잡 실패가 아니라 빈 결과 + skipped (R-ING-1 규칙)
        """
        provider, endpoint, model = self._load_llm_setting()
        client = LlmClient(provider, endpoint, model)

        if not client.enabled:
            self.log.info(
                "LLM 비활성 — 메타데이터만 수집",
                jobId=job.id,
                provider=provider,
            )
            return []

        if job.kind == JobKind.REPOSITORY:
            # R-ING-1: 코드 구조는 자동 그래프화 경로 — 시맨틱 추출 대상 아님
            return []

        # 문서/노트: 소스 참조가 파일 경로면 읽어서 추출.
        # 읽기 거부/실패는 SourceReadError로 전파된다 — run_job이 잡을 failed로
        # 끝내고 사유를 error_detail에 기록한다 (지시 11-C).
        text = self._read_source_text(job)
        if not text:
            return []

        result = client.extract(text, job.source_ref)

        if result.error:
            self.log.error(
                "시맨틱 추출 실패 — 빈 결과로 계속",
                jobId=job.id,
                err=RuntimeError(result.error),
            )

        for reason in result.skipped:
            self.log.info("추출 배제", jobId=job.id, reason=reason)

        # 지시 83 D-69: 실제 변환 경로는 순수 함수 extract_to_nodes 가 한다 —
        # 기준 파일 테스트가 이 경로를 거치게 하려고다.
        # 지시 22 D-1: gid에 워크스페이스 ID와 버킷 ID 포함
        workspace_id = self._get_workspace_id(job.bucket_id)
        kind_value = job.kind.value  # 'note' 또는 'document'
        nodes = extract_to_nodes(
            result, workspace_id, job.bucket_id, kind_value, job.source_ref,
        )
        # 중복 gid 제거 건수 — 결과 노드 수와 입력 노드 수 차이 (지시 60 D-46).
        removed = len(result.nodes) - len(nodes)
        if removed > 0:
            self.log.info(
                "추출 결과 내 중복 gid 제거",
                jobId=job.id,
                removed=removed,
            )
        return nodes

    def _get_workspace_id(self, bucket_id: str) -> str:
        """버킷에서 워크스페이스 ID를 조회한다 (지시 22 D-1)."""
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT workspace_id FROM bucket WHERE id = %s",
                    (bucket_id,),
                ).fetchone()
                if row is None:
                    raise ValueError(f"버킷을 찾을 수 없음: {bucket_id}")
                return str(row[0])
        except Exception as e:
            self.log.error("워크스페이스 ID 조회 실패", err=e, bucketId=bucket_id)
            raise

    def _load_llm_setting(self) -> tuple[str, str, str]:
        """설정 테이블에서 LLM 백엔드 설정을 읽는다. 없으면 비활성.

        반환: (provider, endpoint, model). 모델은 지시 38 D-31 — 빈 값이면
        기본 모델을 쓴다. 설정 테이블은 키-값이라 DDL 변경 없이 키를 추가한다.
        """
        try:
            with self.connect() as conn:
                rows: dict[str, Any] = dict(
                    conn.execute(
                        "SELECT key, value FROM setting "
                        "WHERE key IN ('llmBackendProvider', 'llmBackendEndpoint', "
                        "'llmBackendModel')"
                    ).fetchall()
                )
        except Exception as e:
            self.log.error("LLM 설정 조회 실패", err=e)
            return "none", "", ""

        # psycopg가 jsonb를 이미 파이썬 값으로 디코딩한다 (문자열은 그대로 str)
        provider = str(rows.get("llmBackendProvider") or "none")
        endpoint = str(rows.get("llmBackendEndpoint") or "")
        model = str(rows.get("llmBackendModel") or "")
        return provider, endpoint, model

    def _read_source_text(self, job: IngestJob) -> str:
        """소스 참조에서 본문 텍스트를 읽는다. 읽기 실패 시 SourceReadError.

        보안 (지시 11-A): document 잡의 source_ref는 업로드 루트 기준 상대 경로다
        (서버가 '{jobId}/{파일명}' 형식으로 저장). 이 메서드는
        os.path.join(업로드 루트, ref)로 합친 뒤 realpath 정규화해 루트 아래인지
        확인하고 그 경로를 연다.

        거부 조건 (모두 SourceReadError — 잡을 failed로 끝낸다, 지시 11-C):
        - ref가 절대 경로
        - ref에 '..' 마디 포함
        - 합친 경로의 realpath가 업로드 루트 밖
        - 심링크 (합친 경로 기준)
        - 파일 없음

        저장소(repository) 잡의 로컬 경로 처리는 기존 방식 유지 (지시 10).
        노트(note) 잡은 노트 루트 기준 상대 경로 (지시 57 D-43 (5)) — 위와 같은
        거부 규칙으로 루트 밖·심링크를 막는다.
        경로 원문은 어떤 로그에도 싣지 않는다 (보안).
        """
        import os

        ref = job.source_ref
        if not ref:
            raise SourceReadError("소스 참조 없음")

        # document 잡: 업로드 루트와 조인 후 정규화 확인
        if job.kind == JobKind.DOCUMENT:
            upload_root = os.path.realpath(self._upload_root())

            # 절대 경로 거부
            if os.path.isabs(ref):
                self.log.error(
                    "절대 경로 소스 참조 거부",
                    jobId=job.id,
                )
                raise SourceReadError("절대 경로 소스 참조는 허용하지 않습니다")

            # '..' 마디 거부
            parts = ref.replace("\\", "/").split("/")
            if ".." in parts:
                self.log.error(
                    "경로 순회 소스 참조 거부",
                    jobId=job.id,
                )
                raise SourceReadError("'..' 경로는 허용하지 않습니다")

            # 루트와 조인 → realpath 정규화
            joined = os.path.join(upload_root, ref)
            real_path = os.path.realpath(joined)

            # 루트 밖이면 거부
            if not (real_path == upload_root or real_path.startswith(upload_root + os.sep)):
                self.log.error(
                    "업로드 루트 밖 경로 거부",
                    jobId=job.id,
                )
                raise SourceReadError("업로드 루트 밖 경로는 읽을 수 없습니다")

            # 심링크 거부 — 합친 경로 기준 (지시 11-A)
            if os.path.islink(joined):
                self.log.error(
                    "심링크 거부",
                    jobId=job.id,
                )
                raise SourceReadError("심링크는 허용하지 않습니다")

            target = real_path
        elif job.kind == JobKind.NOTE:
            # 노트 잡: 서버가 노트 루트 기준 상대 경로('{bucketId}/{noteId}.md')로
            # 넘긴다 (지시 57 D-43 (5) — 서버 절대 경로를 싣지 않는다).
            # 노트 루트와 조인한 뒤 같은 규칙으로 루트 밖·심링크를 거부한다.
            target = self._join_note_root(ref, job.id)
        else:
            # 저장소(repository) 등: 기존 방식 — 경로가 파일이면 읽기
            target = ref

        if not os.path.isfile(target):
            raise SourceReadError("파일을 찾을 수 없음")

        try:
            with open(target, encoding="utf-8") as f:
                return f.read(20000)  # 추출 컨텍스트 한도
        except (OSError, UnicodeDecodeError) as e:
            self.log.error("소스 읽기 실패", err=e, jobId=job.id)
            raise SourceReadError("소스 읽기 실패") from e

    def _join_note_root(self, ref: str, job_id: str) -> str:
        """노트 소스 참조를 노트 루트와 합쳐 경로를 만든다 (지시 57 D-43 (5)).

        거부 조건은 업로드와 같은 규칙이다 — 절대 경로·'..' 마디·루트 밖·심링크는
        모두 SourceReadError. 사유만 담고 경로 원문은 담지 않는다 (보안).
        경로가 통과하면 합친 경로를 돌려준다 (실제 읽기는 호출자가 한다).
        """
        import os

        if not ref:
            raise SourceReadError("소스 참조 없음")

        note_root = os.path.realpath(self._notes_root())

        if os.path.isabs(ref):
            self.log.error("절대 경로 노트 참조 거부", jobId=job_id)
            raise SourceReadError("절대 경로 소스 참조는 허용하지 않습니다")

        if ".." in ref.replace("\\", "/").split("/"):
            self.log.error("경로 순회 노트 참조 거부", jobId=job_id)
            raise SourceReadError("'..' 경로는 허용하지 않습니다")

        joined = os.path.join(note_root, ref)
        real_path = os.path.realpath(joined)

        if not (real_path == note_root or real_path.startswith(note_root + os.sep)):
            self.log.error("노트 루트 밖 경로 거부", jobId=job_id)
            raise SourceReadError("노트 루트 밖 경로는 읽을 수 없습니다")

        if os.path.islink(joined):
            self.log.error("심링크 노트 참조 거부", jobId=job_id)
            raise SourceReadError("심링크는 허용하지 않습니다")

        return real_path

    def _notes_root(self) -> str:
        """노트 루트 반환 — 서버와 동일 값 (지시 56 D-42, 지시 58 D-44 정렬).

        우선순위: NOTES_ROOT 환경변수 → 단독 실행용 기본값.
        기본값은 실행 폴더가 아니라 이 모듈 파일 위치에서 계산한다:
        ingest/studio_ingest/worker.py → 본 디렉터리의 ../.. = 저장소 루트 →
        server/ws-local/notes. 서버 기본 노트 루트(실행 폴더 기준 'ws-local/notes',
        서버는 저장소의 server 폴더에서 실행)와 같은 폴더를 가리킨다
        (테스트: test_notes_root_default_matches_server).
        평상시에는 서버가 NOTES_ROOT를 항상 넘긴다(지시 58 D-44) — 이 기본값은
        워커를 단독으로 실행할 때의 값이다.
        """
        import os

        env = os.environ.get("NOTES_ROOT")
        if env:
            return os.path.abspath(env)
        here = os.path.dirname(os.path.abspath(__file__))
        repo_root = os.path.abspath(os.path.join(here, "..", ".."))
        return os.path.join(repo_root, "server", "ws-local", "notes")

    def _upload_root(self) -> str:
        """업로드 루트 반환 — 서버와 동일 값 (지시 11-B).

        우선순위: UPLOAD_ROOT 환경변수 → 저장소 구조 기준 기본값.
        기본값은 실행 폴더가 아니라 이 모듈 파일 위치에서 계산한다:
        ingest/studio_ingest/worker.py → 본 디렉터리의 ../.. = 저장소 루트 →
        server/uploads. 서버 기본값(저장소 루트/server/uploads)과 같은 폴더를
        가리킨다 (테스트: test_upload_root_default_matches_server).
        """
        import os

        env = os.environ.get("UPLOAD_ROOT")
        if env:
            return os.path.abspath(env)
        here = os.path.dirname(os.path.abspath(__file__))
        repo_root = os.path.abspath(os.path.join(here, "..", ".."))
        return os.path.join(repo_root, "server", "uploads")

    # 지시 23 D-5: 검수 큐 적재는 삭제됨 — 커밋 경로의 적재는 Go 서버가 담당한다.


def main() -> int:
    """인제스트 워커 엔트리포인트.

    사용법:
        studio-ingest run <jobId>       — 잡 실행 (추출 → 미리보기)

    지시 23 D-5: 커밋은 Go 서버가 담당 — 워커에는 run 명령만 남는다.
    지시 22: DATABASE_URL 환경변수가 없으면 종료 코드 2.
    접속 문자열을 로그·메시지에 싣지 않는다.
    """
    import os

    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("오류: DATABASE_URL 환경변수가 설정되지 않음", file=sys.stderr)
        return 2

    # 지시 99 D-85: 선택 환경변수. 값이 어기면 시작을 거부한다 (기본 스키마로
    # 조용히 돌아가면 격리 없이 돌게 되므로 숨기지 않는다).
    schema = os.environ.get("STUDIO_DB_SCHEMA")
    if schema:
        try:
            validate_schema_name(schema)
        except ValueError:
            print("오류: STUDIO_DB_SCHEMA 값이 잘못됨 — 시작을 거부한다",
                  file=sys.stderr)
            return 2

    worker = IngestWorker(dsn, schema)

    args = sys.argv[1:]
    if len(args) < 2:
        print("사용법: studio-ingest run <jobId>", file=sys.stderr)
        return 2

    command, job_id = args[0], args[1]

    if command == "run":
        return worker.run_job(job_id)
    else:
        print(f"알 수 없는 명령: {command}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())