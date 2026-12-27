// Package wikihandler는 위키 엔드포인트를 구현한다.
// 규격: API 명세 §4.4 — 페이지 목록, 본문 조회.
// 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3) — 생성 파이프라인은 후속.
// 본문 한도 1MiB (D6).
package wikihandler

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

const maxBodyBytes = 1024 * 1024 // 1MiB (D6)

// Handler는 위키 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
}

// New는 위키 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

type pageListItem struct {
	ID        string  `json:"id"`
	Slug      string  `json:"slug"`
	Title     string  `json:"title"`
	BucketID  *string `json:"bucketId,omitempty"`
	UpdatedAt string  `json:"updatedAt"`
}

// ListPages는 위키 페이지 목록을 반환한다 (GET /wiki/pages — R-VIS-3).
func (h *Handler) ListPages(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, slug, title, bucket_id, generated_at::text
		 FROM wiki_page ORDER BY title ASC LIMIT 200`)
	if err != nil {
		h.log.Error("위키 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []pageListItem{}
	for rows.Next() {
		var p pageListItem
		if err := rows.Scan(&p.ID, &p.Slug, &p.Title, &p.BucketID, &p.UpdatedAt); err != nil {
			h.log.Error("위키 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, p)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

type pageDetail struct {
	ID        string  `json:"id"`
	Slug      string  `json:"slug"`
	Title     string  `json:"title"`
	BucketID  *string `json:"bucketId,omitempty"`
	Body      string  `json:"bodyMarkdown"`
	UpdatedAt string  `json:"updatedAt"`
}

// GetPage는 위키 페이지 본문을 반환한다 (GET /wiki/pages/{slug}).
func (h *Handler) GetPage(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")

	var p pageDetail
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, slug, title, bucket_id, body_markdown, generated_at::text
		 FROM wiki_page WHERE slug = $1`, slug).
		Scan(&p.ID, &p.Slug, &p.Title, &p.BucketID, &p.Body, &p.UpdatedAt)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	// 본문 한도 방어 (D6) — 초과분은 자르지 않고 경고만
	if len(p.Body) > maxBodyBytes {
		h.log.Error("위키 본문 한도 초과", nil)
	}

	_ = json.NewEncoder(w).Encode(p)
}