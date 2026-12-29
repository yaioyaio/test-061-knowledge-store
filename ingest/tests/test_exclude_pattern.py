"""지시 113 D-99 7번 — 인제스트 제외 패턴 맞춤 검사.

사례 표(testdata/exclude-patterns.json)를 읽어 Go 테스트와 같은 규칙을
검사한다. 같은 표를 두 구현이 함께 읽으므로 어긋남이 즉시 잡힌다.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from studio_ingest.exclude_pattern import BUILTIN_PATTERNS, match, match_builtin_and_user

CASES_PATH = Path(__file__).resolve().parents[2] / "testdata" / "exclude-patterns.json"


def _load_cases() -> list[dict]:
    data = json.loads(CASES_PATH.read_text(encoding="utf-8"))
    cases = data["cases"]
    assert len(cases) >= 20, f"사례 {len(cases)}건 — 표는 20건 이상이어야 한다"
    return cases


@pytest.mark.parametrize(
    "case",
    _load_cases(),
    ids=[c["note"] for c in _load_cases()],
)
def test_case_table(case: dict) -> None:
    """사례 표의 모든 사례 — 같은 표를 Go 테스트가 함께 읽는다."""
    got = match(case["path"], [case["pattern"]])
    assert got == case["expect"], (
        f"사례 ({case['note']}): 경로 {case['path']!r} 패턴 {case['pattern']!r} "
        f"→ {got}, 기대 {case['expect']}"
    )


def test_builtin_patterns_catch_secrets() -> None:
    """내장 패턴이 시크릿 파일을 잡는다."""
    secrets = [
        ".env",
        ".env.local",
        "app.env",
        "server.pem",
        "private.key",
        "identity.p12",
        "identity.pfx",
        "app.jks",
        "app.keystore",
        "id_rsa",
        "id_ed25519",
        "credentials.json",
        "Secrets.md",
    ]
    for s in secrets:
        assert match(s, BUILTIN_PATTERNS), f"내장 패턴이 잡지 않음: {s!r}"


def test_builtin_patterns_spare_normal() -> None:
    """일반 파일이 오제외되지 않는다."""
    normal = [
        "README.md",
        "environment.md",
        "keynote.md",
        "src/main.ts",
        "docs/guide.txt",
    ]
    for s in normal:
        assert not match(s, BUILTIN_PATTERNS), f"일반 파일이 오제외됨: {s!r}"


def test_match_builtin_and_user() -> None:
    """내장+사용자 합침 검사."""
    assert match_builtin_and_user("build/output.js", ["build"])
    assert match_builtin_and_user("certs/server.pem", None)
    assert not match_builtin_and_user("docs/readme.md", ["*.log"])
