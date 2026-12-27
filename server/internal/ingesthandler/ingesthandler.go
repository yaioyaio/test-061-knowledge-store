// Package ingesthandler는 인제스트 엔드포인트를 구현한다.
// 규격: API 명세 §4.5 — 버킷별 잡 상태 목록, 잡 조회, 잡 취소.
// 잡 실행은 Python 워커가 담당 (확정 T-6) — 여기서는 상태 조회/취소만.
package ingesthandler

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 인제스트 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
}

// New는 인제스트 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

type jobResponse struct {
	ID         string  `json:"id"`
	BucketID   string  `json:"bucketId"`
	Kind       string  `json:"kind"`
	State      string  `json:"state"`
	SourceRef   string  `json:"sourceRef,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
	CreatedAt  string  `json:"createdAt"`
	StartedAt  *string `json:"startedAt,omitempty"`
	FinishedAt *string `json:"finishedAt,omitempty"`
}

// BucketStatus는 버킷별 인제스트 상태 목록을 반환한다
// (GET /buckets/{bucketId}/ingest/status — 화면 05).
func (h *Handler) BucketStatus(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	limit := 50
	if l := r.URL.Query().Get("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	rows, err := h.pool.Query(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at::text, started_at::text, finished_at::text
		 FROM ingest_job WHERE bucket_id = $1
		 ORDER BY queued_at DESC LIMIT $2`, bucketID, limit)
	if err != nil {
		h.log.Error("인제스트 상태 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []jobResponse{}
	for rows.Next() {
		var j jobResponse
		if err := rows.Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &j.CreatedAt, &j.StartedAt, &j.FinishedAt); err != nil {
			h.log.Error("인제스트 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, j)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

// GetJob은 잡 상태를 반환한다 (GET /ingest/jobs/{jobId}).
func (h *Handler) GetJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var j jobResponse
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at::text, started_at::text, finished_at::text
		 FROM ingest_job WHERE id = $1`, jobID).
		Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &j.CreatedAt, &j.StartedAt, &j.FinishedAt)
	if err != nil {
		// 스펙 §2.4: 잡 없음은 404 — node-not-found 대신 bucket 컨텍스트의 표준 코드 재사용 금지.
		// 새 코드 추가는 API 명세 개정 필요 — 여기서는 기존 코드 중 가장 가까운 것으로 처리하고
		// 명세 §2.4에 job-not-found를 추가한다 (별도 커밋).
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	_ = json.NewEncoder(w).Encode(j)
}

// CancelJob은 잡을 취소한다 (DELETE /ingest/jobs/{jobId}).
// 취소 가능한 상태: queued만 (실행 중 잡은 워커가 중단 지점까지 마친 후 취소됨 —
// 현재 워커는 잡 단위 실행이므로 queued만 허용).
func (h *Handler) CancelJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE id = $1 AND state = 'queued'`, jobID)
	if err != nil {
		h.log.Error("잡 취소 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 잡 없음 또는 취소 불가 상태
		var state string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
		if err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusConflict))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}