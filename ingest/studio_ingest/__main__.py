"""인제스트 워커 엔트리포인트 — 잡 구동형 (확정 T-6).

상시 서버가 아니라 잡 단위로 실행된다.
현재는 껍데기이며 실제 파이프라인은 착수 5단계에서 구현한다.
"""

from __future__ import annotations

import sys

from studio_ingest.logging import Logger


def main() -> int:
    """인제스트 워커 엔트리 — 잡 인자는 추후 확장."""
    log = Logger()
    log.info("studio-ingest worker started", jobKind="ingest")
    # TODO: 착수 5단계에서 실제 파이프라인 오케스트레이션
    return 0


if __name__ == "__main__":
    sys.exit(main())
