"""ULID 테스트 — API 명세 §2.2 규격 검증."""

from __future__ import annotations

import pytest

from studio_ingest.ulid import (
    CROCKFORD_ALPHABET,
    LENGTH,
    ULIDFormatError,
    new,
    new_with_time,
    parse,
    prefix,
)


def test_new_generates_26_char_crockford() -> None:
    """생성값이 26자이고 크록포드 알파벳만 쓰는지."""
    ulid = new()
    assert len(ulid) == LENGTH
    for ch in ulid:
        assert ch in CROCKFORD_ALPHABET


def test_new_is_time_sortable() -> None:
    """시각순 생성값이 문자열순으로도 시간순인지 — ULID 핵심 보장."""
    base = 1798772400.0  # 2026-12-27 09:00:00 UTC
    earlier = new_with_time(base)
    later = new_with_time(base + 0.001)  # +1ms
    assert earlier < later


def test_new_is_random_within_same_millisecond() -> None:
    """같은 밀리초 내 생성값이 다른지."""
    base = 1798772400.0
    seen: set[str] = set()
    for _ in range(100):
        ulid = new_with_time(base)
        assert ulid not in seen, f"중복 생성: {ulid}"
        seen.add(ulid)


def test_parse_rejects_invalid_format() -> None:
    """잘못된 형식 거절."""
    invalid = [
        "",  # 빈 문자열
        "short",  # 길이 부족
        "01J8ZK3M9QABCDEFGHJKMNPQRSTVWXY!",  # 길이 27 + 잘못된 문자
        "01J8ZK3M9QABCDEFGHJKMNPQRSTVWXX",  # 잘못된 문자 X
    ]
    for s in invalid:
        with pytest.raises(ULIDFormatError):
            parse(s)


def test_parse_accepts_valid_ulid() -> None:
    """유효한 ULID 수용."""
    ulid = new()
    assert parse(ulid) == ulid.upper()


def test_prefix_format() -> None:
    """접두사 형식이 API 명세 §2.2 표와 맞는지."""
    ulid = new()
    assert prefix("ws", ulid) == f"ws-{ulid}"
    assert prefix("bkt", ulid) == f"bkt-{ulid}"
    assert prefix("job", ulid) == f"job-{ulid}"
    assert prefix("bkp", ulid) == f"bkp-{ulid}"
