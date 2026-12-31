"""시맨틱 추출 LLM 클라이언트 — 로컬(Ollama) 우선 (R-ING-2).

역할: 텍스트 조각을 받아 노드 후보(라벨·유형·신뢰도)를 추출한다.
백엔드: 설정의 llmBackendProvider/llmBackendEndpoint로 결정.
  모델명은 설정 키 llmBackendModel (지시 38 D-31) — 빈 값이면 기본 모델.
  - "ollama": 로컬 Ollama (데이터 레지던시 — 기본 옵션)
  - "openai-compatible": 키 없는 로컬 서버(llama.cpp·LM Studio·vLLM 등)
    (지시 116 D-102 — 인증 헤더를 보내지 않으므로 키가 필요한 서비스는 미지원)
  - "none": 추출 비활성 — 빈 결과 (인제스트는 메타데이터만 수집)

설계 원칙:
  - LLM 출력은 전부 미확정 — 검수 큐를 거쳐야 확정된다 (화면 21 게이트).
  - 추출 실패는 잡 실패가 아니라 skipped 목록으로 (R-ING-1 배제 목록과 동일 규칙).

LLM 호출 방어 (지시 116 D-102 3번) — ollama·openai-compatible·health_check 공통:
  - 호출 전에 엔드포인트를 검사한다 (스킴 http·https, 호스트 있음, 사용자정보
    없음 — 서버 settinghandler.validateEndpoint 와 같은 규칙).
  - 리다이렉트를 따라가지 않는다 (3xx 는 실패).
  - 오류 문구에 엔드포인트 값과 응답 본문을 싣지 않는다 — 고정 사유만 쓴다.
  - 루프백·사설 대역은 막지 않는다 (로컬 LLM 이 제품 전제 — 서버 쪽과 같은 판단).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any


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
- 확신 없으면 confidence를 0.3 이하로.
- 텍스트에 없는 내용은 추측하지 말 것.
- 설명·마크다운 fences 없이 JSON 배열만 출력.
"""


# 기본 모델 — 설정에 모델명이 없을 때 쓴다 (지시 38 D-31).
DEFAULT_MODEL = "llama3.1"

# 고정 오류 사유 (지시 116 D-102 3(c)) — 엔드포인트 값·응답 본문을 싣지 않는다.
# 예외 문구에는 주소가 섞이므로 그대로 쓰지 않고 이 목록에서만 고른다.
_LLM_ERR_CONNECT = "LLM 연결 실패"
_LLM_ERR_TIMEOUT = "LLM 시간 초과"
_LLM_ERR_FORMAT = "LLM 응답 형식 오류"
_LLM_ERR_REDIRECT = "LLM 리다이렉트 거부"
_LLM_ERR_ADDRESS = "LLM 주소 형식 오류"


