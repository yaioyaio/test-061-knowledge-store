// 지시 117 D-103 결정 6 — 서버의 공급자·모델명 조합 검증.
//
// 화면만 막으면 API 직접 호출로 '항상 실패하는 설정'(openai-compatible + 빈
// 모델명)이 저장된다. 그래서 PUT 에서 같은 규칙을 검사한다: 이번 요청으로
// 바뀐 뒤의 값이 provider=openai-compatible 이고 model 이 빈 값이면
// 400 validation-failed 로 저장하지 않는다. 판정 기준은 '바뀐 뒤의 값'이다 —
// 요청에 provider 만 있고 저장된 model 이 비어 있어도 400.
//
// 고치기 전에는 이 조합이 200 이었다 (2번 기록 (b)).

package main

import (
	"context"
	"net/http"
	"testing"
)

// TestE2EFlowLLMProviderModelCombos는 공급자·모델명 조합 6가지를 확인한다.
//
// 조합 (저장값 → 요청 → 기대):
//  1. none+"" → {provider:openai-compatible} → 400 (요청에 provider 만, 저장된 model 이 빔)
//  2. none+"" → {model:"m"} → 200 (provider 는 아직 none — 모델만 바뀌어도 문제 없음)
//  3. none+"" → {provider:openai-compatible, model:"m"} → 200 (둘 다 있으면 그 둘로 판정)
//  4. openai-compatible+"" → 저장돼 있어도 → 요청 없으면 GET 은 그대로 (아래 별도)
//  5. ollama+"" → {provider:openai-compatible} → 400 ( ollama 에서 바꾸며 모델 없이)
//  6. openai-compatible+"m" → {model:""} → 400 (켜진 공급자의 모델을 지우지 못함)
func TestE2EFlowLLMProviderModelCombos(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "공급자 조합")

	put := func(body string) e2eResp {
		return env.client.postBody(http.MethodPut, "/api/v1/settings/", body)
	}

	// 저장된 조합을 직접 바꾸는 도우미 — 시작 상태를 만들기 위해 쓴다.
	setStored := func(provider, model string) {
		t.Helper()
		res := put(`{"llmBackend":{"provider":"` + provider + `","endpoint":"http://127.0.0.1:9","model":"` + model + `"}}`)
		if provider == "openai-compatible" && model == "" {
			// 규칙 시행 전에는 200 이지만, 시행 후에는 이 조립 자체가 400이 된다.
			// 시작 상태는 ollama+빈 모델로 만들고 아래에서 direct SQL 로 바꾼다.
			t.Fatalf("시작 상태 설정 실패: %d", res.Status)
		}
		res.wantStatus(t, http.StatusOK, "시작 상태 저장")
	}
	setStoredRaw := func(provider, model string) {
		t.Helper()
		// 검증 규칙을 우회해 저장 조합을 만든다 (직접 SQL) — 시작 상태 전용.
		_, err := env.pool.Exec(context.Background(),
			`INSERT INTO setting (key, value) VALUES
			 ('llmBackendProvider', $1), ('llmBackendModel', $2)
			 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
			`"`+provider+`"`, `"`+model+`"`)
		if err != nil {
			t.Fatalf("시작 상태 직저장 실패: %v", err)
		}
	}

	t.Run("1 요청에 provider만·저장된 model 빔 → 400", func(t *testing.T) {
		setStored("none", "")
		res := put(`{"llmBackend":{"provider":"openai-compatible"}}`)
		res.wantStatus(t, http.StatusBadRequest, "provider 단독 전환")
	})

	t.Run("2 요청에 model만·provider는 none → 200", func(t *testing.T) {
		setStored("none", "")
		res := put(`{"llmBackend":{"model":"m"}}`)
		res.wantStatus(t, http.StatusOK, "모델 단독 저장")
	})

	t.Run("3 둘 다 있으면 그 둘로 판정 → 200", func(t *testing.T) {
		setStored("none", "")
		res := put(`{"llmBackend":{"provider":"openai-compatible","model":"m"}}`)
		res.wantStatus(t, http.StatusOK, "둘 다")
	})

	t.Run("4 이미 그런 조합이 저장돼 있어도 GET 은 그대로", func(t *testing.T) {
		setStoredRaw("openai-compatible", "")
		get := env.client.get("/api/v1/settings/")
		get.wantStatus(t, http.StatusOK, "GET")
		llm, ok := get.JSON(t)["llmBackend"].(map[string]any)
		if !ok {
			t.Fatalf("llmBackend 객체 없음")
		}
		if llm["provider"] != "openai-compatible" || llm["model"] != "" {
			t.Errorf("GET 결과 = %v/%v, 그대로해야 함 openai-compatible/빈 모델",
				llm["provider"], llm["model"])
		}
	})

	t.Run("5 ollama에서 모델 없이 전환 → 400", func(t *testing.T) {
		setStored("ollama", "")
		res := put(`{"llmBackend":{"provider":"openai-compatible"}}`)
		res.wantStatus(t, http.StatusBadRequest, "전환")
	})

	t.Run("6 켜진 공급자의 모델을 지우려 함 → 400", func(t *testing.T) {
		setStoredRaw("openai-compatible", "m")
		res := put(`{"llmBackend":{"model":""}}`)
		res.wantStatus(t, http.StatusBadRequest, "모델 제거")
	})
}

// TestE2EFlowLLMProviderModelRejectedThenGETUnchanged는 400 뒤 저장값이
// 안 바뀌는 것과 응답이 오픈API 스키마를 타는 것을 확인한다 (할 일 3).
func TestE2EFlowLLMProviderModelRejectedThenGETUnchanged(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "공급자 거절")

	// 시작: ollama + 모델 있음.
	res := env.client.postBody(http.MethodPut, "/api/v1/settings/",
		`{"llmBackend":{"provider":"ollama","endpoint":"http://127.0.0.1:9","model":"qwen3"}}`)
	res.wantStatus(t, http.StatusOK, "시작 저장")

	// 거절될 PUT — 400.
	bad := env.client.postBody(http.MethodPut, "/api/v1/settings/",
		`{"llmBackend":{"provider":"openai-compatible","model":""}}`)
	bad.wantStatus(t, http.StatusBadRequest, "거절")

	// 그 뒤 GET — 저장값이 바뀌지 않았다.
	get := env.client.get("/api/v1/settings/")
	get.wantStatus(t, http.StatusOK, "GET")
	llm, ok := get.JSON(t)["llmBackend"].(map[string]any)
	if !ok {
		t.Fatalf("llmBackend 객체 없음")
	}
	if llm["provider"] != "ollama" || llm["model"] != "qwen3" {
		t.Errorf("거절 뒤 저장값 = %v/%v, 그대로여야 함 ollama/qwen3",
			llm["provider"], llm["model"])
	}

	// 응답이 오픈API 스키마 검사를 지난다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}
