// Package settinghandler는 설정 엔드포인트를 구현한다.
// 규격: API 명세 §4.10 (설정 스키마).
// 스토어는 setting 테이블의 키-값 (jsonb) — 계층 구조는 여기서 조립한다.
package settinghandler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 설정 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
}

// New는 설정 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

// 설정 응답의 계층 구조 (API 명세 §4.10 설정 스키마).
type settingsResponse struct {
	IntegrationMode string         `json:"integrationMode"`
	LlmBackend      llmBackendResp `json:"llmBackend"`
	Notifications   notifResp      `json:"notifications"`
	Search          searchResp     `json:"search"`
	Session         sessionResp    `json:"session"`
	IngestExcluded  []string       `json:"ingest.excludedPatterns"`
}

type llmBackendResp struct {
	Provider string `json:"provider"`
	Endpoint string `json:"endpoint"`
}

type notifResp struct {
	RetentionDays int `json:"retentionDays"`
}

type searchResp struct {
	ExcludeAmbiguous bool `json:"excludeAmbiguous"`
}

type sessionResp struct {
	TimeoutMinutes int `json:"timeoutMinutes"`
}

// Get은 전체 설정을 반환한다 (GET /settings).
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT key, value FROM setting ORDER BY key")
	if err != nil {
		h.log.Error("설정 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	values := map[string]any{}
	for rows.Next() {
		var key string
		var val any
		if err := rows.Scan(&key, &val); err != nil {
			h.log.Error("설정 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		values[key] = val
	}

	resp := settingsResponse{
		IntegrationMode: asString(values["integrationMode"], "logical"),
		LlmBackend: llmBackendResp{
			Provider: asString(values["llmBackendProvider"], "none"),
			Endpoint: asString(values["llmBackendEndpoint"], ""),
		},
		Notifications: notifResp{
			RetentionDays: asInt(values["notificationsRetentionDays"], 30),
		},
		Search: searchResp{
			ExcludeAmbiguous: asBool(values["searchExcludeAmbiguous"], true),
		},
		Session: sessionResp{
			TimeoutMinutes: asInt(values["sessionTimeoutMinutes"], 30),
		},
		IngestExcluded: asStrings(values["ingestExcludedPatterns"], []string{}),
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

// Update는 설정을 변경한다 (PUT /settings).
// 중첩 객체와 점 표기 평탄 키 모두 받는다 (지시 18-3).
// 알 수 없는 키나 타입·범위 오류는 400 validation-failed.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 중첩 객체를 평탄 키로 변환 (지시 18-3)
	flattened := make(map[string]any)
	flattenSettings(body, "", flattened)

	// 허용 키 매핑 (요청 경로 → 설정 테이블 키)
	allowed := map[string]string{
		"integrationMode":             "integrationMode",
		"llmBackend.provider":         "llmBackendProvider",
		"llmBackend.endpoint":         "llmBackendEndpoint",
		"notifications.retentionDays": "notificationsRetentionDays",
		"search.excludeAmbiguous":     "searchExcludeAmbiguous",
		"session.timeoutMinutes":      "sessionTimeoutMinutes",
		"ingest.excludedPatterns":     "ingestExcludedPatterns",
	}

	updated := 0
	for path, value := range flattened {
		key, ok := allowed[path]
		if !ok {
			// 지시 18-3: 알 수 없는 키는 400
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "알 수 없는 설정 키: " + path
			problem.Write(w, p)
			return
		}
		// 지시 18-3: 타입·범위 검증 — 틀린 값은 무시하지 않고 400
		if !validateSettingValue(path, value) {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "값의 타입·범위가 잘못됨: " + path
			problem.Write(w, p)
			return
		}
		valJSON, err := json.Marshal(value)
		if err != nil {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "값 변환 실패: " + path
			problem.Write(w, p)
			return
		}
		tag, err := h.pool.Exec(r.Context(),
			"UPDATE setting SET value = $1 WHERE key = $2",
			valJSON, key)
		if err != nil {
			h.log.Error("설정 변경 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if tag.RowsAffected() > 0 {
			updated++
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"updated": updated})
}

// LlmBackendStatus는 LLM 백엔드 상태를 반환한다 (GET /settings/llm-backend).
// 설정 여부와 도달 가능성을 구분해 반환 (지시 17-B).
func (h *Handler) LlmBackendStatus(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT key, value FROM setting WHERE key IN ('llmBackendProvider','llmBackendEndpoint')")
	if err != nil {
		h.log.Error("LLM 설정 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	provider, endpoint := "none", ""
	for rows.Next() {
		var key string
		var val any
		if err := rows.Scan(&key, &val); err != nil {
			continue
		}
		if key == "llmBackendProvider" {
			provider = asString(val, "none")
		} else {
			endpoint = asString(val, "")
		}
	}

	configured := provider != "none" && endpoint != ""
	reachable := false

	// 도달 확인 — 2초 타임아웃 (지시 17-B)
	if configured {
		reqCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()

		req, err := http.NewRequestWithContext(
			reqCtx, http.MethodGet,
			strings.TrimRight(endpoint, "/")+"/api/tags", nil)
		if err == nil {
			client := &http.Client{}
			if res, err := client.Do(req); err == nil {
				_ = res.Body.Close()
				reachable = res.StatusCode == http.StatusOK
			}
		}
		// 엔드포인트 URL을 로그에 싣지 않음 (보안)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"provider":   provider,
		"endpoint":   endpoint,
		"configured": configured,
		"reachable":  reachable,
	})
}

// LlmBackendTest는 LLM 백엔드 연결 테스트를 수행한다
// (POST /settings/llm-backend/test — R-ING-2).
// Ollama 관례: GET {endpoint}/api/tags 로 라이브 확인.
func (h *Handler) LlmBackendTest(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT key, value FROM setting WHERE key IN ('llmBackendProvider','llmBackendEndpoint')")
	if err != nil {
		h.log.Error("LLM 설정 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	provider, endpoint := "none", ""
	for rows.Next() {
		var key string
		var val any
		if err := rows.Scan(&key, &val); err != nil {
			continue
		}
		if key == "llmBackendProvider" {
			provider = asString(val, "none")
		} else {
			endpoint = asString(val, "")
		}
	}

	result := map[string]any{
		"provider":  provider,
		"endpoint":  endpoint,
		"reachable": false,
	}

	if provider == "ollama" && endpoint != "" {
		reqCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()

		req, err := http.NewRequestWithContext(
			reqCtx, http.MethodGet,
			strings.TrimRight(endpoint, "/")+"/api/tags", nil)
		if err == nil {
			client := &http.Client{}
			if res, err := client.Do(req); err == nil {
				_ = res.Body.Close()
				result["reachable"] = res.StatusCode == http.StatusOK
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

// jsonb 값 → Go 타입 변환 헬퍼 (pgx는 값 타입을 그대로 반환).
func asString(v any, fallback string) string {
	if s, ok := v.(string); ok {
		return s
	}
	return fallback
}

func asInt(v any, fallback int) int {
	switch n := v.(type) {
	case int64:
		return int(n)
	case int:
		return n
	case float64:
		return int(n)
	}
	return fallback
}

func asBool(v any, fallback bool) bool {
	if b, ok := v.(bool); ok {
		return b
	}
	return fallback
}

func asStrings(v any, fallback []string) []string {
	if arr, ok := v.([]any); ok {
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return fallback
}

// flattenSettings는 중첩 객체를 점 표기 평탄 키로 변환한다 (지시 18-3).
// 예: {"llmBackend": {"provider": "ollama"}} → {"llmBackend.provider": "ollama"}
func flattenSettings(m map[string]any, prefix string, out map[string]any) {
	for k, v := range m {
		path := k
		if prefix != "" {
			path = prefix + "." + k
		}
		if nested, ok := v.(map[string]any); ok {
			flattenSettings(nested, path, out)
		} else {
			out[path] = v
		}
	}
}

// validateSettingValue는 설정 키별 타입·범위를 검증한다 (지시 18-3).
// 타입이 틀린 값은 저장하지 않고 400을 돌려주게 한다.
func validateSettingValue(path string, value any) bool {
	switch path {
	case "integrationMode":
		s, ok := value.(string)
		return ok && (s == "logical" || s == "physical")
	case "llmBackend.provider":
		s, ok := value.(string)
		return ok && (s == "none" || s == "ollama" || s == "openai-compatible")
	case "llmBackend.endpoint":
		_, ok := value.(string)
		return ok
	case "notifications.retentionDays", "session.timeoutMinutes":
		n, ok := numericValue(value)
		return ok && n >= 0
	case "search.excludeAmbiguous":
		_, ok := value.(bool)
		return ok
	case "ingest.excludedPatterns":
		arr, ok := value.([]any)
		if !ok {
			return false
		}
		for _, item := range arr {
			if _, ok := item.(string); !ok {
				return false
			}
		}
		return true
	}
	return false
}

// numericValue는 JSON 숫자를 float64로 반환한다.
func numericValue(v any) (float64, bool) {
	n, ok := v.(float64)
	return n, ok
}
