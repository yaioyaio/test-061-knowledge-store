// Package ingesthandler는 인제스트 엔드포인트를 구현한다.
// 규격: API 명세 §4.5 — 버킷별 잡 상태 목록, 잡 조회, 잡 취소.
// 잡 실행은 Python 워커가 담당 (확정 T-6) — 여기서는 상태 조회/취소만.
package ingesthandler

import (
	"crypto/rand"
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
	ID          string  `json:"id"`
	BucketID    string  `json:"bucketId"`
	Kind        string  `json:"kind"`
	State       string  `json:"state"`
	SourceRef   string  `json:"sourceRef,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
	CreatedAt   string  `json:"createdAt"`
	StartedAt   *string `json:"startedAt,omitempty"`
	FinishedAt  *string `json:"finishedAt,omitempty"`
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

// ── 저장소 연결 · 문서 업로드 · 미리보기/커밋 (스펙 §4.5) ────────────────

type repoRequest struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

// ConnectRepo는 저장소 연결 + 자동 인제스트 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/repos — §5.3).
// 잡 실행은 Python 워커가 담당 (T-6) — 여기서는 잡 적재만.
func (h *Handler) ConnectRepo(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var req repoRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Path == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "저장소 경로(path)가 필요합니다."
		problem.Write(w, p)
		return
	}

	// 버킷 존재 확인
	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	jobID, err := newJobID()
	if err != nil {
		h.log.Error("잡 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
		 VALUES ($1, $2, 'repository', 'queued', $3, now())`,
		jobID, bucketID, req.Path)
	if err != nil {
		h.log.Error("저장소 연결 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  jobID,
		"status": "queued",
		"kind":   "repository",
		"path":   req.Path,
	})
}

type documentRequest struct {
	// 멀티파트 파일 업로드는 후속 — 현재는 JSON 경로 등록만 지원
	Path string `json:"path"`
	Name string `json:"name"`
}

// UploadDocument는 문서 업로드 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/documents — 화면 21, R-ING-1).
// 멀티파트는 후속 — 현재는 서버 내 경로 등록. 시맨틱 추출은 LLM 백엔드 필요.
func (h *Handler) UploadDocument(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var req documentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Path == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "문서 경로(path)가 필요합니다."
		problem.Write(w, p)
		return
	}

	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	jobID, err := newJobID()
	if err != nil {
		h.log.Error("잡 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
		 VALUES ($1, $2, 'document', 'queued', $3, now())`,
		jobID, bucketID, req.Path)
	if err != nil {
		h.log.Error("문서 업로드 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  jobID,
		"status": "queued",
		"kind":   "document",
		"path":   req.Path,
	})
}

// PreviewJob은 시맨틱 추출 결과 미리보기를 반환한다
// (POST /ingest/jobs/{jobId}/preview — 화면 21).
// 추출 파이프라인은 워커 소관 — 현재는 잡 상태와 미리보기 데이터 반환.
func (h *Handler) PreviewJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var state string
	var preview []byte
	err := h.pool.QueryRow(r.Context(),
		"SELECT state::text, preview FROM ingest_job WHERE id = $1", jobID).
		Scan(&state, &preview)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	var parsed []map[string]any
	if len(preview) > 0 {
		_ = json.Unmarshal(preview, &parsed)
	}
	if parsed == nil {
		parsed = []map[string]any{}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":   jobID,
		"state":   state,
		"preview": parsed,
		"meta": map[string]any{
			"note": "추출 결과는 워커가 생성 — 미리보기 검수 후 commit으로 적재 (R-ING-1)",
		},
	})
}

// CommitJob은 미리보기를 확정해 적재한다 (POST /ingest/jobs/{jobId}/commit — R-ING-1).
// preview_ready 상태에서만 커밋 가능.
func (h *Handler) CommitJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'committed', finished_at = now()
		 WHERE id = $1 AND state = 'preview_ready'`, jobID)
	if err != nil {
		h.log.Error("잡 커밋 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 잡 없음 또는 미리보기 미준비 상태
		var state string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
		if err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		p := problem.New(problem.CodeValidationFailed, http.StatusConflict)
		p.Detail = "미리보기 준비(preview_ready) 상태에서만 커밋할 수 있습니다."
		problem.Write(w, p)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// DisconnectRepo는 저장소 연결을 해제한다 (POST /ingest/repositories).
// 연결 해제는 잡 이력을 보존하고 후속 연결만 중단 — 원본 보존 원칙.
func (h *Handler) DisconnectRepo(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BucketID string `json:"bucketId"`
		Path     string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.BucketID == "" || req.Path == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 해당 버킷+경로의 실행 중/대기 잡만 취소 — 이력 보존
	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE bucket_id = $1 AND kind = 'repository' AND source_ref = $2
		   AND state IN ('queued','running')`,
		req.BucketID, req.Path)
	if err != nil {
		h.log.Error("저장소 연결 해제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"disconnected":  true,
		"cancelledJobs": tag.RowsAffected(),
	})
}

// newJobID는 인제스트 잡 ID를 생성한다 — 스키마 제약: job- + 크록포드 26자.
func newJobID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "job-" + string(out), nil
}
