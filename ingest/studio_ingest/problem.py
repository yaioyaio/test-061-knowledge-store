"""RFC 9457 Problem Details 에러 직렬화 — API 명세 §2.4 규격.

Go 구현(server/internal/problem)과 동일한 형식을 내야 프런트가 한 분기로 처리.
세 언어가 같은 에러 형식을 내야 한다는 것이 이 모듈의 존재 이유.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Final

# type 필드의 접두사 (API 명세 §2.4 예시 기준).
BASE_URL: Final[str] = "https://knowledge-studio.dev/errors/"


@dataclass
class Problem:
    """RFC 9457 형식의 에러 본문."""

    type: str
    title: str
    status: int
    detail: str = ""
    instance: str = ""
    requirement: str = ""
    trace_id: str = field(default="", repr=False)

    def to_dict(self) -> dict[str, Any]:
        """직렬화용 딕셔너리 — 빈 필드는 제외 (omitempty)."""
        result: dict[str, Any] = {
            "type": self.type,
            "title": self.title,
            "status": self.status,
        }
        if self.detail:
            result["detail"] = self.detail
        if self.instance:
            result["instance"] = self.instance
        if self.requirement:
            result["requirement"] = self.requirement
        if self.trace_id:
            result["traceId"] = self.trace_id
        return result

    def to_json(self) -> str:
        """JSON 문자열 — Content-Type: application/problem+json."""
        return json.dumps(self.to_dict(), ensure_ascii=False)


# 문서화된 에러 코드 상수 (API 명세 §2.4 표).
CODE_VALIDATION_FAILED: Final[str] = "validation-failed"
CODE_INVALID_GID: Final[str] = "invalid-gid"
CODE_SESSION_EXPIRED: Final[str] = "session-expired"
CODE_SINGLE_USER_LOCKED: Final[str] = "single-user-locked"
CODE_BUCKET_NOT_FOUND: Final[str] = "bucket-not-found"
CODE_NODE_NOT_FOUND: Final[str] = "node-not-found"
CODE_STORE_BUSY: Final[str] = "store-busy"
CODE_BUCKET_NOT_EMPTY: Final[str] = "bucket-not-empty"
CODE_MIGRATION_IN_PROGRESS: Final[str] = "migration-in-progress"
CODE_UPLOAD_TOO_LARGE: Final[str] = "upload-too-large"
CODE_PHYSICAL_INTEGRATION_FORBIDDEN: Final[str] = "physical-integration-forbidden"
CODE_RATE_LIMITED: Final[str] = "rate-limited"
CODE_INTERNAL_ERROR: Final[str] = "internal-error"
CODE_STORE_UNAVAILABLE: Final[str] = "store-unavailable"
CODE_LLM_BACKEND_UNAVAILABLE: Final[str] = "llm-backend-unavailable"


def new(code: str, status: int) -> Problem:
    """기본 Problem을 만든다. 호출자가 부가 필드를 채워 반환한다."""
    return Problem(
        type=BASE_URL + code,
        title=_title_from_code(code),
        status=status,
    )


def _title_from_code(code: str) -> str:
    """에러 코드를 제목으로 변환 — 문서 표의 제목 형식."""
    return " ".join(word.capitalize() for word in code.split("-"))
