"""인제스트 워커 — 잡 실행 파이프라인.

착수 5단계: 저장소/문서 → 시맨틱 추출 → 검수 큐 적재.
R-ING-1: 장시간 잡 직렬 실행 — 같은 버킷의 잡은 하나씩.

실행 형상: 잡 구동형 (확정 T-6) — 상시 서버가 아니라 잡 단위 실행.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

from studio_ingest.llm import LlmClient
from studio_ingest.logging import Logger
from studio_ingest.ulid import new as new_ulid


# 지시 22 D-1: gid 형식 — '{워크스페이스ID}:{버킷ID}:{유형}-{ULID}'
GID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$")


def make_gid(workspace_id: str, bucket_id: str, node_type: str = "node") -> str:
    """gid를 만든다 (지시 22 D-1).

    형식: '{워크스페이스ID}:{버킷ID}:{유형}-{ULID}'
    만들기 직후 정규식으로 검사하고 어긋나면 예외를 낸다.
    """
    gid = f"{workspace_id}:{bucket_id}:{node_type}-{new_ulid()}"
    if not GID_PATTERN.match(gid):
        raise ValueError(f"gid 형식 불일치: 워크스페이스/버킷/유형 값 확인 필요")
    return gid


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

    책임:
    1. 잡 조회/생성 (PG)
    2. 소스 수집 (저장소 클론 또는 파일 읽기)
    3. 시맨틱 추출 (LLM 백엔드 — R-ING-2, 로컬 Ollama 우선)
    4. 검수 큐 적재 (review_item)
    5. 상태 전이 기록 (ingest_job)
    """

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn
        self.log = Logger()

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
            # 3. 소스 수집 + 시맨틱 추출
            nodes = self._extract(job)

            # 4. 미리보기 저장
            preview = {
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
            self._transition(job_id, JobState.FAILED, error=str(e))
            self.log.error("잡 실패", err=e, jobId=job_id)
            return 1

    def commit_job(self, job_id: str) -> int:
        """미리보기 확정 → 적재. 반환: 종료 코드."""
        self.log.info("잡 확정 시작", jobId=job_id)

        job = self._load_job(job_id)
        if job is None:
            self.log.error("잡을 찾을 수 없음", jobId=job_id)
            return 1

        if job.state != JobState.PREVIEW_READY:
            self.log.error(
                "미리보기 준비 상태가 아님",
                jobId=job_id,
                state=job.state.value,
            )
            return 1

        # 검수 큐 적재 — 시맨틱 추출 결과를 review_item에 넣음
        # 지시 22: 예외 시 잡을 failed로 만든다
        if job.preview:
            try:
                self._enqueue_review_items(job, job.preview)
            except Exception as e:
                self._transition(job_id, JobState.FAILED, error=f"검수 큐 적재 실패: {e}")
                self.log.error("검수 큐 적재 실패", err=e, jobId=job_id)
                return 1

        # 상태 전이: preview_ready → committed
        self._transition(job_id, JobState.COMMITTED)

        self.log.info("적재 완료", jobId=job_id)
        return 0

    # ── 내부 메서드 ──────────────────────────────────────────────────────

    def _load_job(self, job_id: str) -> IngestJob | None:
        """PG에서 잡을 조회한다."""
        import psycopg

        try:
            with psycopg.connect(self.dsn) as conn:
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
        import psycopg

        try:
            with psycopg.connect(self.dsn) as conn:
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
        import psycopg

        try:
            with psycopg.connect(self.dsn) as conn:
                conn.execute(
                    "UPDATE ingest_job SET preview = %s WHERE id = %s",
                    (json.dumps(preview, ensure_ascii=False), job_id),
                )
                conn.commit()
        except Exception as e:
            self.log.error("미리보기 저장 실패", err=e, jobId=job_id)

    def _extract(self, job: IngestJob) -> list[SemanticNode]:
        """시맨틱 추출 — 설정의 LLM 백엔드로 노드 후보를 추출한다 (R-ING-2).

        동작:
        - 설정(llmBackendProvider/llmBackendEndpoint)에서 클라이언트 생성
        - 문서/노트: 본문 텍스트를 읽어 LLM 추출
        - 저장소: R-ING-1 — 구조 그래프화는 자동, 문서는 선별 추출 (여기서는
          소스 참조만 기록 — 저장소 파일 파싱은 후속)
        - 추출 실패는 잡 실패가 아니라 빈 결과 + skipped (R-ING-1 규칙)
        """
        provider, endpoint = self._load_llm_setting()
        client = LlmClient(provider, endpoint)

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

        nodes: list[SemanticNode] = []
        # 지시 22 D-1: gid에 워크스페이스 ID와 버킷 ID 포함
        workspace_id = self._get_workspace_id(job.bucket_id)
        for en in result.nodes:
            nodes.append(
                SemanticNode(
                    gid=make_gid(workspace_id, job.bucket_id),
                    label=en.label,
                    node_type=en.node_type,
                    confidence_tag=en.confidence_tag,
                    confidence=en.confidence,
                    source=en.source,
                    excerpt=en.excerpt,
                )
            )
        return nodes

    def _get_workspace_id(self, bucket_id: str) -> str:
        """버킷에서 워크스페이스 ID를 조회한다 (지시 22 D-1)."""
        import psycopg

        try:
            with psycopg.connect(self.dsn) as conn:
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

    def _load_llm_setting(self) -> tuple[str, str]:
        """설정 테이블에서 LLM 백엔드 설정을 읽는다. 없으면 비활성."""
        import psycopg

        try:
            with psycopg.connect(self.dsn) as conn:
                rows: dict[str, Any] = dict(
                    conn.execute(
                        "SELECT key, value FROM setting "
                        "WHERE key IN ('llmBackendProvider', 'llmBackendEndpoint')"
                    ).fetchall()
                )
        except Exception as e:
            self.log.error("LLM 설정 조회 실패", err=e)
            return "none", ""

        # psycopg가 jsonb를 이미 파이썬 값으로 디코딩한다 (문자열은 그대로 str)
        provider = str(rows.get("llmBackendProvider") or "none")
        endpoint = str(rows.get("llmBackendEndpoint") or "")
        return provider, endpoint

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

    def _enqueue_review_items(self, job: IngestJob, preview: dict[str, Any]) -> None:
        """검수 큐에 적재한다 — review_item 테이블.

        지시 22: 예외를 삼키지 않고 상위로 전파한다.
        호출자(commit_job)에서 잡을 failed로 만든다.
        """
        import psycopg

        nodes = preview.get("nodes", [])
        if not nodes:
            return

        with psycopg.connect(self.dsn) as conn:
            for node in nodes:
                # AMBIGUOUS가 아닌 것만 큐에 (R-SEA-4: AMBIGUOUS는 검수 대상 아님)
                # 실제 스펙: confidenceTag가 AMBIGUOUS이면 검수 큐 제외
                if node.get("confidenceTag") == "AMBIGUOUS":
                    continue

                review_id = f"rev-{new_ulid()}"
                conn.execute(
                    "INSERT INTO review_item (id, bucket_id, target_gid, target_kind, "
                    "confidence_at_submit, promoted_tag) "
                    "VALUES (%s, %s, %s, 'node', %s, %s)",
                    (
                        review_id,
                        job.bucket_id,
                        node["gid"],
                        node.get("confidence"),
                        "EXTRACTED",
                    ),
                )
            conn.commit()

        self.log.info(
            "검수 큐 적재 완료",
            jobId=job.id,
            count=len(nodes),
        )


def main() -> int:
    """인제스트 워커 엔트리포인트.

    사용법:
        studio-ingest run <jobId>       — 잡 실행
        studio-ingest commit <jobId>    — 미리보기 확정 → 적재

    지시 22: DATABASE_URL 환경변수가 없으면 종료 코드 2.
    접속 문자열을 로그·메시지에 싣지 않는다.
    """
    import os

    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("오류: DATABASE_URL 환경변수가 설정되지 않음", file=sys.stderr)
        return 2

    worker = IngestWorker(dsn)

    args = sys.argv[1:]
    if len(args) < 2:
        print("사용법: studio-ingest <run|commit> <jobId>", file=sys.stderr)
        return 2

    command, job_id = args[0], args[1]

    if command == "run":
        return worker.run_job(job_id)
    elif command == "commit":
        return worker.commit_job(job_id)
    else:
        print(f"알 수 없는 명령: {command}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())