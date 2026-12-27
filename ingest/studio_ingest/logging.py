"""구조화 로깅 컨벤션 — 코딩 규칙 §1.5 규격.

JSON 한 줄 1이벤트. 공통 필수: ts·level·svc·msg.
이 워커의 svc는 "ingest".
시크릿은 어떤 필드에도 싣지 않는다.
"""

from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Final

# 이 프로세스의 식별자 (코딩 규칙 §1.5: api|ingest|query).
SERVICE_NAME: Final[str] = "ingest"

# 시크릿 마스킹 패턴 — 코딩 규칙 §1.2.
SECRET_PATTERNS: Final[tuple[str, ...]] = (
    "password",
    "token",
    "secret",
    "apikey",
    "api_key",
    "authorization",
)


@dataclass
class Logger:
    """JSON 라인 출력 로거."""

    def info(self, msg: str, **fields: Any) -> None:
        """info 레벨 이벤트를 기록한다."""
        self._emit("info", msg, fields)

    def warn(self, msg: str, **fields: Any) -> None:
        """warn 레벨 이벤트를 기록한다."""
        self._emit("warn", msg, fields)

    def error(self, msg: str, err: BaseException | None = None, **fields: Any) -> None:
        """error 레벨 이벤트를 기록한다. err에 원인을 담는다."""
        if err is not None:
            fields["err"] = str(err)
        self._emit("error", msg, fields)

    def _emit(self, level: str, msg: str, fields: dict[str, Any]) -> None:
        event: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
            "level": level,
            "svc": SERVICE_NAME,
            "msg": msg,
        }
        # 상관 필드 병합 (문서 순서 유지)
        for key in ("traceId", "req", "status", "elapsedMs", "jobId", "bucketId"):
            if key in fields:
                event[key] = fields.pop(key)
        if "err" in fields:
            event["err"] = fields.pop("err")
        # 나머지 필드
        event.update(fields)

        line = json.dumps(event, ensure_ascii=False, default=str)
        sys.stdout.write(line + "\n")


def mask_secrets(s: str) -> str:
    """시크릿 추정 키가 있으면 [REDACTED]를 반환한다."""
    lower = s.lower()
    for pattern in SECRET_PATTERNS:
        if pattern in lower:
            return "[REDACTED]"
    return s
