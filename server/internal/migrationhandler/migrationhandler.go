// Package migrationhandler는 통합 모드 마이그레이션 엔드포인트를 구현한다.
// 규격: API 명세 §4.7 — 논리→물리 병합, 스냅샷 복원, 진행 상태, 스냅샷 목록.
// R-MIG-1: gid 보존·관계 재바인딩은 스토어 연동 후속 — 여기서는 잡 기록과 스냅샷만.
// R-INT-3: 원본 스토어는 archived로 보존, 삭제하지 않는다.
package migrationhandler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 마이그레이션 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
	// backups는 스냅샷 백업 실행기 — 스토어 파일 실제 복사 (R-MIG-1).
	backups BackupExecutor
}

// BackupExecutor는 스냅샷 백업 실행 인터페이스다. 구현체: backupstore.Store.
// 지시 27: ExecuteScoped로 전환 — 기본 범위(스토어·노트·업로드)로 복사한다.
type BackupExecutor interface {
	ExecuteScoped(ctx context.Context, id string, includesGraph bool, scope backupstore.Scope) (int64, error)
}

// New는 마이그레이션 핸들러를 생성한다. backups는 선택 (nil이면 스냅샷 기록만).
func New(pool *pgxpool.Pool, log *logging.Logger, backups BackupExecutor) *Handler {
	return &Handler{pool: pool, log: log, backups: backups}
}

type physicalRequest struct {
	SourceBuckets []string `json:"sourceBuckets"`
	TargetBucket  string   `json:"targetBucket"`
	ConfirmToken  string   `json:"confirmToken"`
}

