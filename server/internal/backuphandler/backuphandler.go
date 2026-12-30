// Package backuphandler는 백업 엔드포인트를 구현한다.
// 규격: API 명세 §4.10 (백업 5종)
package backuphandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/idempotency"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 백업 라우트를 처리한다.
type Handler struct {
	store     *backupstore.Store
	pool      *pgxpool.Pool
	log       *logging.Logger
	notifier  Notifier // 알림 발행 (지시 26 D-7 N3) — nil이면 발행 안 함
	retention int      // 알림 보관 기간 (일) — 설정에서 주입 (지시 26 D-9)

	// 지시 27: 백업·복원 범위 경로와 위키 트리거.
	scope backupstore.Scope
	wiki  WikiTrigger // 복원 뒤 위키 트리거 (지시 27 항목 5) — nil이면 요청 안 함
}

// Notifier는 알림 발행 인터페이스다 (지시 26 D-7 N3).
// 구현체: ntfstore.Store의 Publish.
type Notifier interface {
	Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error
}

// New는 백업 핸들러를 만든다.
func New(store *backupstore.Store, pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{store: store, pool: pool, log: log}
}

// SetNotifier는 알림 발행기를 주입한다 (지시 26 D-7 N3).
func (h *Handler) SetNotifier(n Notifier) {
	h.notifier = n
}

// SetRetentionDays는 알림 보관 기간을 주입한다 (지시 26 D-9).
func (h *Handler) SetRetentionDays(days int) {
	h.retention = days
}

// backupResponse는 백업 응답이다.
type backupResponse struct {
	ID            string `json:"id"`
	Kind          string `json:"kind"`
	IncludesGraph bool   `json:"includesGraph"`
	Path          string `json:"path"`
	State         string `json:"state"`
	CreatedAt     string `json:"createdAt"`
	// SizeBytes는 백업 폴더의 크기 (지시 213 — 화면 14 「크기」 열).
	// 잴 수 없으면 null — 요청은 실패시키지 않는다.
	SizeBytes *int64 `json:"sizeBytes"`
}

func toResponse(b *backupstore.Backup, sizeBytes *int64) backupResponse {
	return backupResponse{
		ID:            b.ID,
		Kind:          b.Kind,
		IncludesGraph: b.IncludesGraph,
		Path:          b.Path,
		State:         b.State,
		CreatedAt:     apitime.Format(b.CreatedAt),
		SizeBytes:     sizeBytes,
	}
}

// sizeOrNil은 백업 경로를 재어 포인터로 돌려준다 (지시 213).
// 잴 수 없으면 nil — 호출자는 null 로 싣고 요청은 실패시키지 않는다.
func (h *Handler) sizeOrNil(backupPath string) *int64 {
	if n, ok := h.store.PathSize(backupPath); ok {
		return &n
	}
	return nil
}

