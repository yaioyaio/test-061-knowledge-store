"""인제스트 워커 엔트리포인트 — 잡 구동형 (확정 T-6).

상시 서버가 아니라 잡 단위로 실행된다.
사용법:
    python -m studio_ingest run <jobId>     — 잡 실행 (추출 → 미리보기)

지시 23 D-5: 커밋(검수 큐 적재·그래프 반영)은 Go 서버가 담당한다.
워커에는 run 명령만 남는다.
지시 22: DATABASE_URL 환경변수가 없으면 종료 코드 2.
"""

from __future__ import annotations

import os
import sys

from studio_ingest.logging import Logger


def main() -> int:
    """인제스트 워커 엔트리 — run 명령 분기."""
    log = Logger()

    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("오류: DATABASE_URL 환경변수가 설정되지 않음", file=sys.stderr)
        return 2

    args = sys.argv[1:]
    if len(args) < 2:
        print("사용법: studio-ingest run <jobId>", file=sys.stderr)
        return 2

    command, job_id = args[0], args[1]

    # 지시 99 D-85: 선택 환경변수. 값이 있으면 워커는 그 스키마만 본다.
    from studio_ingest.worker import IngestWorker, validate_schema_name

    schema = os.environ.get("STUDIO_DB_SCHEMA")
    if schema:
        try:
            validate_schema_name(schema)
        except ValueError:
            print("오류: STUDIO_DB_SCHEMA 값이 잘못됨 — 시작을 거부한다",
                  file=sys.stderr)
            return 2

    # worker는 늦게 임포트 (DATABASE_URL 확인 후)
    worker = IngestWorker(dsn, schema)

    if command == "run":
        return worker.run_job(job_id)

    log.error("알 수 없는 명령", cmd=command)
    print(f"알 수 없는 명령: {command}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
