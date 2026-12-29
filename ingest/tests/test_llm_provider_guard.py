"""지시 116 D-102 — 워커의 openai-compatible 추출 + LLM 호출 방어.

실패 확인(할 일 2)과 기대값 전환(할 일 6)을 한 파일에 둔다.
스텁은 127.0.0.1 임의 포트의 표준 라이브러리 http.server만 쓴다 — 외부 네트워크 없음.
스텁 서버는 픽스처가 끝내면 닫는다.
"""

from __future__ import annotations

import json
import threading
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from studio_ingest.llm import LlmClient, health_check


# ── 스텁 서버 ────────────────────────────────────────────────────────────────


class _StubHandler(BaseHTTPRequestHandler):
    """요청을 기록하고 정해진 응답을 내는 스텁.

    동작은 클래스 속성으로 정한다 (서버마다 별개 클래스를 만들어 공유 상태).
    - respond_json: (status, dict) — 정답 응답
    - redirect_to: 302Location
    - requests: 받은 요청 기록 (메서드·경로·본문·헤더)
    """

    respond_json: tuple[int, dict] | None = None
    redirect_to: str | None = None
    requests: list[dict[str, Any]] = []

    def do_GET(self) -> None:  # noqa: N802
        self._record("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._record("POST")

    def _record(self, method: str) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8") if length else ""
        type(self).requests.append(
            {
                "method": method,
                "path": self.path,
                "body": body,
                "headers": dict(self.headers),
            }
        )
        if type(self).redirect_to is not None:
            self.send_response(302)
            self.send_header("Location", type(self).redirect_to)
            self.end_headers()
            return
        status, payload = type(self).respond_json or (200, {})
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args: Any) -> None:  # 조용히
        pass


@pytest.fixture()
def stub_server():
    """임의 포트의 스텁 서버를 띄우고 (서버, 베이스URL, 핸들러클래스)를 준다."""

    class Handler(_StubHandler):
        respond_json = (200, {})
        redirect_to = None
        requests = []

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    yield server, f"http://{host}:{port}", Handler
    server.shutdown()
    server.server_close()
    thread.join(timeout=5)


# ── 할 일 2 → 6 전환: 고치기 전 기록은 repro-116.txt에 있고, 아래는 기대값 ──


def test_beforefix_file_scheme_now_blocked() -> None:
    """(c) 기대값: file 스킴은 호출 없이 'LLM 주소 형식 오류' (지시 116 6번).

    고치기 전에는 스킴 검사가 없어 예외 문구에 파일 경로가 실렸다.
    오류 문구에 주소(파일 경로)가 없음을 함께 단언한다.
    """
    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "secret.txt"
        target.write_text("무해한 글자", encoding="utf-8")

        client = LlmClient(provider="ollama", endpoint=f"file://{target}", model="m")
        result = client.extract("텍스트", "s.md")
        assert result.error == "LLM 주소 형식 오류"
        assert result.nodes == []
        # 오류 문구에 파일 경로(주소)가 없다.
        assert str(target) not in (result.error or "")
        assert "file:" not in (result.error or "")


def test_beforefix_redirect_now_blocked(stub_server: Any) -> None:
    """(b) 기대값: 두 번째 스텁이 요청을 한 건도 받지 않는다 (지시 116 6번).

    고치기 전에는 302를 따라가 두 번째 스텁이 요청 본문('비밀 본문')을 받았다.
    오류 문구와 기록에 스텁 주소가 없음을 함께 단언한다.
    """
    first, base1, handler1 = stub_server
    second_server, handler2 = _make_stub_server((200, {"ok": True}), None)
    try:
        host, port = second_server.server_address[:2]
        second_url = f"http://{host}:{port}/second"
        handler1.redirect_to = second_url
        client = LlmClient(provider="ollama", endpoint=base1, model="m")
        result = client.extract("비밀 본문", "s.md")
        # 두 번째 스텁은 요청을 한 건도 받지 않는다.
        assert handler2.requests == [], "리다이렉트를 따라가면 안 된다"
        # 고정 사유 + 첫 번째·두 번째 스텁 주소가 문구에 없다.
        assert result.error == "LLM 리다이렉트 거부"
        assert second_url not in (result.error or "")
        assert base1 not in (result.error or "")
    finally:
        second_server.shutdown()
        second_server.server_close()


