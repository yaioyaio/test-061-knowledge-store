"""ULID 생성·검증 — API 명세 §2.2 규격.

Go 구현(server/internal/ulid)과 동일한 결과를 내야 한다.
외부 의존성 없이 표준 라이브러리만 사용.
"""

from __future__ import annotations

import os
import time
from typing import Final

# 크록포드 base32 알파벳 — I, L, O, U 제외 (모호 문자 방지).
CROCKFORD_ALPHABET: Final[str] = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

# ULID는 26자 문자열.
LENGTH: Final[int] = 26


class ULIDFormatError(ValueError):
    """형식이 맞지 않을 때."""


def new() -> str:
    """현재 시각 기반 ULID를 생성한다.

    같은 밀리초 안에서도 랜덤 80비트가 달라 정렬 순서가 시간순을 보존한다.
    """
    return _new_with_time(time.time())


def new_with_time(t: float) -> str:
    """지정 시각(Unix 초)으로 ULID를 생성한다. 테스트 결정성용."""
    return _new_with_time(t)


def _new_with_time(t: float) -> str:
    ms = int(t * 1000)
    # 48비트 타임스탬프 (6바이트,.big-endian)
    ts = ms.to_bytes(6, "big")
    # 80비트 랜덤 (10바이트)
    rnd = os.urandom(10)
    raw = ts + rnd
    return _encode(raw)


def parse(s: str) -> str:
    """ULID 문자열을 검증하고 대문자 정규화해 반환한다."""
    if len(s) != LENGTH:
        raise ULIDFormatError(f"길이가 {LENGTH}자가 아님: {s!r}")
    upper = s.upper()
    for ch in upper:
        if ch not in CROCKFORD_ALPHABET:
            raise ULIDFormatError(f"크록포드 아닌 문자: {ch!r}")
    return upper


def prefix(prefix_name: str, ulid: str) -> str:
    """리소스별 접두사 붙인 식별자 (API 명세 §2.2 표)."""
    return f"{prefix_name}-{ulid}"


def _encode(raw: bytes) -> str:
    """128바이트를 26자 크록포드 base32로 인코딩.

    ULID 표준: 최상위 비트가 첫 문자. 26자 × 5비트 = 130비트이므로
    최상위 2비트는 0. Go 구현과 동일한 알고리즘 (Lsh 2로 130비트 공간).
    """
    # 128비트를 정수로
    value = int.from_bytes(raw, "big")
    # 130비트 공간으로 왼쪽 시프트
    shifted = value << 2
    out: list[str] = []
    for i in range(LENGTH):
        shift = 130 - 5 * (i + 1)
        idx = (shifted >> shift) & 0x1F
        out.append(CROCKFORD_ALPHABET[idx])
    return "".join(out)