class _RedirectRefused(Exception):
    """리다이렉트가 감지되면 일으키는 신호 — 따라가지 않는다 (지시 116 3(b))."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """리다이렉트 미추종 오프너용 핸들러 — 리다이렉트를 만나면 신호를 낸다."""

    def redirect_request(  # type: ignore[override]
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: Any,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        raise _RedirectRefused()


def validate_llm_endpoint(raw: str) -> bool:
    """엔드포인트 안전 검사 (지시 116 D-102 3(a)).

    규칙은 서버 settinghandler.validateEndpoint 와 같다: 스킴 http·https 만,
    호스트가 비어 있지 않아야 하고, 사용자정보(user:pass@)가 있으면 거부.
    로컬 LLM 이 제품 전제라 루프백·사설 대역은 통과시킨다.
    위반을 판단해도 오류 문구에 주소를 싣지 않는다 — True/False 만 돌려준다.
    """
    if not raw:
        return False
    try:
        u = urllib.parse.urlsplit(raw)
    except ValueError:
        return False
    if u.scheme not in ("http", "https"):
        return False
    if not u.hostname:
        return False
    if u.username is not None or u.password is not None:
        return False
    return True


def _open_llm(req: urllib.request.Request, timeout: float) -> Any:
    """리다이렉트를 따라가지 않는 오프너로 요청을 보낸다.

    리다이렉트를 만나면 _RedirectRefused 가 나므로 3xx 는 항상 실패다.
    """
    opener = urllib.request.build_opener(_NoRedirect)
    return opener.open(req, timeout=timeout)


def _llm_error(exc: BaseException) -> str:
    """예외를 고정 사유 중 하나로 바꾼다 (지시 116 3(c)).

    원본 예외 문구(주소·본문 포함)는 버린다 — 로그에도 싣지 않는다.
    """
    if isinstance(exc, _RedirectRefused):
        return _LLM_ERR_REDIRECT
    if isinstance(exc, TimeoutError):
        return _LLM_ERR_TIMEOUT
    if isinstance(exc, urllib.error.HTTPError):
        # 서버가 응답은 줬지만 상태 코드가 실패 — 본문은 싣지 않는다.
        return _LLM_ERR_FORMAT
    return _LLM_ERR_CONNECT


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

        if self.provider == "openai-compatible":
            return self._extract_openai_compatible(text, source)

        return ExtractionResult(
            nodes=[],
            skipped=[],
            error=f"지원하지 않는 프로바이더: {self.provider}",
        )

    def _extract_ollama(self, text: str, source: str) -> ExtractionResult:
        """Ollama 생성 API 호출 — /api/generate (단순, 스트리밍 불필요)."""
        # 지시 116 3(a): 호출 전에 주소를 검사한다 — 어기면 호출하지 않는다.
        if not validate_llm_endpoint(self.endpoint):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_ADDRESS
            )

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

        # 지시 116 3(b)(c): 리다이렉트 미추종, 고정 사유만 반환.
        try:
            with _open_llm(req, self.timeout) as res:
                raw = res.read()
        except (urllib.error.URLError, TimeoutError, OSError, _RedirectRefused) as e:
            return ExtractionResult(
                nodes=[], skipped=[], error=_llm_error(e)
            )

        try:
            body = json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_FORMAT
            )

        response_text = body.get("response", "")
        return self._parse_response(response_text, source)

    def _extract_openai_compatible(
        self, text: str, source: str
    ) -> ExtractionResult:
        """openai-compatible 채팅 완성 호출 (지시 116 D-102 결정 1).

        POST {엔드포인트}/v1/chat/completions — 엔드포인트가 이미 /v1 로
        끝나면 덧붙이지 않는다 (서버 연결 시험의 경로 규칙과 같게).
        키를 보내지 않는다 (결정 2) — 키 없는 로컬 서버만 대상이다.
        모델 설정이 비어 있으면 호출하지 않고 '모델명이 필요합니다' 를
        돌려준다 (기본 모델 llama3.1 은 ollama 전용 이름이라 대체하지 않는다).
        """
        if not validate_llm_endpoint(self.endpoint):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_ADDRESS
            )

        model = (self.model or "").strip()
        if not model:
            return ExtractionResult(
                nodes=[], skipped=[], error="모델명이 필요합니다"
            )

        base = self.endpoint
        if base.endswith("/v1"):
            url = f"{base}/chat/completions"
        else:
            url = f"{base}/v1/chat/completions"

        payload = json.dumps(
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": _SYSTEM_PROMPT},
                    # ollama 와 같은 길이 한도 (결정 1).
                    {"role": "user", "content": text[:12000]},
                ],
                "temperature": 0.1,
                "stream": False,
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with _open_llm(req, self.timeout) as res:
                raw = res.read()
        except (urllib.error.URLError, TimeoutError, OSError, _RedirectRefused) as e:
            return ExtractionResult(
                nodes=[], skipped=[], error=_llm_error(e)
            )

        try:
            body = json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_FORMAT
            )

        # 응답은 choices[0].message.content — 없으면 형식 오류 (본문은 싣지 않음).
        try:
            content = body["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_FORMAT
            )
        if not isinstance(content, str):
            return ExtractionResult(
                nodes=[], skipped=[], error=_LLM_ERR_FORMAT
            )

        return self._parse_response(content, source)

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

            # 신뢰도 태그 — 추출 단계 규칙: 0.7 이상 EXTRACTED, 0.3 초과 INFERRED, 0.3 이하 AMBIGUOUS (지시 462 — 잠정 결정)
            if conf >= 0.7:
                tag = "EXTRACTED"
            elif conf > 0.3:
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
    """Ollama 연결 테스트 (GET /settings/llm-backend/test 용).

    지시 116 D-102 3번 — 추출과 같은 방어: 주소 검사, 리다이렉트 미추종.
    실패하면 False 만 돌려준다 (사유 문구가 없다 — 부울 반환이라 주소가
    새지 않는다).
    """
    if not validate_llm_endpoint(endpoint):
        return False
    try:
        with _open_llm(
            urllib.request.Request(f"{endpoint.rstrip('/')}/api/tags"),
            timeout=timeout_seconds,
        ) as res:
            return bool(res.status == 200)
    except (urllib.error.URLError, TimeoutError, OSError, _RedirectRefused):
        return False