def _make_stub_server(payload: tuple[int, dict], redirect_to: str | None):
    """별도 스텁 서버 (두 번째 스텁용) — 닫는 책임은 호출자."""
    status, body = payload
    target = redirect_to

    class Handler(_StubHandler):
        respond_json = (status, body)
        redirect_to = target
        requests = []

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, Handler


# ── 할 일 4: 공통 방어 (검사 함수 + 리다이렉트 미추종 + 고정 사유) ──────────


def test_endpoint_validation_rejects_file_scheme() -> None:
    """file 스킴은 호출 없이 거부 — '주소 형식 오류' 고정 사유."""
    from studio_ingest.llm import validate_llm_endpoint

    assert validate_llm_endpoint("file:///etc/passwd") is False


def test_endpoint_validation_rejects_non_http() -> None:
    """http·https 외 스킴 거부."""
    from studio_ingest.llm import validate_llm_endpoint

    for bad in ("ftp://x", "gopher://x", "httpx://x", "", "not a url"):
        assert validate_llm_endpoint(bad) is False, bad


def test_endpoint_validation_accepts_http() -> None:
    """http·https + 호스트 있음 + 사용자정보 없음은 통과 (서버 규칙과 같게)."""
    from studio_ingest.llm import validate_llm_endpoint

    assert validate_llm_endpoint("http://127.0.0.1:11434") is True
    assert validate_llm_endpoint("https://llm.example.com/v1") is True


def test_endpoint_validation_rejects_userinfo() -> None:
    """사용자정보(user:pass@) 거부 — 서버 validateEndpoint 와 같은 규칙."""
    from studio_ingest.llm import validate_llm_endpoint

    assert validate_llm_endpoint("http://user:pass@127.0.0.1:11434") is False


def test_no_authorization_header(stub_server: Any) -> None:
    """Authorization 헤더를 보내지 않는다 (지시 116 결정 2) — ollama 경로."""
    server, base, handler = stub_server
    handler.respond_json = (
        200,
        {"response": "[]"},
    )
    client = LlmClient(provider="ollama", endpoint=base, model="m")
    client.extract("텍스트", "s.md")
    assert len(handler.requests) == 1
    headers = {k.lower() for k in handler.requests[0]["headers"]}
    assert "authorization" not in headers


def test_no_authorization_header_openai_compatible(stub_server: Any) -> None:
    """Authorization 헤더를 보내지 않는다 (지시 116 결정 2) — openai-compatible 경로.

    키를 보낼 가능성이 있는 쪽은 이 경로다 (지시 117 보고에서 지시와 다름을
    받아 채운 것). 인증 헤더가 하나도 실리지 않음을 스텁이 받은 헤더로 확인한다.
    """
    server, base, handler = stub_server
    handler.respond_json = (200, {"choices": [{"message": {"content": "[]"}}]})
    client = LlmClient(
        provider="openai-compatible", endpoint=base, model="m"
    )
    client.extract("텍스트", "s.md")
    assert len(handler.requests) == 1
    headers = {k.lower() for k in handler.requests[0]["headers"]}
    assert "authorization" not in headers


def test_error_message_has_no_endpoint(stub_server: Any) -> None:
    """오류 문구에 엔드포인트 값이 없다 (결정 3 (c))."""
    # 닫힌 포트 — 연결 실패.
    client = LlmClient(provider="ollama", endpoint="http://127.0.0.1:1", model="m")
    result = client.extract("텍스트", "s.md")
    assert result.error is not None
    assert "127.0.0.1" not in result.error
    # 고정 사유 중 하나여야 한다.
    assert result.error in _FIXED_REASONS


_FIXED_REASONS = {
    "LLM 연결 실패",
    "LLM 시간 초과",
    "LLM 응답 형식 오류",
    "LLM 리다이렉트 거부",
    "LLM 주소 형식 오류",
}


