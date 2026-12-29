// Package settinghandler는 설정 엔드포인트를 구현한다.
// 규격: API 명세 §4.10 (설정 스키마).
// 스토어는 setting 테이블의 키-값 (jsonb) — 계층 구조는 여기서 조립한다.
package settinghandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"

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
	Onboarding      onboardingResp `json:"onboarding"`
	IngestExcluded  []string       `json:"ingest.excludedPatterns"`
}

type llmBackendResp struct {
	Provider string `json:"provider"`
	Endpoint string `json:"endpoint"`
	// 지시 38 D-31: 백엔드 모델명. 빈 값이면 워커가 기본 모델을 쓴다.
	Model string `json:"model"`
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

// onboardingResp는 온보딩 진행 상태다 (지시 50 D-39 — 한계 L9 해소).
// 설정 키-값 테이블에 행을 더하는 방식이라 DDL 변경이 없다.
type onboardingResp struct {
	Completed bool `json:"completed"`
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
			Model:    asString(values["llmBackendModel"], ""),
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
		// 지시 50 D-39: 온보딩 완료 값 — 행이 없으면 false (기본값).
		Onboarding: onboardingResp{
			Completed: asBool(values["onboardingCompleted"], false),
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
		"llmBackend.model":            "llmBackendModel",
		"notifications.retentionDays": "notificationsRetentionDays",
		"search.excludeAmbiguous":     "searchExcludeAmbiguous",
		"session.timeoutMinutes":      "sessionTimeoutMinutes",
		"ingest.excludedPatterns":     "ingestExcludedPatterns",
		// 지시 50 D-39: 온보딩 완료 — 다시 보기 위해 true→false 로 되돌리는 것도 허용한다.
		"onboarding.completed": "onboardingCompleted",
	}

	// 지시 117 D-103 결정 6: 공급자·모델명 조합 검사 — 쓰기 전에 본다.
	// 화면만 막으면 API 직접 호출로 '항상 실패하는 설정'(워커가 처리하지 못하는
	// 공급자 + 빈 모델명)이 저장된다. 판정 기준은 '이번 요청으로 바뀐 뒤의 값'이다:
	// 요청에 있는 키가 우선이고, 없는 키는 저장된 값으로 본다. 어기면 저장하지
	// 않고 400 validation-failed. 이미 그런 조합이 저장돼 있어도 GET 은 그대로다.
	//
	// 막는 조합: 바뀐 뒤 provider 가 openai-compatible 인데 model 이 빈 값.
	// ollama 나 none 은 빈 모델명을 허용한다(기본 모델 사용 — 지시 38 D-31).
	providerAfter, modelAfter, ok := h.effectiveLLMProviderModel(r, flattened)
	if ok && providerAfter == "openai-compatible" && modelAfter == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "이 공급자는 모델명이 필요합니다."
		problem.Write(w, p)
		return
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
			// 지시 50 D-39: 온보딩 완료는 불리언만 받는다 — 422로 구분해 알린다.
			status := http.StatusBadRequest
			if path == "onboarding.completed" {
				status = http.StatusUnprocessableEntity
			}
			p := problem.New(problem.CodeValidationFailed, status)
			p.Detail = "값의 타입·범위가 잘못됨: " + path
			problem.Write(w, p)
			return
		}
		// 지시 20-1: 엔드포인트 저장 시 스킴·호스트·사용자정보 검증 — 위반 400
		if path == "llmBackend.endpoint" {
			if s, ok := value.(string); ok && s != "" {
				if err := validateEndpoint(s); err != nil {
					p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
					p.Detail = "엔드포인트 규칙 위반: " + err.Error()
					problem.Write(w, p)
					return
				}
			}
		}
		valJSON, err := json.Marshal(value)
		if err != nil {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "값 변환 실패: " + path
			problem.Write(w, p)
			return
		}
		// 지시 50 D-39: 시드 행이 없는 오래된 DB에서도 저장되도록 UPSERT로 쓴다.
		// (기존 UPDATE는 행이 없으면 0행이라 저장이 조용히 유실됐다.)
		tag, err := h.pool.Exec(r.Context(),
			`INSERT INTO setting (key, value) VALUES ($1, $2)
			 ON CONFLICT (key) DO UPDATE SET value = $2`,
			key, valJSON)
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
		"SELECT key, value FROM setting WHERE key IN ('llmBackendProvider','llmBackendEndpoint','llmBackendModel')")
	if err != nil {
		h.log.Error("LLM 설정 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	provider, endpoint, model := "none", "", ""
	for rows.Next() {
		var key string
		var val any
		if err := rows.Scan(&key, &val); err != nil {
			continue
		}
		switch key {
		case "llmBackendProvider":
			provider = asString(val, "none")
		case "llmBackendEndpoint":
			endpoint = asString(val, "")
		case "llmBackendModel":
			model = asString(val, "") // 지시 38 D-31
		}
	}

	configured := provider != "none" && endpoint != ""
	reachable := false

	// 도달 확인 — probeLLMBackend 공용 (지시 20-2·3: 리다이렉트 미추종, provider별 경로)
	if configured {
		reachable = probeLLMBackend(r.Context(), provider, endpoint)
		// 엔드포인트 URL을 로그에 싣지 않음 (보안)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"provider":   provider,
		"endpoint":   endpoint,
		"model":      model, // 지시 38 D-31 — 빈 값이면 기본 모델
		"configured": configured,
		"reachable":  reachable,
	})
}

