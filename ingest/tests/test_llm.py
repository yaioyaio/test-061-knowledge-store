"""시맨틱 추출 LLM 클라이언트 테스트 — 파싱·태깅·배제 규칙 검증.

실제 HTTP 호출은 하지 않는다 — 파싱 로직만 단위 테스트.
"""

from __future__ import annotations

from studio_ingest.llm import DEFAULT_MODEL, ExtractionResult, LlmClient


def _client() -> LlmClient:
    return LlmClient(provider="ollama", endpoint="http://127.0.0.1:11434")


def test_disabled_when_none() -> None:
    """프로바이더가 none이면 비활성 — 추출하지 않는다."""
    client = LlmClient(provider="none", endpoint="")
    assert not client.enabled
    result = client.extract("아무 텍스트", "src.md")
    assert result.nodes == []
    assert "llm-disabled" in result.skipped


def test_enabled_requires_both() -> None:
    """프로바이더가 있어도 엔드포인트가 없으면 비활성."""
    client = LlmClient(provider="ollama", endpoint="")
    assert not client.enabled


def test_parse_valid_response() -> None:
    """정상 JSON 배열 응답 — 노드로 변환된다."""
    response = """
[
  {"label": "스토어 분할 규칙", "type": "결정", "confidence": 0.9, "excerpt": "프로젝트당 스토어 1개"},
  {"label": "벡터 인덱스", "type": "개념", "confidence": 0.4, "excerpt": "고려 중"}
]
"""
    result = _client()._parse_response(response, "아키텍처.md")
    assert result.error is None
    assert len(result.nodes) == 2
    n0 = result.nodes[0]
    assert n0.label == "스토어 분할 규칙"
    assert n0.node_type == "결정"
    assert n0.source == "아키텍처.md"
    assert n0.excerpt == "프로젝트당 스토어 1개"


def test_confidence_tag_thresholds() -> None:
    """신뢰도 태그 경계: >=0.7 EXTRACTED, >0.3 INFERRED, 0.3 이하 AMBIGUOUS (지시 462)."""
    response = """
[
  {"label": "A", "confidence": 0.85},
  {"label": "B", "confidence": 0.7},
  {"label": "C", "confidence": 0.5},
  {"label": "F", "confidence": 0.31},
  {"label": "G", "confidence": 0.3},
  {"label": "D", "confidence": 0.29},
  {"label": "E", "confidence": 0.0}
]
"""
    result = _client()._parse_response(response, "s.md")
    tags = [n.confidence_tag for n in result.nodes]
    assert tags == ["EXTRACTED", "EXTRACTED", "INFERRED", "INFERRED", "AMBIGUOUS", "AMBIGUOUS", "AMBIGUOUS"]


def test_confidence_clamped() -> None:
    """범위 밖 confidence는 0~1로 클램프."""
    response = """
[
  {"label": "A", "confidence": 5},
  {"label": "B", "confidence": -3}
]
"""
    result = _client()._parse_response(response, "s.md")
    assert result.nodes[0].confidence == 1.0
    assert result.nodes[1].confidence == 0.0


def test_invalid_confidence_defaults() -> None:
    """confidence가 숫자가 아니면 기본값 0.5."""
    response = """[{"label": "A", "confidence": "여기요"}]"""
    result = _client()._parse_response(response, "s.md")
    assert result.nodes[0].confidence == 0.5


def test_markdown_fences_stripped() -> None:
    """마크다운 코드 펜스로 감싸진 응답도 파싱된다."""
    response = """```json
[{"label": "A", "confidence": 0.9}]
```"""
    result = _client()._parse_response(response, "s.md")
    assert len(result.nodes) == 1
    assert result.nodes[0].label == "A"


def test_invalid_json_goes_to_skipped() -> None:
    """JSON 파싱 실패는 에러가 아니라 skipped — 잡은 죽지 않는다."""
    result = _client()._parse_response("이건 JSON이 아닙니다", "s.md")
    assert result.error is None
    assert result.nodes == []
    assert any("invalid-json" in s for s in result.skipped)


def test_not_a_list_goes_to_skipped() -> None:
    """JSON 배열이 아닌 객체 응답도 skipped."""
    result = _client()._parse_response('{"label": "A"}', "s.md")
    assert result.nodes == []
    assert any("not-a-list" in s for s in result.skipped)


def test_missing_label_skipped() -> None:
    """라벨이 없으면 해당 항목만 무시."""
    response = """
[
  {"label": "", "confidence": 0.9},
  {"label": "유효", "confidence": 0.9},
  "문자열 항목"
]
"""
    result = _client()._parse_response(response, "s.md")
    assert len(result.nodes) == 1
    assert result.nodes[0].label == "유효"


def test_excerpt_truncated() -> None:
    """발췌는 500자로 절단된다."""
    response = """[{"label": "A", "excerpt": """ + '"' + "가" * 800 + '"' + "}]"""
    result = _client()._parse_response(response, "s.md")
    assert len(result.nodes[0].excerpt) == 500


def test_unsupported_provider_error() -> None:
    """지원하지 않는 프로바이더는 에러로 반환 — 크래시하지 않는다."""
    client = LlmClient(provider="openai", endpoint="http://x")
    result = client.extract("텍스트", "s.md")
    assert result.error is not None
    assert result.nodes == []

# ── 지시 38 D-31: 모델명은 설정 키 llmBackendModel 에서 온다 ──


def test_model_setting_used_when_present() -> None:
    """설정 모델명이 있으면 그 값으로 요청한다 (하드코딩 아님)."""
    client = LlmClient(provider="ollama", endpoint="http://127.0.0.1:11434", model="qwen3")
    assert client.endpoint_model() == "qwen3"


def test_model_setting_empty_falls_back_to_default() -> None:
    """빈 값이면 기본 모델 — 지어낸 모델명을 쓰지 않는다."""
    for value in ("", "   ", None):
        client = LlmClient(provider="ollama", endpoint="http://127.0.0.1:11434", model=value)  # type: ignore[arg-type]
        assert client.endpoint_model() == DEFAULT_MODEL
