"""인제스트 워커 엔트리포인트 — 잡 구동형 (확정 T-6).

상시 서버가 아니라 잡 단위로 실행된다.
사용법:
    python -m studio_ingest run <jobId>     — 잡 실행 (추출 → 미리보기)
    python -m studio_ingest commit <jobId>  — 미리보기 확정 → 검수 큐 적재
"""

from __future__ import annotations

import os
import sys

from studio_ingest.logging import Logger
from studio_ingest.worker import IngestWorker


def main() -> int:
    """인제스트 워커 엔트리 — run/commit 명령 분기."""
    log = Logger()

    args = sys.argv[1:]
    if len(args) < 2:
        print("사용법: studio-ingest <run|commit> <jobId>", file=sys.stderr)
        return 2

    command, job_id = args[0], args[1]

    dsn = os.environ.get(
        "DATABASE_URL",
        "postgresql://yaio@127.0.0.1:5433/knowledge_studio",
    )
    worker = IngestWorker(dsn)

    if command == "run":
        return worker.run_job(job_id)
    if command == "commit":
        return worker.commit_job(job_id)

    log.error("알 수 없는 명령", cmd=command)
    print(f"알 수 없는 명령: {command}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())