// LlmBackendTest는 LLM 백엔드 연결 테스트를 수행한다
// (POST /settings/llm-backend/test — R-ING-2).
// 상태 조회와 동일 규칙 (지시 20-3): ollama → /api/tags,
// openai-compatible → /v1/models (또는 /v1이면 /models). 리다이렉트 미추종.
func (h *Handler) LlmBackendTest(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT key, value FROM setting WHERE key IN ('llmBackendProvider','llmBackendEndpoint')")
	if err != nil {
		h.log.Error("LLM 설정 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	// 연결 시험은 도달성만 보므로 모델을 읽지 않는다 — 모델은 인제스트 추출에만 쓰인다
	// (지시 38 D-31). 상태 조회(LlmBackendStatus)는 모델을 함께 돌려준다.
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

	// 연결 시험도 같은 규칙 (지시 20-3: openai-compatible → /v1/models, 리다이렉트 미추종)
	if provider != "none" && endpoint != "" {
		result["reachable"] = probeLLMBackend(r.Context(), provider, endpoint)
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

// effectiveLLMProviderModel은 '이번 요청으로 바뀐 뒤의' 공급자·모델명을 돌려준다
// (지시 117 D-103 결정 6). 요청에 있는 키가 우선이고, 없는 키는 저장된 값이다.
// 마지막 반환값이 false 면 판정할 수 없다(요청에 둘 다 없거나 타입이 잘못됨) —
// 이 경우 조합 검사는 건너뛴다(변경할 공급자·모델 정보가 없다).
func (h *Handler) effectiveLLMProviderModel(
	r *http.Request,
	flattened map[string]any,
) (provider, model string, ok bool) {
	_, hasProvider := flattened["llmBackend.provider"]
	_, hasModel := flattened["llmBackend.model"]
	if !hasProvider && !hasModel {
		return "", "", false
	}

	// 저장된 값을 읽어온다 — 요청에 없는 쪽의 기준값이다.
	storedProvider := ""
	storedModel := ""
	var provJSON, modelJSON []byte
	_ = h.pool.QueryRow(r.Context(),
		`SELECT
		   (SELECT value FROM setting WHERE key = 'llmBackendProvider'),
		   (SELECT value FROM setting WHERE key = 'llmBackendModel')`).
		Scan(&provJSON, &modelJSON)
	if len(provJSON) > 0 {
		_ = json.Unmarshal(provJSON, &storedProvider)
	}
	if len(modelJSON) > 0 {
		_ = json.Unmarshal(modelJSON, &storedModel)
	}

	provider = storedProvider
	if hasProvider {
		if s, isStr := flattened["llmBackend.provider"].(string); isStr {
			provider = s
		} else {
			// 타입이 틀린 provider 는 아래 값 검증 루프가 400 으로 잡는다.
			return "", "", false
		}
	}
	model = storedModel
	if hasModel {
		if s, isStr := flattened["llmBackend.model"].(string); isStr {
			model = strings.TrimSpace(s)
		} else {
			return "", "", false
		}
	}
	return provider, model, true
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
	case "llmBackend.model":
		// 지시 38 D-31: 모델명 — 문자열 1~200자, 제어문자 거부, 빈 값은 허용(기본값 사용).
		s, ok := value.(string)
		if !ok {
			return false
		}
		return validModelSetting(s)
	case "session.timeoutMinutes":
		// 지시 112 D-98 1번: 미활동 한도는 1~1440 분 — 0 이면 세션이
		// 만들어지자마자 만료되어 잠기고, 1440 초과(절대 만료 24시간 초과)는
		// 의미가 없다. 범위 밖은 저장하지 않는다 (세션 검증은 저장된 이상값을
		// 30분으로 본다 — 이미 0 이 저장된 DB 에서도 잠기지 않는다).
		n, ok := numericValue(value)
		return ok && n >= 1 && n <= 1440
	case "notifications.retentionDays":
		n, ok := numericValue(value)
		return ok && n >= 0
	case "search.excludeAmbiguous":
		_, ok := value.(bool)
		return ok
	case "onboarding.completed":
		// 지시 50 D-39: 불리언만 받는다 ( true → false 되돌림도 허용 ).
		_, ok := value.(bool)
		return ok
	case "ingest.excludedPatterns":
		arr, ok := value.([]any)
		if !ok {
			return false
		}
		// 지시 113 D-99 5번: 항목 50개 이하, 각 항목은 앞뒤 공백을 뗀
		// 길이 1~200, 제어 문자 없음 — 어기면 400 validation-failed.
		if len(arr) > 50 {
			return false
		}
		for _, item := range arr {
			s, ok := item.(string)
			if !ok {
				return false
			}
			trimmed := strings.TrimSpace(s)
			if len(trimmed) < 1 || len(trimmed) > 200 {
				return false
			}
			for _, r := range trimmed {
				if unicode.IsControl(r) {
					return false
				}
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

// maxModelSettingLen은 모델명 최대 길이다 (지시 38 D-31 — 200자).
const maxModelSettingLen = 200

// validModelSetting은 llmBackend.model 값을 검증한다 (지시 38 D-31).
// 규칙: 빈 값 허용(빈 값이면 워커가 기본 모델 사용), 1~200자, 제어문자 거부.
func validModelSetting(s string) bool {
	if s == "" {
		return true // 빈 값 = 기본값 사용
	}
	if len([]rune(s)) > maxModelSettingLen {
		return false
	}
	for _, r := range s {
		// 제어문자(개행·탭 포함) 거부 — 설정 값으로 주입하지 않는다.
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// ── LLM 엔드포인트 안전화 (지시 20) ────────────────────────────────────────

// validateEndpoint는 저장·호출 양쪽에서 쓰는 엔드포인트 검증이다 (지시 20-1).
// 규칙: 스킴 http·https만, 호스트 비어 있으면 거부, 사용자정보(user:pass@) 거부.
// 로컬 LLM(Ollama)이 제품 전제라 루프백·사설 대역은 제한하지 않는다.
// 위반 시 오류 반환 — 오류 메시지에 URL 값을 싣지 않는다 (지시 20 금지).
func validateEndpoint(raw string) error {
	if raw == "" {
		return errors.New("endpoint: 빈 값")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return errors.New("endpoint: URL 파싱 실패")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("endpoint: 허용하지 않는 스킴 (http·https만)")
	}
	if u.Host == "" {
		return errors.New("endpoint: 호스트가 비어 있음")
	}
	if u.User != nil {
		return errors.New("endpoint: 사용자정보 허용 안 함")
	}
	return nil
}

// probeLLMBackend는 저장된 엔드포인트로 도달 확인 요청을 보낸다 (지시 20-2·3).
// 리다이렉트를 추종하지 않는다 (3xx는 reachable=false).
// provider별 확인 경로: ollama → /api/tags, openai-compatible → /v1/models.
// 오류·위반 시 (false, nil)을 반환하고 URL을 로그에 싣지 않는다.
func probeLLMBackend(ctx context.Context, provider, endpoint string) bool {
	if err := validateEndpoint(endpoint); err != nil {
		return false // 저장 시점에는 Update가 400, 호출 시점에는 unreachable
	}

	var probePath string
	switch provider {
	case "ollama":
		probePath = "/api/tags"
	case "openai-compatible":
		probePath = "/v1/models"
		if strings.HasSuffix(endpoint, "/v1") {
			probePath = "/models"
		}
	default:
		return false
	}

	reqCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet,
		strings.TrimRight(endpoint, "/")+probePath, nil)
	if err != nil {
		return false
	}

	client := &http.Client{
		// 지시 20-2: 리다이렉트 미추종 — CheckRedirect에서 마지막 응답을 그대로 반환
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == http.StatusOK
}
