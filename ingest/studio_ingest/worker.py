"""인제스트 워커 — 잡 실행 파이프라인.

착수 5단계: 저장소/문서 → 시맨틱 추출 → 검수 큐 적재.
R-ING-1: 장시간 잡 직렬 실행 — 같은 버킷의 잡은 하나씩.

실행 형상: 잡 구동형 (확정 T-6) — 상시 서버가 아니라 잡 단위 실행.
"""

from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

from studio_ingest.logging import Logger
from studio_ingest.ulid import new as new_ulid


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
    3. 시맨틱 추출 (LLM 백엔드 — 현재는 스텁)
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
        if job.preview:
            self._enqueue_review_items(job, job.preview)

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
        """시맨틱 추출 — 현재는 스텁.

        실제 구현 (착수 후속):
        - 저장소: git 클론 → 파일 파싱 → LLM 시맨틱 추출
        - 문서: 텍스트 추출 → LLM 시맨틱 추출
        - 현재: 소스 참조만 있는 빈 결과
        """
        # 스텁: 빈 결과 — 실제 LLM 연동은 착수 후속 단계
        # R-ING-1: 배제 목록(skipped)은 여기서 반영
        return []

    def _enqueue_review_items(self, job: IngestJob, preview: dict[str, Any]) -> None:
        """검수 큐에 적재한다 — review_item 테이블."""
        import psycopg

        nodes = preview.get("nodes", [])
        if not nodes:
            return

        try:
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
        except Exception as e:
            self.log.error("검수 큐 적재 실패", err=e, jobId=job.id)


def main() -> int:
    """인제스트 워커 엔트리포인트.

    사용법:
        studio-ingest run <jobId>       — 잡 실행
        studio-ingest commit <jobId>    — 미리보기 확정 → 적재
    """
    import os

    dsn = os.environ.get(
        "DATABASE_URL", "postgresql://yaio@127.0.0.1:5433/knowledge_studio"
    )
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