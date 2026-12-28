// 태그 규칙 관리 엔드포인트 (지시 30 D-18 — API 명세 §4.9).
// 규격: GET/POST /tags/rules, PATCH/DELETE /tags/rules/{ruleId}.
// 생성·수정 시 표현식을 tagrule.Parse 로 검증한다 (D-12 문법).
// 성공하면 태그 재계산을 한 번 요청한다 (지시 28 D-15 트리거 재사용).

package taghandler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/tagrule"
)

// ruleResponse는 규칙 응답 본문이다.
type ruleResponse struct {
	ID                 string  `json:"id"`
	Name               string  `json:"name"`
	Expression         string  `json:"expression"`
	TagID              string  `json:"tagId"`
	Enabled            bool    `json:"enabled"`
	LastRecalculatedAt *string `json:"lastRecalculatedAt"`
}

// scanLastRecalc은 last_recalculated_at(timestamptz)을 ISO 문자열로 스캔한다.
// NULL이면 nil.
func scanLastRecalc(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := apitime.Format(*t)
	return &s
}

// ListRules는 태그 규칙 목록을 반환한다 (GET /tags/rules — 지시 30).
func (h *Handler) ListRules(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, name, expression, tag_id, enabled, last_recalculated_at
		 FROM tag_rule ORDER BY name`)
	if err != nil {
		h.log.Error("태그 규칙 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	rules := []ruleResponse{}
	for rows.Next() {
		var (
			rl ruleResponse
			ts *time.Time
		)
		if err := rows.Scan(&rl.ID, &rl.Name, &rl.Expression, &rl.TagID, &rl.Enabled, &ts); err != nil {
			h.log.Error("태그 규칙 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		rl.LastRecalculatedAt = scanLastRecalc(ts)
		rules = append(rules, rl)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("태그 규칙 행 순회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{"rules": rules})
}

type createRuleRequest struct {
	Name       string `json:"name"`
	Expression string `json:"expression"`
	TagID      string `json:"tagId"`
	Enabled    *bool  `json:"enabled"`
}

// CreateRule은 태그 규칙을 생성한다 (POST /tags/rules — 지시 30 D-18).
// 표현식 검증 실패 400, 없는 tagId 422, 이름 중복 409. 성공 시 재계산 요청.
func (h *Handler) CreateRule(w http.ResponseWriter, r *http.Request) {
	var req createRuleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.TagID) == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "name 과 tagId 는 필수입니다."
		problem.Write(w, p)
		return
	}

	// 표현식 검증 (D-12 문법) — 틀리면 detail 에 어느 부분인지 싣는다.
	if _, err := tagrule.Parse(req.Expression); err != nil {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "표현식이 문법에 맞지 않습니다: " + err.Error()
		problem.Write(w, p)
		return
	}

	// 태그 존재 확인 — 없으면 422 (참조 무효).
	var tagExists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM tag WHERE id = $1)", req.TagID).Scan(&tagExists); err != nil {
		h.log.Error("태그 존재 확인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if !tagExists {
		p := problem.New(problem.CodeValidationFailed, http.StatusUnprocessableEntity)
		p.Detail = "태그를 찾을 수 없습니다: " + req.TagID
		problem.Write(w, p)
		return
	}

	id, err := newRuleID()
	if err != nil {
		h.log.Error("규칙 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO tag_rule (id, name, expression, tag_id, enabled)
		 VALUES ($1, $2, $3, $4, $5)`,
		id, req.Name, req.Expression, req.TagID, enabled)
	if err != nil {
		if isUniqueViolation(err) {
			p := problem.New(problem.CodeValidationFailed, http.StatusConflict)
			p.Detail = "이미 같은 이름의 규칙이 있습니다: " + req.Name
			problem.Write(w, p)
			return
		}
		h.log.Error("태그 규칙 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 성공 뒤 재계산 요청 (지시 30 — D-15 트리거 재사용).
	h.requestRecalc()

	resp := ruleResponse{
		ID: id, Name: req.Name, Expression: req.Expression,
		TagID: req.TagID, Enabled: enabled,
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(resp)
}

type updateRuleRequest struct {
	Name       *string `json:"name"`
	Expression *string `json:"expression"`
	Enabled    *bool   `json:"enabled"`
}

// UpdateRule은 태그 규칙을 부분 수정한다 (PATCH /tags/rules/{ruleId} — 지시 30).
// 표현식을 바꾸면 문법 검증. 성공 시 재계산 요청.
func (h *Handler) UpdateRule(w http.ResponseWriter, r *http.Request) {
	ruleID := chi.URLParam(r, "ruleId")

	var req updateRuleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 현재 행을 먼저 읽어 없는 규칙이면 404, 수정 후 응답 조립에 사용.
	var (
		cur   ruleResponse
		curTS *time.Time
	)
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, name, expression, tag_id, enabled, last_recalculated_at
		 FROM tag_rule WHERE id = $1`, ruleID).
		Scan(&cur.ID, &cur.Name, &cur.Expression, &cur.TagID, &cur.Enabled, &curTS)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			p := problem.New(problem.CodeValidationFailed, http.StatusNotFound)
			p.Detail = "규칙을 찾을 수 없습니다: " + ruleID
			problem.Write(w, p)
			return
		}
		h.log.Error("태그 규칙 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 부분 수정 값 적용 — 표현식을 바꾸면 검증.
	name, expression, enabled := cur.Name, cur.Expression, cur.Enabled
	if req.Name != nil {
		if strings.TrimSpace(*req.Name) == "" {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "name 이 비어 있습니다."
			problem.Write(w, p)
			return
		}
		name = *req.Name
	}
	if req.Expression != nil {
		if _, perr := tagrule.Parse(*req.Expression); perr != nil {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "표현식이 문법에 맞지 않습니다: " + perr.Error()
			problem.Write(w, p)
			return
		}
		expression = *req.Expression
	}
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE tag_rule SET name = $1, expression = $2, enabled = $3, updated_at = now()
		 WHERE id = $4`,
		name, expression, enabled, ruleID)
	if err != nil {
		if isUniqueViolation(err) {
			p := problem.New(problem.CodeValidationFailed, http.StatusConflict)
			p.Detail = "이미 같은 이름의 규칙이 있습니다: " + name
			problem.Write(w, p)
			return
		}
		h.log.Error("태그 규칙 수정 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		p := problem.New(problem.CodeValidationFailed, http.StatusNotFound)
		p.Detail = "규칙을 찾을 수 없습니다: " + ruleID
		problem.Write(w, p)
		return
	}

	// 성공 뒤 재계산 요청.
	h.requestRecalc()

	resp := ruleResponse{
		ID: ruleID, Name: name, Expression: expression,
		TagID: cur.TagID, Enabled: enabled, LastRecalculatedAt: scanLastRecalc(curTS),
	}
	_ = json.NewEncoder(w).Encode(resp)
}

// DeleteRule은 태그 규칙을 삭제한다 (DELETE /tags/rules/{ruleId} — 지시 30).
// 그 규칙의 auto 부여는 FK CASCADE 로 사라진다 (스키마: rule_id REFERENCES tag_rule ON DELETE CASCADE).
// manual 부여는 불변. 성공 시 재계산 요청.
// 지시 90 D-76: 멱등 — 없는 규칙도 204를 낸다 (명세 §2.5).
func (h *Handler) DeleteRule(w http.ResponseWriter, r *http.Request) {
	ruleID := chi.URLParam(r, "ruleId")

	tag, err := h.pool.Exec(r.Context(), "DELETE FROM tag_rule WHERE id = $1", ruleID)
	if err != nil {
		h.log.Error("태그 규칙 삭제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	// 지시 90 D-76: RowsAffected가 0이어도(없거나 이미 삭제됨) 204를 낸다.
	// 재계산 요청은 실제 삭제였을 때만 의미 있으므로 건너뛴다.
	if tag.RowsAffected() > 0 {
		h.requestRecalc()
	}

	w.WriteHeader(http.StatusNoContent)
}

// requestRecalc는 태그 재계산을 요청한다 (지시 30 — 지시 28 D-15 트리거 재사용).
// 요청 실패는 본 작업의 실패를 만들지 않는다 (태그는 파생물).
func (h *Handler) requestRecalc() {
	if h.recalcReq != nil {
		h.recalcReq.Request()
	}
}

// isUniqueViolation은 PostgreSQL 고유 제약 위반인지 판정한다.
func isUniqueViolation(err error) bool {
	// 에러 문자열에 제약 이름이 담긴다 (tag_rule_name_unique).
	return strings.Contains(err.Error(), "tag_rule_name_unique") ||
		strings.Contains(err.Error(), "duplicate key")
}