def test_redirect_not_followed(stub_server: Any) -> None:
    """리다이렉트는 따라가지 않는다 — '리다이렉트 거부' 고정 사유 (할 일 6)."""
    first, base1, handler1 = stub_server
    second_server, handler2 = _make_stub_server((200, {"ok": True}), None)
    try:
        # 두 번째 스텁의 주소를 알아야 첫 번째가 Location으로 줄 수 있다.
        host, port = second_server.server_address[:2]
        handler1.redirect_to = f"http://{host}:{port}/second"
        client = LlmClient(provider="ollama", endpoint=base1, model="m")
        result = client.extract("비밀 본문", "s.md")
        # 두 번째 스텁은 요청을 한 건도 받지 않는다.
        assert handler2.requests == [], "리다이렉트를 따라가면 안 된다"
        # 고정 사유 + 스텁 주소가 문구에 없다.
        assert result.error == "LLM 리다이렉트 거부"
    finally:
        second_server.shutdown()
        second_server.server_close()


def test_health_check_rejects_file_scheme() -> None:
    """health_check 도 같은 방어 — file 스킴은 False (호출 없이)."""
    assert health_check("file:///etc/passwd") is False


# ── 할 일 4: openai-compatible 추출 ─────────────────────────────────────────


def test_openai_compatible_extracts_nodes(stub_server: Any) -> None:
    """정상 응답 → 노드 후보. 요청 경로는 /v1/chat/completions."""
    server, base, handler = stub_server
    handler.respond_json = (
        200,
        {
            "choices": [
                {
                    "message": {
                        "content": '[{"label": "스토어 분할", "type": "결정", "confidence": 0.9, "excerpt": "근거"}]'
                    }
                }
            ]
        },
    )
    client = LlmClient(
        provider="openai-compatible", endpoint=base, model="qwen3"
    )
    result = client.extract("텍스트", "s.md")
    assert result.error is None
    assert len(result.nodes) == 1
    assert result.nodes[0].label == "스토어 분할"
    assert result.nodes[0].confidence_tag == "EXTRACTED"
    assert len(handler.requests) == 1
    assert handler.requests[0]["path"] == "/v1/chat/completions"
    assert handler.requests[0]["method"] == "POST"


def test_openai_compatible_endpoint_without_v1_suffix(stub_server: Any) -> None:
    """endpoint 가 /v1 로 끝나면 /v1 을 덧붙이지 않는다 (서버 경로 규칙과 같게)."""
    server, base, handler = stub_server
    handler.respond_json = (200, {"choices": [{"message": {"content": "[]"}}]})
    client = LlmClient(
        provider="openai-compatible", endpoint=base + "/v1", model="m"
    )
    client.extract("텍스트", "s.md")
    assert handler.requests[0]["path"] == "/v1/chat/completions"


def test_openai_compatible_endpoint_with_v1_suffix(stub_server: Any) -> None:
    """endpoint 에 /v1 이 없으면 /v1 을 붙인다."""
    server, base, handler = stub_server
    handler.respond_json = (200, {"choices": [{"message": {"content": "[]"}}]})
    client = LlmClient(
        provider="openai-compatible", endpoint=base, model="m"
    )
    client.extract("텍스트", "s.md")
    assert handler.requests[0]["path"] == "/v1/chat/completions"


def test_openai_compatible_empty_model_no_call() -> None:
    """모델명이 비어 있으면 호출하지 않고 '모델명이 필요합니다' (결정 1)."""
    # 호출할 서버가 있으면 안 된다 — 엔드포인트를 닫힌 포트로 두고 확인.
    client = LlmClient(provider="openai-compatible", endpoint="http://127.0.0.1:1")
    result = client.extract("텍스트", "s.md")
    assert result.error == "모델명이 필요합니다"


