"""시맨틱 추출 LLM 클라이언트 — 로컬(Ollama) 우선 (R-ING-2).

역할: 텍스트 조각을 받아 노드 후보(라벨·유형·신뢰도)를 추출한다.
백엔드: 설정의 llmBackendProvider/llmBackendEndpoint로 결정.
  모델명은 설정 키 llmBackendModel (지시 38 D-31) — 빈 값이면 기본 모델.
  - "ollama": 로컬 Ollama (데이터 레지던시 — 기본 옵션)
  - "none": 추출 비활성 — 빈 결과 (인제스트는 메타데이터만 수집)

설계 원칙:
  - LLM 출력은 전부 미확정 — 검수 큐를 거쳐야 확정된다 (화면 21 게이트).
  - 추출 실패는 잡 실패가 아니라 skipped 목록으로 (R-ING-1 배제 목록과 동일 규칙).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass


@dataclass
class ExtractionNode:
    """추출된 노드 후보 — 확정 전이므로 confidenceTag는 항상 추출 단계 값."""

    label: str
    node_type: str
    confidence_tag: str  # EXTRACTED | INFERRED | AMBIGUOUS
    confidence: float
    source: str
    excerpt: str = ""


@dataclass
class ExtractionResult:
    """추출 결과 전체 — 노드 목록 + 배제·실패 목록."""

    nodes: list[ExtractionNode]
    skipped: list[str]  # 배제 사유 (R-ING-1)
    error: str | None = None


# 시스템 프롬프트 — 추출 스키마를 고정한다.
_SYSTEM_PROMPT = """당신은 지식 그래프 추출기입니다.
주어진 텍스트에서 의미 있는 개념(노드)을 추출해 JSON 배열로만 답하세요.

각 항목 형식:
{"label": "이름", "type": "개념|결정|사실|작업|인물", "confidence": 0.0~1.0, "excerpt": "근거 문장"}

규칙:
- 확신 없으면 confidence를 0.3 미만으로.
- 텍스트에 없는 내용은 추측하지 말 것.
- 설명·마크다운 fences 없이 JSON 배열만 출력.
"""


# 기본 모델 — 설정에 모델명이 없을 때 쓴다 (지시 38 D-31).
DEFAULT_MODEL = "llama3.1"


class LlmClient:
    """LLM 백엔드 클라이언트 — 프로바이더별 분기는 여기서."""

    def __init__(
        self,
        provider: str,
        endpoint: str,
        model: str = "",
        timeout_seconds: float = 120.0,
    ) -> None:
        self.provider = provider
        self.endpoint = endpoint.rstrip("/")
        # 지시 38 D-31: 모델명은 설정에서 온다. 빈 값이면 기본 모델을 쓴다.
        self.model = model
        self.timeout = timeout_seconds

    @property
    def enabled(self) -> bool:
        return self.provider != "none" and self.endpoint != ""

    def extract(self, text: str, source: str) -> ExtractionResult:
        """텍스트에서 노드 후보를 추출한다. 실패 시 error 필드로 반환."""
        if not self.enabled:
            return ExtractionResult(nodes=[], skipped=["llm-disabled"], error=None)

        if self.provider == "ollama":
            return self._extract_ollama(text, source)

        return ExtractionResult(
            nodes=[],
            skipped=[],
            error=f"지원하지 않는 프로바이더: {self.provider}",
        )

    def _extract_ollama(self, text: str, source: str) -> ExtractionResult:
        """Ollama 생성 API 호출 — /api/generate (단순, 스트리밍 불필요)."""
        payload = json.dumps(
            {
                "model": self.endpoint_model(),
                "system": _SYSTEM_PROMPT,
                "prompt": text[:12000],  # 컨텍스트 한도 방어
                "stream": False,
                "options": {"temperature": 0.1},
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            f"{self.endpoint}/api/generate",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                body = json.loads(res.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            return ExtractionResult(nodes=[], skipped=[], error=f"LLM 호출 실패: {e}")

        response_text = body.get("response", "")
        return self._parse_response(response_text, source)

    def endpoint_model(self) -> str:
        """요청에 쓸 모델명 — 설정 키 llmBackendModel 이 있으면 그 값 (지시 38 D-31).

        빈 값(또는 미설정·None)이면 기본 모델 'llama3.1' 을 쓴다. 서버 측 검증은
        settinghandler.validModelSetting (문자열 1~200자, 제어문자 거부) 이 하고,
        여기서는 빈 값만 기본값으로 대체한다.
        """
        return (self.model or "").strip() or DEFAULT_MODEL

    def _parse_response(self, response_text: str, source: str) -> ExtractionResult:
        """LLM 응답 JSON 파싱 — 실패해도 잡은 죽지 않는다 (skipped로)."""
        text = response_text.strip()

        # 마크다운 fences 제거 (지시 불응 방어)
        if text.startswith("```"):
            lines = text.splitlines()
            text = "\n".join(
                line for line in lines if not line.strip().startswith("```")
            )

        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return ExtractionResult(
                nodes=[],
                skipped=[f"invalid-json:{source}"],
                error=None,
            )

        if not isinstance(data, list):
            return ExtractionResult(
                nodes=[],
                skipped=[f"not-a-list:{source}"],
                error=None,
            )

        nodes: list[ExtractionNode] = []
        for item in data:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label", "")).strip()
            if not label:
                continue

            confidence = item.get("confidence", 0.5)
            try:
                conf = float(confidence)
            except (TypeError, ValueError):
                conf = 0.5
            conf = max(0.0, min(1.0, conf))

            # 신뢰도 태그 — 추출 단계 규칙: 0.7 이상 EXTRACTED, 미만 AMBIGUOUS
            if conf >= 0.7:
                tag = "EXTRACTED"
            elif conf >= 0.3:
                tag = "INFERRED"
            else:
                tag = "AMBIGUOUS"

            nodes.append(
                ExtractionNode(
                    label=label,
                    node_type=str(item.get("type", "개념")),
                    confidence_tag=tag,
                    confidence=conf,
                    source=source,
                    excerpt=str(item.get("excerpt", ""))[:500],
                )
            )

        return ExtractionResult(nodes=nodes, skipped=[])


def health_check(endpoint: str, timeout_seconds: float = 5.0) -> bool:
    """Ollama 연결 테스트 (GET /settings/llm-backend/test 용)."""
    try:
        with urllib.request.urlopen(
            urllib.request.Request(f"{endpoint.rstrip('/')}/api/tags"),
            timeout=timeout_seconds,
        ) as res:
            return bool(res.status == 200)
    except (urllib.error.URLError, TimeoutError, OSError):
        return False