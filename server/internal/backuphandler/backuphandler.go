// Package backuphandler는 백업 엔드포인트를 구현한다.
// 규격: API 명세 §4.10 (백업 5종)
package backuphandler

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 백업 라우트를 처리한다.
type Handler struct {
	store *backupstore.Store
	pool  *pgxpool.Pool
	log   *logging.Logger
}

// New는 백업 핸들러를 만든다.
func New(store *backupstore.Store, pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{store: store, pool: pool, log: log}
}

// backupResponse는 백업 응답이다.
type backupResponse struct {
	ID            string `json:"id"`
	Kind          string `json:"kind"`
	IncludesGraph bool   `json:"includesGraph"`
	Path          string `json:"path"`
	State         string `json:"state"`
	CreatedAt     string `json:"createdAt"`
}

func toResponse(b *backupstore.Backup) backupResponse {
	return backupResponse{
		ID:            b.ID,
		Kind:          b.Kind,
		IncludesGraph: b.IncludesGraph,
		Path:          b.Path,
		State:         b.State,
		CreatedAt:     b.CreatedAt.Format("2006-01-02T15:04:05Z07:00"),
	}
}

// List는 백업 목록을 반환한다 (GET /backups).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.List(r.Context())
	if err != nil {
		h.log.Error("백업 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	resps := make([]backupResponse, 0, len(items))
	for i := range items {
		resps = append(resps, toResponse(&items[i]))
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": resps,
		"count": len(resps),
	})
}

// CreateRequest는 백업 생성 요청 본문이다.
type CreateRequest struct {
	Kind          string `json:"kind"`          // "manual" | "scheduled"
	IncludesGraph bool   `json:"includesGraph"` // 기본 false — 그래프는 파생물
}

// Create는 백업을 생성한다 (POST /backups).
// 비동기 — 202 Accepted + 레코드 (진행은 폴링).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req) // 본문 없어도 수동 백업 가능
	}
	if req.Kind == "" {
		req.Kind = "manual"
	}

	backup, err := h.store.Create(r.Context(), req.Kind, req.IncludesGraph)
	if err != nil {
		h.log.Error("백업 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 백업 실행 — 스토어 파일 복사 (그래프 포함 시). 실패 시에도 레코드는 유지 (상태는 failed)
	_, execErr := h.store.Execute(r.Context(), backup.ID, req.IncludesGraph, "stores")
	if execErr != nil {
		h.log.Error("백업 실행 실패", execErr)
		// 실패 응답 — 레코드는 생성 유지 (상태는 failed로 기록됨)
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "백업 파일 생성에 실패했습니다."
		problem.Write(w, p)
		return
	}

	// 갱신된 상태 재조회
	updated, err := h.store.Get(r.Context(), backup.ID)
	if err != nil {
		updated = backup
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(toResponse(updated))
}

// Delete는 백업을 삭제한다 (DELETE /backups/{backupId}).
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "backupId")

	if err := h.store.Delete(r.Context(), id); err != nil {
		if err == backupstore.ErrNotFound {
			problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
			return
		}
		if err == backupstore.ErrStillRunning {
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "실행 중이거나 대기 중인 백업은 삭제할 수 없습니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("백업 삭제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Restore는 백업을 복원한다 (POST /backups/{backupId}/restore).
// 지시 24 B1·D-6: 실제 복원 동작이 없으므로 검증(404·409) 뒤 501을 반환한다.
// 복원 구현은 후속 — 엔드포인트는 보존(명세 83 유지).
func (h *Handler) Restore(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "backupId")

	backup, err := h.store.Get(r.Context(), id)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}
	if backup.State != "succeeded" {
		p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
		p.Detail = "완료된 백업만 복원할 수 있습니다."
		problem.Write(w, p)
		return
	}

	// 지시 24 D-6: 복원 동작 없음 — 거짓 성공(202) 대신 501
	p := problem.New(problem.CodeNotImplemented, http.StatusNotImplemented)
	p.Detail = "아직 구현되지 않은 기능입니다."
	problem.Write(w, p)
}

// Archives는 아카이브 조회를 반환한다 (GET /backups/archives).
// R-BKT-4: 아카이브된 버킷 목록 (지시 18-4).
func (h *Handler) Archives(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, name, archived_at FROM bucket WHERE state = 'archived' ORDER BY archived_at DESC`)
	if err != nil {
		h.log.Error("아카이브 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	type archiveItem struct {
		BucketID   string `json:"bucketId"`
		Name       string `json:"name"`
		ArchivedAt string `json:"archivedAt"`
	}
	items := []archiveItem{}
	for rows.Next() {
		var item archiveItem
		var archivedAt time.Time
		if err := rows.Scan(&item.BucketID, &item.Name, &archivedAt); err != nil {
			h.log.Error("아카이브 행 스캔 실패", err)
			continue
		}
		item.ArchivedAt = archivedAt.Format(time.RFC3339)
		items = append(items, item)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}