def test_openai_compatible_request_body(stub_server: Any) -> None:
    """요청 본문의 model·messages 구조 단언 (결정 1)."""
    server, base, handler = stub_server
    handler.respond_json = (200, {"choices": [{"message": {"content": "[]"}}]})
    client = LlmClient(
        provider="openai-compatible", endpoint=base, model="qwen3"
    )
    client.extract("본문 텍스트", "s.md")
    body = json.loads(handler.requests[0]["body"])
    assert body["model"] == "qwen3"
    assert body["stream"] is False
    assert body["temperature"] == 0.1
    messages = body["messages"]
    assert isinstance(messages, list)
    assert len(messages) == 2
    assert messages[0]["role"] == "system"
    assert "지식 그래프 추출기" in messages[0]["content"]
    assert messages[1]["role"] == "user"
    assert "본문 텍스트" in messages[1]["content"]


def test_openai_compatible_user_content_truncated(stub_server: Any) -> None:
    """user 본문은 ollama 와 같은 길이 한도(12000)로 자른다."""
    server, base, handler = stub_server
    handler.respond_json = (200, {"choices": [{"message": {"content": "[]"}}]})
    client = LlmClient(
        provider="openai-compatible", endpoint=base, model="m"
    )
    client.extract("가" * 20000, "s.md")
    body = json.loads(handler.requests[0]["body"])
    assert len(body["messages"][1]["content"]) == 12000


def test_openai_compatible_no_choices_error() -> None:
    """임시 스텁 서버를 열고 (서버, URL, 핸들러) 를 돌려준다."""

    class Handler(_StubHandler):
        respond_json = (200, payload) if isinstance(payload, dict) else None
        redirect_to = None
        requests = []

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    return server, f"http://{host}:{port}", Handler, thread


def _stub_with_response(payload: dict):
    """임시 스텁 서버를 열고 (서버, URL, 핸들러, 스레드)를 돌려준다."""

    class Handler(_StubHandler):
        respond_json = (200, payload)
        redirect_to = None
        requests = []

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    return server, f"http://{host}:{port}", Handler, thread


def test_openai_compatible_no_choices_error() -> None:
    """choices 없음 → 'LLM 응답 형식 오류'."""
    server, base, handler, thread = _stub_with_response({"data": []})
    try:
        client = LlmClient(provider="openai-compatible", endpoint=base, model="m")
        result = client.extract("텍스트", "s.md")
        assert result.error == "LLM 응답 형식 오류"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_openai_compatible_content_not_json() -> None:
    """content 가 JSON 이 아니면 _parse_response 로 → skipped (기존 규칙)."""
    server, base, handler, thread = _stub_with_response(
        {"choices": [{"message": {"content": "여기는 JSON 아님"}}]}
    )
    try:
        client = LlmClient(provider="openai-compatible", endpoint=base, model="m")
        result = client.extract("텍스트", "s.md")
        # 파싱 실패는 skipped — error 아님 (기존 _parse_response 규칙 유지).
        assert result.error is None
        assert any("invalid-json" in s for s in result.skipped)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_openai_compatible_http_500() -> None:
    """HTTP 500 → 'LLM 응답 형식 오류' 고정 사유 (본문은 싣지 않음)."""

    class Handler(_StubHandler):
        respond_json = (500, {"error": "서버 내부"})
        redirect_to = None
        requests = []

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    try:
        client = LlmClient(
            provider="openai-compatible", endpoint=f"http://{host}:{port}", model="m"
        )
        result = client.extract("텍스트", "s.md")
        assert result.error == "LLM 응답 형식 오류"
        assert "서버 내부" not in (result.error or "")
        assert f"{host}:{port}" not in (result.error or "")
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_openai_compatible_timeout() -> None:
    """시간 초과 → 'LLM 시간 초과' 고정 사유."""
    import time

    class SlowHandler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            time.sleep(2)
            self.send_response(200)
            self.end_headers()

        def log_message(self, *args: Any) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), SlowHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    try:
        client = LlmClient(
            provider="openai-compatible",
            endpoint=f"http://{host}:{port}",
            model="m",
            timeout_seconds=0.2,
        )
        result = client.extract("텍스트", "s.md")
        assert result.error == "LLM 시간 초과"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
