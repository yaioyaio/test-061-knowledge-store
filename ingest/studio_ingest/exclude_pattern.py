"""인제스트 제외 패턴의 내장 목록과 맞춤 규칙 (지시 113 D-99).

서버 쪽 같은 규칙은 Go 구현(server/internal/excludepattern)이 갖고,
두 구현은 저장소 루트의 testdata/exclude-patterns.json 사례 표로 묶인다.

맞추는 규칙 (내장·사용자 패턴 공통):
  - 글롭: ``*`` 와 ``?`` 만 특수 문자로 본다.
  - 대소문자 구분 없음.
  - 경로를 ``/`` 로 나눈 각 마디에 대해 맞춘다 — 어느 한 마디라도 맞으면 제외.
  - 패턴에 ``/`` 가 들어 있으면 상대 경로 전체에도 맞춰 본다.
  - 역슬래시(``\\``)는 ``/`` 로 바꿔서 본다.
"""

from __future__ import annotations

# 내장 시크릿 패턴 — 항상 적용, 설정으로 끌 수 없다 (지시 113 D-99 1번).
BUILTIN_PATTERNS: list[str] = [
    ".env",
    ".env.*",
    "*.env",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.jks",
    "*.keystore",
    "id_rsa*",
    "id_ed25519*",
    "*credential*",
    "*secret*",
]


def _glob_match(s: str, pattern: str) -> bool:
    """글롭(*·?) 매칭 — 대소문자는 이미 접은 소문자열에 대해 호출한다.

    반복 방식으로 구현한다 (재귀 깊이 방지). ``*`` 는 임의 길이(0 포함),
    ``?`` 는 임의 한 문자. 문자 단위 — 유니코드 문자를 자르지 않는다.
    """
    si = pi = 0
    star_si = star_pi = -1
    while si < len(s):
        if pi < len(pattern) and (pattern[pi] == "?" or pattern[pi] == s[si]):
            si += 1
            pi += 1
        elif pi < len(pattern) and pattern[pi] == "*":
            star_pi = pi
            star_si = si
            pi += 1
        elif star_si >= 0:
            pi = star_pi + 1
            star_si += 1
            si = star_si
        else:
            return False
    while pi < len(pattern) and pattern[pi] == "*":
        pi += 1
    return pi == len(pattern)


def match(path: str, patterns: list[str]) -> bool:
    """경로가 패턴 목록 중 하나라도 맞으면 True. 규칙은 모듈 주석과 같다."""
    if not path or not patterns:
        return False
    p = path.replace("\\", "/").lower()
    segments = p.split("/")

    for pattern in patterns:
        pat = pattern.replace("\\", "/").lower()
        if not pat:
            continue
        for seg in segments:
            if _glob_match(seg, pat):
                return True
        if "/" in pat and _glob_match(p, pat):
            return True
    return False


def match_builtin_and_user(path: str, user_patterns: list[str] | None) -> bool:
    """내장 패턴과 사용자 패턴을 합쳐 검사한다. 사용자 패턴이 없어도 내장은 항상 적용."""
    all_patterns = list(BUILTIN_PATTERNS)
    if user_patterns:
        all_patterns.extend(user_patterns)
    return match(path, all_patterns)