// Physical은 논리→물리 마이그레이션(버킷 병합)을 시작한다
// (POST /migration/physical — R-MIG-1).
// 병합 시점 스냅샷(pre_migration 백업)을 생성하고 202를 반환한다.
func (h *Handler) Physical(w http.ResponseWriter, r *http.Request) {
	var req physicalRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if len(req.SourceBuckets) < 2 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "병합에는 소스 버킷이 2개 이상 필요합니다."
		problem.Write(w, p)
		return
	}
	if req.TargetBucket == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "targetBucket이 필요합니다."
		problem.Write(w, p)
		return
	}
	// 물리적 전환은 확인 토큰 필수 (R-INT-2 — 워크스페이스와 동일 정책:
	// 토큰 발급 엔드포인트는 미정(§8 미결), 존재 여부만 검사)
	if req.ConfirmToken == "" {
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 통합은 확인 토큰이 필요합니다."
		problem.Write(w, p)
		return
	}

	// 소스·타겟 버킷 존재 확인 (active만)
	for _, bkt := range append(append([]string{}, req.SourceBuckets...), req.TargetBucket) {
		var exists bool
		if err := h.pool.QueryRow(r.Context(),
			"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bkt).
			Scan(&exists); err != nil {
			h.log.Error("버킷 확인 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if !exists {
			p := problem.New(problem.CodeBucketNotFound, http.StatusNotFound)
			p.Detail = "활성 버킷이 아닙니다: " + bkt
			problem.Write(w, p)
			return
		}
	}

	// 진행 중 마이그레이션 차단 — 같은 버킷이 걸린 잡이 있으면 409
	var busy bool
	_ = h.pool.QueryRow(r.Context(),
		`SELECT EXISTS(
			SELECT 1 FROM migration
			WHERE state IN ('pending','running')
			  AND (source_bucket_ids && $1 OR target_bucket_id = ANY($1)))`,
		append(req.SourceBuckets, req.TargetBucket)).Scan(&busy)
	if busy {
		p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
		p.Detail = "동일 버킷에 대한 마이그레이션이 이미 진행 중입니다."
		problem.Write(w, p)
		return
	}

	// 스냅샷 백업 기록 (R-MIG-1: 병합 시점 스냅샷)
	snapshotID, err := h.createSnapshot(r)
	if err != nil {
		h.log.Error("마이그레이션 스냅샷 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 마이그레이션 잡 생성
	migID, err := newMigrationID()
	if err != nil {
		h.log.Error("마이그레이션 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	steps := defaultSteps("logical_to_physical")
	stepsJSON, _ := json.Marshal(steps)

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at)
		 VALUES ($1, 'logical_to_physical'::migration_direction, 'pending', $2, $3, $4, $5, now())`,
		migID, req.SourceBuckets, req.TargetBucket, snapshotID, stepsJSON)
	if err != nil {
		h.log.Error("마이그레이션 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"migrationId":  migID,
		"status":       "pending",
		"snapshotId":   snapshotID,
		"sourceBucket": req.SourceBuckets,
		"targetBucket": req.TargetBucket,
		"steps":        steps,
	})
}

type restoreRequest struct {
	MigrationID  string `json:"migrationId"`
	ConfirmToken string `json:"confirmToken"`
}

// RestoreLogical은 물리→논리 복원(스냅샷 복원)을 시작한다
// (POST /migration/restore-logical — R-MIG-1, 스냅샷 복원).
// 복원 대상 마이그레이션의 스냅샷을 사용해 반대 방향 잡을 생성한다.
func (h *Handler) RestoreLogical(w http.ResponseWriter, r *http.Request) {
	var req restoreRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.MigrationID == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "migrationId가 필요합니다."
		problem.Write(w, p)
		return
	}
	if req.ConfirmToken == "" {
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 복원은 확인 토큰이 필요합니다."
		problem.Write(w, p)
		return
	}

	// 원본 마이그레이션 확인 — 논리→물리가 완료된 잡만 복원 가능
	var sourceBuckets []string
	var targetBucket string
	var snapshotID *string
	var state string
	err := h.pool.QueryRow(r.Context(),
		`SELECT source_bucket_ids, COALESCE(target_bucket_id,''), COALESCE(snapshot_backup_id,''), state::text
		 FROM migration WHERE id = $1`, req.MigrationID).
		Scan(&sourceBuckets, &targetBucket, &snapshotID, &state)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		h.log.Error("마이그레이션 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if state != "completed" {
		p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
		p.Detail = "완료된 물리 통합만 논리로 복원할 수 있습니다."
		problem.Write(w, p)
		return
	}

	// 스냅샷이 없으면 새로 생성
	if snapshotID == nil || *snapshotID == "" {
		id, err := h.createSnapshot(r)
		if err != nil {
			h.log.Error("복원 스냅샷 생성 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		snapshotID = &id
	}

	// 반대 방향 잡 생성
	migID, err := newMigrationID()
	if err != nil {
		h.log.Error("마이그레이션 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	steps := defaultSteps("physical_to_logical")
	stepsJSON, _ := json.Marshal(steps)

	targets := sourceBuckets
	if targetBucket != "" {
		targets = append(targets, targetBucket)
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at)
		 VALUES ($1, 'physical_to_logical'::migration_direction, 'pending', $2, NULL, $3, $4, now())`,
		migID, targets, *snapshotID, stepsJSON)
	if err != nil {
		h.log.Error("복원 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"migrationId": migID,
		"status":      "pending",
		"restores":    req.MigrationID,
		"snapshotId":  *snapshotID,
	})
}

// Get은 마이그레이션 진행 상태를 반환한다 (GET /migration/{migrationId} — R-INT-4).
// 진행 중이면 검색이 transitioning으로 표시되는 규칙의 기준 데이터다.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	migID := chi.URLParam(r, "migrationId")

	var direction, state string
	var sourceBuckets []string
	var targetBucket, errorDetail *string
	var snapshotID *string
	var steps []byte
	var requestedAt, finishedAt *time.Time
	err := h.pool.QueryRow(r.Context(),
		`SELECT direction::text, state::text, source_bucket_ids, target_bucket_id,
		        snapshot_backup_id, steps, error_detail, requested_at, finished_at
		 FROM migration WHERE id = $1`, migID).
		Scan(&direction, &state, &sourceBuckets, &targetBucket,
			&snapshotID, &steps, &errorDetail, &requestedAt, &finishedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		h.log.Error("마이그레이션 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	var parsedSteps []map[string]any
	if len(steps) > 0 {
		_ = json.Unmarshal(steps, &parsedSteps)
	}

	resp := map[string]any{
		"migrationId":   migID,
		"direction":     direction,
		"status":        state,
		"sourceBuckets": sourceBuckets,
		"steps":         parsedSteps,
		"requestedAt":   requestedAt,
	}
	if targetBucket != nil && *targetBucket != "" {
		resp["targetBucket"] = *targetBucket
	}
	if snapshotID != nil && *snapshotID != "" {
		resp["snapshotId"] = *snapshotID
	}
	if errorDetail != nil {
		resp["errorDetail"] = *errorDetail
	}
	if finishedAt != nil {
		resp["finishedAt"] = finishedAt
	}

	_ = json.NewEncoder(w).Encode(resp)
}

// Snapshots는 스냅샷(복원 원본) 목록을 반환한다 (GET /migration/snapshots — R-INT-3).
// 스냅샷은 pre_migration 백업이다 — 삭제하지 않고 보존한다.
func (h *Handler) Snapshots(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, state::text, COALESCE(byte_size, 0), created_at
		 FROM backup WHERE kind = 'pre_migration'
		 ORDER BY created_at DESC LIMIT 100`)
	if err != nil {
		h.log.Error("스냅샷 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	type snapshotInfo struct {
		ID        string `json:"id"`
		State     string `json:"state"`
		ByteSize  int64  `json:"byteSize"`
		CreatedAt string `json:"createdAt"`
	}
	items := []snapshotInfo{}
	for rows.Next() {
		var s snapshotInfo
		var createdAt time.Time
		if err := rows.Scan(&s.ID, &s.State, &s.ByteSize, &createdAt); err != nil {
			h.log.Error("스냅샷 스캔 실패", err)
			continue
		}
		s.CreatedAt = createdAt.UTC().Format(time.RFC3339)
		items = append(items, s)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

// createSnapshot은 병합 시점 스냅샷 백업 기록을 생성한다 (R-MIG-1).
// 경로·열거형은 backupstore.Create와 동일 규칙. 스냅샷 파일은 백업 실행기가 복사.
func (h *Handler) createSnapshot(r *http.Request) (string, error) {
	bkpID, err := newBackupID()
	if err != nil {
		return "", err
	}
	path := "backups/" + bkpID + "/"
	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO backup (id, kind, includes_graph, path, state, created_at)
		 VALUES ($1, 'pre_migration', true, $2, 'queued', now())`, bkpID, path)
	if err != nil {
		return "", err
	}

	// 스냅샷 파일 실제 복사 — 실패 시 마이그레이션 자체를 중단해야 하므로 오류 전파
	// 지시 27: ExecuteScoped로 전환 (기본 범위 — 스토어·노트·업로드).
	if h.backups != nil {
		if _, execErr := h.backups.ExecuteScoped(r.Context(), bkpID, true, backupstore.Scope{}); execErr != nil {
			return "", execErr
		}
	}
	return bkpID, nil
}

// defaultSteps는 방향별 기본 단계 목록이다 — 실행 파이프라인은 후속.
func defaultSteps(direction string) []map[string]any {
	var names []string
	if direction == "logical_to_physical" {
		names = []string{"snapshot", "merge-graph", "rebind-relations", "archive-source-stores"}
	} else {
		names = []string{"restore-snapshot", "split-stores", "rebind-relations", "verify-gids"}
	}
	steps := make([]map[string]any, 0, len(names))
	for _, name := range names {
		steps = append(steps, map[string]any{"name": name, "state": "pending"})
	}
	return steps
}

// newMigrationID는 마이그레이션 ID를 생성한다 — 스키마 제약: mig- + 크록포드 26자.
func newMigrationID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "mig-" + string(out), nil
}

// newBackupID는 백업 ID를 생성한다 — 스키마 제약: bkp- + 크록포드 26자.
func newBackupID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "bkp-" + string(out), nil
}