// List는 백업 목록을 반환한다 (GET /backups).
// List는 백업 목록을 반환한다 (GET /backups).
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82 (가)). 기존 키(items,
// count)는 그대로 두고 nextCursor·hasMore을 덧붙인다. count는 예전과 같게
// 이 쪽의 건수다. 예전에는 건수 제한이 없어 전부 가져왔다 — 이제 기본 50이고
// 최대 200이다.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	items, next, hasMore, err := h.store.ListPaged(r.Context(), limit, r.URL.Query().Get("cursor"))
	if err != nil {
		if errors.Is(err, pagination.ErrBadCursor) {
			h.writeBadRequest(w, r, err)
			return
		}
		h.log.Error("백업 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	resps := make([]backupResponse, 0, len(items))
	for i := range items {
		// 지시 213 — 이 쪽에 실린 항목만 재는다 (전체가 아니다). 잴 수 없으면
		// null 이고 요청은 실패시키지 않는다.
		resps = append(resps, toResponse(&items[i], h.sizeOrNil(items[i].Path)))
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      resps,
		"count":      len(resps),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	})
}

// writeBadRequest는 쪽 나누기 요청 오류를 400(problem)으로 보낸다.
func (h *Handler) writeBadRequest(w http.ResponseWriter, _ *http.Request, cause error) {
	p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
	switch {
	case errors.Is(cause, pagination.ErrBadLimit):
		p.Detail = "limit은 1 이상의 정수여야 합니다."
	case errors.Is(cause, pagination.ErrBadCursor):
		p.Detail = "cursor를 해석할 수 없습니다."
	default:
		p.Detail = "목록 요청을 해석할 수 없습니다."
	}
	problem.Write(w, p)
}

// CreateRequest는 백업 생성 요청 본문이다.
type CreateRequest struct {
	Kind          string `json:"kind"`          // "manual" | "scheduled"
	IncludesGraph bool   `json:"includesGraph"` // 기본 false — 그래프는 파생물
}

// Create는 백업을 생성한다 (POST /backups).
// 비동기 — 202 Accepted + 레코드 (진행은 폴링).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	// 지시 98 D-84: 멱등 키 (명세 2.5절). 헤더가 없으면 아래가 그대로 돈다.
	idemKey, ok := idempotency.FromRequest(r)
	if !ok {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "Idempotency-Key 형식이 잘못되었습니다 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)."
		problem.Write(w, p)
		return
	}

	var req CreateRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req) // 본문 없어도 수동 백업 가능
	}
	if req.Kind == "" {
		req.Kind = "manual"
	}

	backup, err := h.store.CreateWithKey(r.Context(), req.Kind, req.IncludesGraph, idemKey)
	if errors.Is(err, backupstore.ErrIdempotencyKeyTaken) {
		// 지시 98 D-84: 같은 키 재전송 — 새 백업을 만들지 않고 기존 것을 돌려준다.
		// 실행도 건너뛴다(두 번째 백업 파일이 남지 않는다). 대상은 종류다.
		existing, ferr := h.store.FindByKey(r.Context(), idemKey)
		if ferr != nil {
			h.log.Error("멱등 키 조회 실패", ferr)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if !idempotency.SameTarget([]string{existing.Kind}, []string{req.Kind}) {
			h.writeIdempotencyConflict(w)
			return
		}
		w.WriteHeader(http.StatusAccepted)
		_ = json.NewEncoder(w).Encode(toResponse(existing, h.sizeOrNil(existing.Path)))
		return
	}
	if err != nil {
		h.log.Error("백업 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 백업 실행 — 지시 27 D-10: 그래프 스토어 파일 + 원본 노트 + 업로드 폴더.
	// 실패 시에도 레코드는 유지 (상태는 failed)
	_, execErr := h.store.ExecuteScoped(r.Context(), backup.ID, req.IncludesGraph, h.scope)
	if execErr != nil {
		h.log.Error("백업 실행 실패", execErr)
		// 지시 26 D-7 N3: 백업 실패 알림 — 발행 실패는 본 작업을 실패시키지 않는다 (D-8)
		h.publishBackupNotification(r.Context(), backup.ID, false)
		// 지시 107 D-93: 명세 §4.10 — 백업은 비동기다. "202 Accepted + 백업 레코드,
		// 진행은 폴링"이고 "담을 것이 하나도 없으면 failed로 기록된다". 따라서 실패해도
		// 500을 내지 않고 202 + 레코드(상태는 ExecuteScoped가 failed로 기록)를
		// 돌려주고 클라이언트는 폴링으로 실패를 확인한다. 기존에는 여기서 500을
		// 내 명세와 어긋났다 (부정 입력 훑기가 빈 환경에서 500을 찾아 고침).
		updated, gerr := h.store.Get(r.Context(), backup.ID)
		if gerr != nil {
			updated = backup
		}
		w.WriteHeader(http.StatusAccepted)
		_ = json.NewEncoder(w).Encode(toResponse(updated, h.sizeOrNil(updated.Path)))
		return
	}

	// 지시 26 D-7 N3: 백업 성공 알림
	h.publishBackupNotification(r.Context(), backup.ID, true)

	// 갱신된 상태 재조회
	updated, err := h.store.Get(r.Context(), backup.ID)
	if err != nil {
		updated = backup
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(toResponse(updated, h.sizeOrNil(updated.Path)))
}

// writeIdempotencyConflict는 같은 키가 다른 대상을 가리킬 때의 응답이다 (명세 2.5절).
func (h *Handler) writeIdempotencyConflict(w http.ResponseWriter) {
	p := problem.New(problem.CodeIdempotencyKeyConflict, http.StatusConflict)
	p.Detail = "같은 멱등 키가 다른 대상에 이미 쓰였습니다."
	problem.Write(w, p)
}

// Delete는 백업을 삭제한다 (DELETE /backups/{backupId}).
// 지시 90 D-76: 멱등 — 없는 백업도 204를 낸다 (명세 §2.5). 진행 중 409는 유지.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "backupId")

	if err := h.store.Delete(r.Context(), id); err != nil {
		// 지시 90 D-76: ErrNotFound는 204로 (멱등 — 명세 §2.5).
		if err == backupstore.ErrNotFound {
			w.WriteHeader(http.StatusNoContent)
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

// Restore는 백업을 복원한다 (POST /backups/{backupId}/restore — 지시 27 D-11).
// 지시 24 B1의 501을 걷어내고 실제 복원을 수행한다.
// 순서: succeeded 확인 → 매니페스트 해시 검증 → 스토어 실행 중이면 409
// → 현재 파일을 pre-restore 폴더로 이동 → 백업본 복사 → 실패 시 되돌림.
// 복원 뒤 위키 트리거를 요청하고 알림 1건을 발행한다.
func (h *Handler) Restore(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "backupId")

	result, err := h.store.Restore(r.Context(), id, h.scope)
	if err != nil {
		switch {
		case errors.Is(err, backupstore.ErrNotFound):
			problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		case errors.Is(err, backupstore.ErrNotSucceeded), errors.Is(err, backupstore.ErrStoreRunning):
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			if errors.Is(err, backupstore.ErrStoreRunning) {
				p.Detail = "대상 스토어가 실행 중입니다. 먼저 중지한 뒤 복원하세요."
			} else {
				p.Detail = "완료된 백업만 복원할 수 있습니다."
			}
			problem.Write(w, p)
		case errors.Is(err, backupstore.ErrManifestMismatch), errors.Is(err, backupstore.ErrManifestMissing):
			p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
			p.Detail = "백업 매니페스트 검증에 실패했습니다. 백업 파일이 변조되었을 수 있습니다."
			problem.Write(w, p)
		default:
			h.log.Error("복원 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		}
		return
	}

	// 지시 27 항목 5: 복원 뒤 그래프가 바뀌었으므로 위키 트리거를 요청.
	if h.wiki != nil {
		for _, bkt := range h.restoredBuckets(result) {
			h.wiki.Request(bkt)
		}
	}

	// 지시 27 항목 5: 알림 1건 발행 (실패해도 복원은 성공 — D-8).
	h.publishRestoredNotification(r.Context(), id)

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":            id,
		"restoredFiles": result.RestoredFiles,
	})
}

// SetScope는 백업·복원 범위 경로를 주입한다 (지시 27).
func (h *Handler) SetScope(scope backupstore.Scope) {
	h.scope = scope
}

// SetWikiTrigger는 위키 트리거를 주입한다 (지시 27 항목 5).
func (h *Handler) SetWikiTrigger(t WikiTrigger) {
	h.wiki = t
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// restoredBuckets는 복원에 포함된 버킷 ID 목록을 반환한다 (위키 트리거용).
func (h *Handler) restoredBuckets(result *backupstore.RestoreResult) []string {
	seen := map[string]bool{}
	var out []string
	for _, rel := range result.RelPaths {
		parts := strings.SplitN(rel, string(filepath.Separator), 2)
		if len(parts) != 2 {
			continue
		}
		switch parts[0] {
		case "graph":
			bkt := strings.TrimSuffix(parts[1], ".rl")
			if !seen[bkt] {
				seen[bkt] = true
				out = append(out, bkt)
			}
		case "notes":
			bkt := parts[1]
			if idx := strings.Index(bkt, string(filepath.Separator)); idx > 0 {
				bkt = bkt[:idx]
			}
			if !seen[bkt] {
				seen[bkt] = true
				out = append(out, bkt)
			}
		}
	}
	return out
}

// publishRestoredNotification은 복원 완료 알림을 발행한다 (지시 27 항목 5).
// 발행 실패는 로그만 남기고 계속한다 (D-8).
func (h *Handler) publishRestoredNotification(ctx context.Context, backupID string) {
	if h.notifier == nil {
		return
	}
	level := "info"
	title := "복원 완료"
	eventKey := "backup.restored:" + backupID + ":" + time.Now().UTC().Format("20060102T150405Z")
	targetScreen := "/backups"

	if err := h.notifier.Publish(ctx, eventKey, level, title, nil, &targetScreen, nil, h.retention); err != nil {
		h.log.Error("알림 발행 실패 (복원)", err)
	}
}

// publishBackupNotification은 백업 성공/실패 알림을 발행한다 (지시 26 D-7 N3).
// 페이로드 생성은 ntfevent가 담당한다 (지시 31 D-20 — 재구축과 한 곳 공유).
// 발행 실패는 로그만 남기고 계속한다 (D-8 — 알림은 파생물).
func (h *Handler) publishBackupNotification(ctx context.Context, backupID string, success bool) {
	if h.notifier == nil {
		return
	}

	var p ntfevent.Payload
	if success {
		p = ntfevent.BackupSucceeded(backupID)
	} else {
		p = ntfevent.BackupFailed(backupID)
	}
	targetScreen := &p.TargetScreen

	if err := h.notifier.Publish(ctx, p.EventKey, p.Level, p.Title, p.Body, targetScreen, p.TargetParams, h.retention); err != nil {
		h.log.Error("알림 발행 실패 (백업)", err)
	}
}

// Archives는 아카이브 조회를 반환한다 (GET /backups/archives).
// R-BKT-4: 아카이브된 버킷 목록 (지시 18-4).
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 97 D-83 (가)). 예전에는 건수
// 제한이 없었고 이제 기본 50·최대 200이다.
func (h *Handler) Archives(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	// 정렬 열은 archived_at이고, 결정 키로 식별자를 덧붙인다.
	keys := []pagination.Key{
		{Column: "archived_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, keys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	where, whereArgs := page.Where()
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, name, archived_at FROM bucket WHERE state = 'archived'`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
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
	// 커서에 담을 마지막 행의 원본 시각을 함께 기억한다 — 응답은 초 단위
	// 모양이지만 커서는 초보다 정밀해야 한다.
	var lastArchivedAt time.Time
	for rows.Next() {
		var item archiveItem
		var archivedAt time.Time
		if err := rows.Scan(&item.BucketID, &item.Name, &archivedAt); err != nil {
			h.log.Error("아카이브 행 스캔 실패", err)
			continue
		}
		item.ArchivedAt = apitime.Format(archivedAt)
		items = append(items, item)
		lastArchivedAt = archivedAt
	}
	if err := rows.Err(); err != nil {
		h.log.Error("아카이브 행 반복 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	hasMore := page.HasMore(len(items))
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	next := ""
	if hasMore && len(items) > 0 {
		next = pagination.CursorOf(keys,
			[]string{lastArchivedAt.UTC().Format(time.RFC3339Nano), items[len(items)-1].BucketID},
			[]bool{false, false})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      items,
		"count":      len(items),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	})
}
