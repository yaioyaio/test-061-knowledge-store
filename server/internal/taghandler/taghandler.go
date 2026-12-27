// Package taghandler는 태그 엔드포인트를 구현한다.
// 규격: API 명세 §4.9 — 태그 정의 CRUD + 일괄 부여/해제 + 재계산.
// 태그 정의는 버킷 아카이브와 무관하게 보존된다 (R-TAG-3).
package taghandler

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 태그 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
}

// New는 태그 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

type tagResponse struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Color       *string `json:"color,omitempty"`
	Description *string `json:"description,omitempty"`
	UsageCount  int     `json:"usageCount"`
}

var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// List는 태그 목록을 반환한다 (GET /tags — 사용 수 포함, R-TAG-1).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT t.id, t.name, t.color, t.description,
		        (SELECT count(*) FROM tag_assignment a WHERE a.tag_id = t.id)::int
		 FROM tag t ORDER BY t.name ASC`)
	if err != nil {
		h.log.Error("태그 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []tagResponse{}
	for rows.Next() {
		var t tagResponse
		if err := rows.Scan(&t.ID, &t.Name, &t.Color, &t.Description, &t.UsageCount); err != nil {
			h.log.Error("태그 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, t)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

type createRequest struct {
	Name        string  `json:"name"`
	Color       *string `json:"color"`
	Description *string `json:"description"`
}

// Create는 태그를 정의한다 (POST /tags — R-TAG-1).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if req.Name == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Color != nil && !colorPattern.MatchString(*req.Color) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	id, err := newTagID()
	if err != nil {
		h.log.Error("태그 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO tag (id, name, color, description) VALUES ($1, $2, $3, $4)`,
		id, req.Name, req.Color, req.Description)
	if err != nil {
		h.log.Error("태그 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(tagResponse{
		ID:         id,
		Name:       req.Name,
		Color:      req.Color,
		Description: req.Description,
	})
}

// Update는 태그의 이름·색을 변경한다 (PATCH /tags/{tagId}).
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	tagID := chi.URLParam(r, "tagId")

	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Color != nil && !colorPattern.MatchString(*req.Color) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE tag SET name = COALESCE(NULLIF($1, ''), name),
		        color = COALESCE($2, color),
		        description = COALESCE($3, description),
		        updated_at = now()
		 WHERE id = $4`,
		req.Name, req.Color, req.Description, tagID)
	if err != nil {
		h.log.Error("태그 수정 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// Delete는 태그를 삭제한다 (DELETE /tags/{tagId}) — 노드 부여는 CASCADE로 해제 (R-TAG-3).
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	tagID := chi.URLParam(r, "tagId")

	tag, err := h.pool.Exec(r.Context(),
		"DELETE FROM tag WHERE id = $1", tagID)
	if err != nil {
		h.log.Error("태그 삭제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// newTagID는 태그 ID를 생성한다 — 스키마 제약: tag- + 크록포드 26자.
func newTagID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "tag-" + string(out), nil
}