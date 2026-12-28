// 통합 모드 마이그레이션 실행기 (지시 32 D-23·D-24·D-25).
// 규격: 요구사항 R-MIG-1(논리→물리 복사·물리→논리 복원), R-INT-3(아카이브 보존),
// API 명세 §4.7. 이 파일은 실행 파이프라인 자체다 — 핸들러는 잡을 만들고
// 이 실행기를 백그라운드로 돌린다 (서버 수명 컨텍스트, 동시 1건, ingestrunner와 같은 방식).
//
// 단계 (각 단계가 끝날 때마다 migration.steps와 state를 DB에 기록):
//
//	① 검증  ② 스냅샷  ③ 대상 스토어 준비  ④ 복사  ⑤ 무결성 검증  ⑥ 확정
//
// 실패 원칙: 단계 ⑥ 전에는 원본이 그대로다. 복사 도중 실패하면 원본은 active·파일 불변,
// 무결성 검증 실패면 대상 스토어를 '.failed-{시각}'으로 보관(삭제 금지), 원본은 그대로.

package migrationhandler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 실패 사유 — 검증 단계에서 핸들러가 HTTP 코드로 변환할 때 쓴다.
var (
	// ErrTooFewSources는 원본 버킷이 2개 미만일 때 (지시 32 D-23 ①).
	ErrTooFewSources = errors.New("마이그레이션: 원본 버킷은 2개 이상이어야 합니다")
	// ErrSourceNotFound는 원본 버킷이 존재하지 않거나 활성이 아닐 때.
	ErrSourceNotFound = errors.New("마이그레이션: 원본 버킷이 활성 상태가 아닙니다")
	// ErrExceptionBucket은 통합 예외 버킷(integration_exception=true)이 섞일 때 (R-INT-1, 422).
	ErrExceptionBucket = errors.New("마이그레이션: 통합 예외 버킷은 병합할 수 없습니다")
	// ErrSourceStoreBusy는 원본 스토어가 실행 중일 때 (409).
	ErrSourceStoreBusy = errors.New("마이그레이션: 원본 스토어가 실행 중입니다")
	// ErrMigrationInProgress는 진행 중인 다른 마이그레이션이 있을 때 (409).
	ErrMigrationInProgress = errors.New("마이그레이션: 진행 중인 마이그레이션이 있습니다")
	// ErrTargetNotEmpty는 대상 버킷에 노드가 있을 때 (422).
	ErrTargetNotEmpty = errors.New("마이그레이션: 대상 버킷이 비어 있지 않습니다")
	// ErrIntegrity는 복사 후 무결성 검증(F4)이 어긋날 때.
	ErrIntegrity = errors.New("마이그레이션: gid 무결성 검증 실패")
	// ErrRestoreNoSnapshot은 복원할 스냅샷이 없을 때.
	ErrRestoreNoSnapshot = errors.New("마이그레이션: 복원할 스냅샷이 없습니다")
)

// Notifier는 알림 발행 인터페이스다 — ntfstore.Store.Publish와 시그니처가 같다.
// 지시 32 D-23 ⑥: 성공 '물리적 통합 완료', 실패 시 'action-required' 알림.
type Notifier interface {
	Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error
}

// GraphWorker는 복사·복원에 필요한 그래프 작업 인터페이스다.
// 구현체: cmd/studio의 어댑터 → graphstore.StoreManager. 테스트는 인메모리 스텁.
type GraphWorker interface {
	// UpsertNodes는 노드를 대상 스토어에 적재한다 (gid 그대로 — R-ID-1).
	UpsertNodes(ctx context.Context, bucketID string, nodes []GraphNodeInput) error
	// UpsertEdges는 간선을 양 끝 gid로 대상 스토어에 잇는다 (관계 재바인딩).
	UpsertEdges(ctx context.Context, bucketID string, edges []GraphEdgeInput) error
	// ListNodes는 스토어의 전체 노드를 읽는다 (복사원 수집·무결성 검증).
	ListNodes(ctx context.Context, bucketID string) ([]GraphNodeInput, error)
	// ListEdges는 스토어의 전체 간선을 읽는다.
	ListEdges(ctx context.Context, bucketID string) ([]GraphEdgeInput, error)
	// CountNodes는 스토어의 노드 수를 반환한다 (미리보기·무결성 검증).
	CountNodes(ctx context.Context, bucketID string) (int64, error)
	// CountEdges는 스토어의 간선 수를 반환한다 (무결성 검증).
	CountEdges(ctx context.Context, bucketID string) (int64, error)
	// EnsureExternalRef는 대상 스토어에 외부 참조 노드(srcGID→dstGID)를 만든다
	// (지시 38 F1 — 단일 버킷 병합 시 크로스 버킷 간선 보존. 멱등).
	EnsureExternalRef(ctx context.Context, bucketID, srcGID, dstGID string) error
}

// GraphNodeInput은 복사할 노드 한 건이다.
// 지시 45 D-38: 발췌(Excerpt) 추가 — 물리 병합 시 따라간다.
type GraphNodeInput struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Kind          string  `json:"kind"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	CreatedAt     string  `json:"createdAt"`
	Excerpt       string  `json:"excerpt"`
}

// GraphEdgeInput은 복사할 간선 한 건이다 — 양 끝은 gid.
type GraphEdgeInput struct {
	SrcGID   string `json:"srcGid"`
	DstGID   string `json:"dstGid"`
	EdgeType string `json:"edgeType"`
}

// BucketCreator는 대상 버킷이 없을 때 새 버킷(+스토어)을 만든다.
// 구현체: cmd/studio의 어댑터 → bucketstore/storesvc. 테스트는 인메모리 스텁.
type BucketCreator interface {
	// CreateMergedBucket은 대상 버킷과 그 스토어 행을 만든다. 반환은 버킷 ID.
	CreateMergedBucket(ctx context.Context, name string) (string, error)
}

// Restorer는 스냅샷 복원 인터페이스다 — 구현체: backupstore.Store.Restore.
type Restorer interface {
	Restore(ctx context.Context, id string, scope backupstore.Scope) (*backupstore.RestoreResult, error)
}

// Executor는 마이그레이션 실행기다 (지시 32 D-25 — 백그라운드, 동시 1건).
type Executor struct {
	pool      *pgxpool.Pool
	log       *logging.Logger
	graph     GraphWorker
	backups   BackupExecutor
	restorer  Restorer
	creator   BucketCreator
	notifier  Notifier
	retention int
	storeDir  string
	scope     backupstore.Scope

	sem     chan struct{} // 동시 1건 세마포어
	wg      sync.WaitGroup
	baseCtx context.Context
}

// ExecutorConfig는 실행기 설정이다.
type ExecutorConfig struct {
	Pool      *pgxpool.Pool
	Log       *logging.Logger
	Graph     GraphWorker
	Backups   BackupExecutor
	Restorer  Restorer
	Creator   BucketCreator
	Notifier  Notifier
	Retention int // 알림 보관 기간 (일)
	StoreDir  string
	Scope     backupstore.Scope
	BaseCtx   context.Context // 서버 수명 컨텍스트 — nil이면 Background
}

// NewExecutor는 마이그레이션 실행기를 만든다.
func NewExecutor(cfg ExecutorConfig) *Executor {
	baseCtx := cfg.BaseCtx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	storeDir := cfg.StoreDir
	if storeDir == "" {
		storeDir = "stores"
	}
	return &Executor{
		pool:      cfg.Pool,
		log:       cfg.Log,
		graph:     cfg.Graph,
		backups:   cfg.Backups,
		restorer:  cfg.Restorer,
		creator:   cfg.Creator,
		notifier:  cfg.Notifier,
		retention: cfg.Retention,
		storeDir:  storeDir,
		scope:     cfg.Scope,
		sem:       make(chan struct{}, 1),
		baseCtx:   baseCtx,
	}
}

// ── 단계 이름 (지시 32 D-23 — steps에 기록) ────────────────────────────────

const (
	stepValidate   = "validate"
	stepSnapshot   = "snapshot"
	stepPrepareTgt = "prepare-target"
	stepCopy       = "copy-graph"
	stepIntegrity  = "verify-integrity"
	stepFinalize   = "finalize"
)

// 물리 방향 기본 단계 목록 (지시 32 D-23 — 6단계).
func physicalStepNames() []string {
	return []string{stepValidate, stepSnapshot, stepPrepareTgt, stepCopy, stepIntegrity, stepFinalize}
}

// 복원 방향 기본 단계 목록 (지시 32 D-24).
func restoreStepNames() []string {
	return []string{stepValidate, stepSnapshot, stepCopy, stepFinalize}
}

// physicalSteps는 물리 방향 기본 단계 행렬이다.
func physicalSteps() []map[string]any {
	names := physicalStepNames()
	steps := make([]map[string]any, 0, len(names))
	for _, name := range names {
		steps = append(steps, map[string]any{"name": name, "state": "pending"})
	}
	return steps
}

// restoreSteps는 복원 방향 기본 단계 행렬이다.
func restoreSteps() []map[string]any {
	names := restoreStepNames()
	steps := make([]map[string]any, 0, len(names))
	for _, name := range names {
		steps = append(steps, map[string]any{"name": name, "state": "pending"})
	}
	return steps
}

// ── 시작·정리 (지시 32 D-25) ───────────────────────────────────────────────

// Start는 마이그레이션을 백그라운드로 시작한다. 즉시 반환한다 (동시 1건).
func (e *Executor) Start(migID string) {
	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		select {
		case e.sem <- struct{}{}:
			defer func() { <-e.sem }()
		case <-e.baseCtx.Done():
			return
		}
		e.run(migID)
	}()
}

// Shutdown은 실행 중이던 마이그레이션의 대기를 기다낸다 (우아한 종료).
func (e *Executor) Shutdown() {
	e.wg.Wait()
}

// CleanupInterrupted는 서버 시작 시 running으로 남은 마이그레이션을
// failed('서버 재시작으로 중단')로 바꾼다 (지시 32 D-25).
// 단계 ⑥ 전에는 원본이 그대로이므로 안전하다.
func (e *Executor) CleanupInterrupted(ctx context.Context) error {
	_, err := e.pool.Exec(ctx,
		`UPDATE migration SET state = 'failed', error_detail = '서버 재시작으로 중단', finished_at = now()
		 WHERE state = 'running'`)
	if err != nil {
		return fmt.Errorf("마이그레이션: 재시작 정리 실패: %w", err)
	}
	return nil
}

// ── 실행 본체 ─────────────────────────────────────────────────────────────

// run은 마이그레이션 한 건을 끝까지 실행한다. 각 단계 끝에 steps·state를 DB에 기록한다.
func (e *Executor) run(migID string) {
	ctx := e.baseCtx

	// 잡 행 조회.
	var direction, state string
	var sourceBuckets []string
	var targetBucket *string
	var snapshotID *string
	var stepsRaw []byte
	err := e.pool.QueryRow(ctx,
		`SELECT direction::text, state::text, source_bucket_ids, target_bucket_id,
		        snapshot_backup_id, steps
		 FROM migration WHERE id = $1`, migID).
		Scan(&direction, &state, &sourceBuckets, &targetBucket, &snapshotID, &stepsRaw)
	if err != nil {
		e.log.Error("마이그레이션 실행: 잡 조회 실패", fmt.Errorf("%s: %w", migID, err))
		return
	}
	if state != "pending" {
		return // 이미 시작됐거나 끝난 잡
	}

	var steps []map[string]any
	if len(stepsRaw) > 0 {
		_ = json.Unmarshal(stepsRaw, &steps)
	}
	if len(steps) == 0 {
		steps = physicalSteps()
	}

	markStep := func(name, st string) {
		for i := range steps {
			if steps[i]["name"] == name {
				steps[i]["state"] = st
			}
		}
		stepsJSON, _ := json.Marshal(steps)
		stateCol := "running"
		_, _ = e.pool.Exec(ctx,
			`UPDATE migration SET state = $2::migration_state, steps = $3::jsonb WHERE id = $1`,
			migID, stateCol, stepsJSON)
	}
	failJob := func(detail string) {
		stepsJSON, _ := json.Marshal(steps)
		_, _ = e.pool.Exec(ctx,
			`UPDATE migration SET state = 'failed', steps = $2::jsonb, error_detail = $3, finished_at = now()
			 WHERE id = $1`, migID, stepsJSON, detail)
		e.publishNotification(ctx, ntfevent.MigrationFailed(migID, detail))
		e.log.Error("마이그레이션 실패", fmt.Errorf("%s: %s", migID, detail))
	}

	if direction == "logical_to_physical" {
		e.runPhysical(ctx, migID, sourceBuckets, targetBucket, snapshotID, steps, markStep, failJob)
	} else {
		e.runRestore(ctx, migID, sourceBuckets, targetBucket, snapshotID, steps, markStep, failJob)
	}
}

// runPhysical은 논리→물리 파이프라인이다 (지시 32 D-23 — 단계 ①~⑥).
func (e *Executor) runPhysical(
	ctx context.Context,
	migID string,
	sourceBuckets []string,
	targetBucket *string,
	snapshotID *string,
	steps []map[string]any,
	markStep func(string, string),
	failJob func(string),
) {
	// ① 검증 — 실패하면 잡을 failed로 만들고 끝낸다 (아무것도 바꾸지 않음).
	if err := e.validate(ctx, sourceBuckets, targetBucket); err != nil {
		failJob(err.Error())
		return
	}
	markStep(stepValidate, "done")

	// ② 스냅샷 — 원본 버킷들의 백업을 만들고 succeeded를 확인한다.
	// 지시 27의 백업 실행기로 실행하고 snapshot_backup_id에 연결한다.
	// 핸들러가 이미 예약한 백업 ID가 있으면 그 백업을 실행하고,
	// 없으면 새 백업을 만들어 실행한다 (예약 실패 대비).
	bkpID := ""
	if snapshotID != nil && *snapshotID != "" {
		bkpID = *snapshotID
	} else {
		id, err := e.newBackupID()
		if err != nil {
			failJob("스냅샷 ID 생성 실패: " + err.Error())
			return
		}
		_, err = e.pool.Exec(ctx,
			`INSERT INTO backup (id, kind, includes_graph, path, state, created_at)
			 VALUES ($1, 'pre_migration', true, $2, 'queued', now())`,
			id, "backups/"+id+"/")
		if err != nil {
			failJob("스냅샷 레코드 생성 실패: " + err.Error())
			return
		}
		bkpID = id
		if _, err := e.pool.Exec(ctx,
			"UPDATE migration SET snapshot_backup_id = $2 WHERE id = $1", migID, bkpID); err != nil {
			failJob("스냅샷 연결 실패: " + err.Error())
			return
		}
	}
	if e.backups != nil {
		if _, err := e.backups.ExecuteScoped(ctx, bkpID, true, e.scope); err != nil {
			failJob("스냅샷 백업 실패: " + err.Error())
			return
		}
	}
	// succeeded 확인.
	var bkpState string
	if err := e.pool.QueryRow(ctx,
		"SELECT state::text FROM backup WHERE id = $1", bkpID).Scan(&bkpState); err != nil {
		failJob("스냅샷 상태 확인 실패: " + err.Error())
		return
	}
	if bkpState != "succeeded" {
		failJob("스냅샷 백업이 성공하지 않음: " + bkpState)
		return
	}
	snapshotID = &bkpID
	markStep(stepSnapshot, "done")

	// ③ 대상 스토어 준비 — 없으면 만들고, 있으면 비어 있어야 한다.
	target := ""
	if targetBucket != nil && *targetBucket != "" {
		target = *targetBucket
	} else if len(sourceBuckets) > 0 {
		// 요청에 대상이 없으면 첫 원본 버킷 이름 + '-merged'로 새 버킷을 만든다.
		var firstName string
		if err := e.pool.QueryRow(ctx,
			"SELECT name FROM bucket WHERE id = $1", sourceBuckets[0]).Scan(&firstName); err != nil {
			failJob("원본 버킷 이름 조회 실패: " + err.Error())
			return
		}
		if e.creator == nil {
			failJob("대상 버킷을 만들 수 없습니다 (버킷 생성기 미설정)")
			return
		}
		newID, err := e.creator.CreateMergedBucket(ctx, firstName+"-merged")
		if err != nil {
			failJob("대상 버킷 생성 실패: " + err.Error())
			return
		}
		target = newID
		if _, err := e.pool.Exec(ctx,
			"UPDATE migration SET target_bucket_id = $2 WHERE id = $1", migID, target); err != nil {
			failJob("대상 버킷 연결 실패: " + err.Error())
			return
		}
	} else {
		failJob("대상 버킷이 없습니다")
		return
	}
	if err := e.ensureTargetEmpty(ctx, target); err != nil {
		failJob(err.Error())
		return
	}
	markStep(stepPrepareTgt, "done")

	// ④ 복사 — 원본 스토어마다 노드를 읽어 대상에 UpsertNodes (gid 그대로).
	// 간선은 양 끝 gid로 다시 잇는다. 원본이 다른 원본의 gid를 가리키는 간선도
	// 대상 안에서 이어져야 한다.
	totalNodes, totalEdges, err := e.copyGraph(ctx, sourceBuckets, target)
	if err != nil {
		failJob(err.Error())
		return
	}
	// 지시 36 A5: 링크 기록 파일을 대상 버킷으로 이어붙인다.
	// 원본 버킷들의 링크 기록이 대상 버킷 기록 파일로 합쳐진다 (원본 파일은 그대로).
	if err := e.mergeLinkRecords(sourceBuckets, target); err != nil {
		failJob(err.Error())
		return
	}
	markStep(stepCopy, "done")

	// ⑤ 무결성 검증 (F4 'gid 무결성 검증').
	// 대상의 노드 gid 집합 = 원본들의 gid 합집합, 간선 수 일치, gid 중복 0.
	if err := e.verifyIntegrity(ctx, sourceBuckets, target); err != nil {
		// 대상 스토어를 '.failed-{시각}'으로 보관 (삭제 금지), 원본은 그대로.
		e.archiveFailedStore(target)
		failJob(err.Error())
		return
	}
	markStep(stepIntegrity, "done")

	// ⑥ 확정 — 원본 버킷을 archived로 (R-INT-3, 스토어 파일은 그대로 둔다),
	// integration_mode='physical', 마이그레이션 succeeded, 알림 1건, 위키·태그 재계산.
	if err := e.finalizePhysical(ctx, migID, sourceBuckets, target); err != nil {
		failJob(err.Error())
		return
	}
	markStep(stepFinalize, "done")

	// 성공 마감 — 상태를 completed로 (확정 후 최종 상태).
	if _, err := e.pool.Exec(ctx,
		`UPDATE migration SET state = 'completed', finished_at = now() WHERE id = $1`, migID); err != nil {
		e.log.Error("마이그레이션 완료 기록 실패", err)
	}
	// 완료 알림.
	e.publishNotification(ctx, ntfevent.MigrationSucceeded(migID))
	// 복사 요약은 로그로만 (코딩 규칙 §1.5 — 시크릿 금지).
	e.log.Info(fmt.Sprintf("마이그레이션 완료: mig=%s nodes=%d edges=%d target=%s",
		migID, totalNodes, totalEdges, target))
}

// runRestore는 물리→논리 파이프라인이다 (지시 32 D-24).
// 스냅샷에서 원본 버킷 스토어를 복원하고, 원본을 active로, 병합 대상을 archived로,
// integration_mode='logical'로 되돌린다.
func (e *Executor) runRestore(
	ctx context.Context,
	migID string,
	sourceBuckets []string,
	targetBucket *string,
	snapshotID *string,
	steps []map[string]any,
	markStep func(string, string),
	failJob func(string),
) {
	// ① 검증 — 복원할 스냅샷이 있어야 한다.
	if snapshotID == nil || *snapshotID == "" {
		failJob(ErrRestoreNoSnapshot.Error())
		return
	}
	markStep(stepValidate, "done")

	// 스냅샷 자체는 이미 존재하는 백업 — 새 백업을 만들지 않는다.
	markStep(stepSnapshot, "done")

	// ② 복원 — 지시 27의 복원기로 원본 버킷 스토어를 되돌린다.
	if e.restorer != nil {
		if _, err := e.restorer.Restore(ctx, *snapshotID, e.scope); err != nil {
			failJob("스냅샷 복원 실패: " + err.Error())
			return
		}
	}
	markStep(stepCopy, "done")

	// ③ 확정 — 원본을 active로, 병합 대상(마지막 원본에 기록된 대상)을 archived로,
	// integration_mode='logical'.
	if _, err := e.pool.Exec(ctx,
		`UPDATE bucket SET state = 'active', archived_at = NULL, updated_at = now()
		 WHERE id = ANY($1) AND state = 'archived'`, sourceBuckets); err != nil {
		failJob("원본 버킷 복원 실패: " + err.Error())
		return
	}
	if targetBucket != nil && *targetBucket != "" {
		if _, err := e.pool.Exec(ctx,
			`UPDATE bucket SET state = 'archived', archived_at = now(), updated_at = now()
			 WHERE id = $1 AND state = 'active'`, *targetBucket); err != nil {
			failJob("병합 대상 아카이브 실패: " + err.Error())
			return
		}
	}
	if _, err := e.pool.Exec(ctx,
		`UPDATE workspace SET integration_mode = 'logical'::integration_mode, updated_at = now()`); err != nil {
		failJob("통합 모드 되돌리기 실패: " + err.Error())
		return
	}
	markStep(stepFinalize, "done")

	// 성공 마감.
	if _, err := e.pool.Exec(ctx,
		`UPDATE migration SET state = 'completed', finished_at = now() WHERE id = $1`, migID); err != nil {
		e.log.Error("마이그레이션 완료 기록 실패", err)
	}
	e.publishNotification(ctx, ntfevent.RestoreCompleted(migID))
}

// ── 단계별 헬퍼 ───────────────────────────────────────────────────────────

// validate는 단계 ① 검증이다.
func (e *Executor) validate(ctx context.Context, sourceBuckets []string, targetBucket *string) error {
	if len(sourceBuckets) < 2 {
		return ErrTooFewSources
	}
	// 진행 중인 다른 마이그레이션이 있으면 409 (지시 32 D-23 ①).
	var busy bool
	_ = e.pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM migration WHERE state IN ('pending','running') AND id <> $2)`,
		"", "").Scan(&busy)
	if busy {
		return ErrMigrationInProgress
	}
	for _, bkt := range sourceBuckets {
		var exists bool
		var exception bool
		err := e.pool.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active'),
			        COALESCE((SELECT integration_exception FROM bucket WHERE id = $1), false)`,
			bkt).Scan(&exists, &exception)
		if err != nil {
			return fmt.Errorf("원본 버킷 확인 실패: %w", err)
		}
		if !exists {
			return ErrSourceNotFound
		}
		if exception {
			return ErrExceptionBucket
		}
		// 원본 스토어가 실행 중이면 409.
		var storeState string
		err = e.pool.QueryRow(ctx,
			"SELECT state::text FROM bucket_store WHERE bucket_id = $1", bkt).Scan(&storeState)
		if err == nil && storeState == "running" {
			return ErrSourceStoreBusy
		}
	}
	return nil
}

// ensureTargetEmpty는 대상 버킷이 비어 있는지 확인한다 (노드가 있으면 422).
func (e *Executor) ensureTargetEmpty(ctx context.Context, target string) error {
	var exists bool
	if err := e.pool.QueryRow(ctx,
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", target).Scan(&exists); err != nil {
		return fmt.Errorf("대상 버킷 확인 실패: %w", err)
	}
	if !exists {
		return fmt.Errorf("대상 버킷이 활성 상태가 아닙니다: %s", target)
	}
	if e.graph == nil {
		return nil
	}
	cnt, err := e.graph.CountNodes(ctx, target)
	if err != nil {
		return fmt.Errorf("대상 버킷 노드 수 확인 실패: %w", err)
	}
	if cnt > 0 {
		return ErrTargetNotEmpty
	}
	return nil
}

// copyGraph는 단계 ④ 복사다. 반환: (노드 수, 간선 수).
// 지시 38 F1: 간선 재바인딩을 모든 노드 복사 완료 후 별도 단계로 분리한다.
// 기존 코드는 소스 버킷별로 노드→간선을 순차 처리했는데, 크로스 버킷 간선(a→b)은
// A 처리 시점에 B 노드가 아직 gidSet에 없어(?) 재바인딩에서 조용히 누락됐다.
// 지시 37 D-27로 크로스 버킷 링크가 생겼으므로 이 순서 결함이 실제 손실로 이어진다.
func (e *Executor) copyGraph(ctx context.Context, sourceBuckets []string, target string) (int64, int64, error) {
	if e.graph == nil {
		return 0, 0, errors.New("마이그레이션: 그래프 작업기가 없습니다")
	}
	var totalNodes, totalEdges int64
	gidSet := map[string]bool{}

	// ① 모든 소스의 노드를 복사하고 gid 집합을 완성한다.
	for _, src := range sourceBuckets {
		nodes, err := e.graph.ListNodes(ctx, src)
		if err != nil {
			return totalNodes, totalEdges, fmt.Errorf("복사: 원본 노드 읽기 실패 (%s): %w", src, err)
		}
		for _, n := range nodes {
			gidSet[n.GID] = true
		}
		if err := e.graph.UpsertNodes(ctx, target, nodes); err != nil {
			return totalNodes, totalEdges, fmt.Errorf("복사: 노드 적재 실패 (%s): %w", src, err)
		}
		totalNodes += int64(len(nodes))
	}

	// ② 모든 간선을 모은 뒤 양 끝 gid로 재바인딩한다.
	//    - 양 끝이 모두 복사된 노드(gidSet) → 대상에 잇는다 (내부 관계로 자연화).
	//    - 한쪽 끝이 복사 집합에 있고 다른 쪽이 없다 → 외부 참조가 유지돼야 하므로
	//      대상에도 외부 참조 노드를 만들고 잇는다 (링크 손실 방지 — 지시 38 F1).
	//      소스 버킷의 간선에 있는 끝점은 소스 집합 안팎을 막론하고 보존한다.
	for _, src := range sourceBuckets {
		edges, err := e.graph.ListEdges(ctx, src)
		if err != nil {
			return totalNodes, totalEdges, fmt.Errorf("복사: 원본 간선 읽기 실패 (%s): %w", src, err)
		}
		rebind := make([]GraphEdgeInput, 0, len(edges))
		for _, ed := range edges {
			srcIn := gidSet[ed.SrcGID]
			dstIn := gidSet[ed.DstGID]
			if srcIn && dstIn {
				rebind = append(rebind, ed)
				continue
			}
			if srcIn && !dstIn {
				// 소스 버킷 간선이고 끝점이 복사 집합 밖 — 외부 참조로 보존한다.
				if err := e.graph.EnsureExternalRef(ctx, target, ed.SrcGID, ed.DstGID); err != nil {
					return totalNodes, totalEdges, fmt.Errorf("복사: 외부 참조 유지 실패 (%s): %w", ed.DstGID, err)
				}
				rebind = append(rebind, ed)
				continue
			}
			if dstIn && !srcIn {
				if err := e.graph.EnsureExternalRef(ctx, target, ed.SrcGID, ed.DstGID); err != nil {
					return totalNodes, totalEdges, fmt.Errorf("복사: 외부 참조 유지 실패 (%s): %w", ed.SrcGID, err)
				}
				rebind = append(rebind, ed)
			}
		}
		if len(rebind) > 0 {
			if err := e.graph.UpsertEdges(ctx, target, rebind); err != nil {
				return totalNodes, totalEdges, fmt.Errorf("복사: 간선 적재 실패 (%s): %w", src, err)
			}
		}
		totalEdges += int64(len(rebind))
	}
	return totalNodes, totalEdges, nil
}

// mergeLinkRecords는 원본 버킷들의 링크 기록 파일을 대상 버킷 기록 파일로 이어붙인다 (지시 36 A5).
// 링크 기록 파일은 덧붙이기만 하는 원본이므로 대상 파일이 있으면 그 뒤에 합친다 (덮어쓰기·삭제 금지).
// 대상 파일이 없으면 새로 만든다. 원본 파일은 그대로 둔다.
func (e *Executor) mergeLinkRecords(sourceBuckets []string, target string) error {
	linksDir := e.scope.LinksDirPath()
	targetPath := filepath.Join(linksDir, target+".md")

	var merged strings.Builder
	for _, src := range sourceBuckets {
		data, err := os.ReadFile(filepath.Join(linksDir, src+".md"))
		if err != nil {
			if os.IsNotExist(err) {
				continue // 링크 기록 없는 원본은 건너뜀
			}
			return fmt.Errorf("병합: 링크 기록 읽기 실패 (%s): %w", src, err)
		}
		merged.Write(data)
	}
	if merged.Len() == 0 {
		return nil // 합칠 링크 기록이 없음
	}

	// 대상 파일이 있으면 그 내용을 먼저 둔다 (덧붙이기).
	if existing, err := os.ReadFile(targetPath); err == nil {
		merged.Write(existing)
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("병합: 대상 링크 기록 읽기 실패: %w", err)
	}

	if err := os.MkdirAll(linksDir, 0o755); err != nil {
		return fmt.Errorf("병합: 링크 디렉토리 생성 실패: %w", err)
	}
	// 대상 기록 파일은 새로 쓴다 — 합친 전체 내용(원본들 + 기존 대상)을 담는다.
	// 이건 덮어쓰기가 아니라 원본+대상의 합본이다. 원본 버킷 파일은 건드리지 않는다.
	if err := os.WriteFile(targetPath, []byte(merged.String()), 0o644); err != nil {
		return fmt.Errorf("병합: 대상 링크 기록 쓰기 실패: %w", err)
	}
	return nil
}

// edgeTargetKnown은 gid가 원본 버킷 집합 어딘가에 속하는지 확인한다 (간선 끝점 판별용).
func (e *Executor) edgeTargetKnown(ctx context.Context, sourceBuckets []string, gid string) bool {
	for _, src := range sourceBuckets {
		nodes, err := e.graph.ListNodes(ctx, src)
		if err != nil {
			return false
		}
		for _, n := range nodes {
			if n.GID == gid {
				return true
			}
		}
	}
	return false
}

// verifyIntegrity는 단계 ⑤ 무결성 검증이다 (F4 'gid 무결성 검증').
func (e *Executor) verifyIntegrity(ctx context.Context, sourceBuckets []string, target string) error {
	if e.graph == nil {
		return nil
	}
	// 대상의 노드 gid 집합.
	targetNodes, err := e.graph.ListNodes(ctx, target)
	if err != nil {
		return fmt.Errorf("무결성: 대상 노드 읽기 실패: %w", err)
	}
	targetGIDs := map[string]int{}
	for _, n := range targetNodes {
		targetGIDs[n.GID]++
	}
	// 원본들의 gid 합집합 + 중복 0 확인.
	wantGIDs := map[string]bool{}
	for _, src := range sourceBuckets {
		nodes, err := e.graph.ListNodes(ctx, src)
		if err != nil {
			return fmt.Errorf("무결성: 원본 노드 읽기 실패 (%s): %w", src, err)
		}
		for _, n := range nodes {
			if wantGIDs[n.GID] {
				return fmt.Errorf("%w: 원본 gid 중복: %s", ErrIntegrity, n.GID)
			}
			wantGIDs[n.GID] = true
		}
	}
	if len(targetGIDs) != len(wantGIDs) {
		return fmt.Errorf("%w: 대상 노드 수 %d != 원본 합집합 %d", ErrIntegrity, len(targetGIDs), len(wantGIDs))
	}
	for gid := range wantGIDs {
		if _, ok := targetGIDs[gid]; !ok {
			return fmt.Errorf("%w: 대상에 없는 원본 gid: %s", ErrIntegrity, gid)
		}
	}
	// gid 중복 0.
	for gid, cnt := range targetGIDs {
		if cnt > 1 {
			return fmt.Errorf("%w: 대상 gid 중복: %s (%d개)", ErrIntegrity, gid, cnt)
		}
	}
	// 간선 수 일치.
	var wantEdges int64
	for _, src := range sourceBuckets {
		cnt, err := e.graph.CountEdges(ctx, src)
		if err != nil {
			return fmt.Errorf("무결성: 원본 간선 수 조회 실패 (%s): %w", src, err)
		}
		wantEdges += cnt
	}
	gotEdges, err := e.graph.CountEdges(ctx, target)
	if err != nil {
		return fmt.Errorf("무결성: 대상 간선 수 조회 실패: %w", err)
	}
	if gotEdges != wantEdges {
		return fmt.Errorf("%w: 대상 간선 수 %d != 원본 합계 %d", ErrIntegrity, gotEdges, wantEdges)
	}
	return nil
}

// finalizePhysical은 단계 ⑥ 확정이다.
func (e *Executor) finalizePhysical(ctx context.Context, migID string, sourceBuckets []string, target string) error {
	// 원본 버킷을 archived로 (R-INT-3 — 스토어 파일은 그대로 둔다).
	if _, err := e.pool.Exec(ctx,
		`UPDATE bucket SET state = 'archived', archived_at = now(), updated_at = now()
		 WHERE id = ANY($1) AND state = 'active'`, sourceBuckets); err != nil {
		return fmt.Errorf("확정: 원본 아카이브 실패: %w", err)
	}
	// 통합 모드를 물리로.
	if _, err := e.pool.Exec(ctx,
		`UPDATE workspace SET integration_mode = 'physical'::integration_mode, updated_at = now()`); err != nil {
		return fmt.Errorf("확정: 통합 모드 변경 실패: %w", err)
	}
	// 마이그레이션 succeeded.
	if _, err := e.pool.Exec(ctx,
		`UPDATE migration SET state = 'completed', finished_at = now() WHERE id = $1`, migID); err != nil {
		return fmt.Errorf("확정: 마이그레이션 완료 기록 실패: %w", err)
	}
	return nil
}

// ── 파일·알림 헬퍼 ────────────────────────────────────────────────────────

// archiveFailedStore는 무결성 검증 실패 시 대상 스토어를 '.failed-{시각}'으로
// 보관한다 (삭제 금지 — 지시 32 D-23 ⑤).
func (e *Executor) archiveFailedStore(bucketID string) {
	storePath := filepath.Join(e.storeDir, bucketID+".rl")
	if _, err := os.Stat(storePath); err != nil {
		return // 파일이 없으면 할 일 없음
	}
	stamp := time.Now().UTC().Format("20060102T150405Z")
	_ = os.Rename(storePath, storePath+".failed-"+stamp)
}

// publishNotification은 알림을 발행한다 (지시 32 D-23 ⑥ — 실패 시 action-required 포함).
func (e *Executor) publishNotification(ctx context.Context, p ntfevent.Payload) {
	if e.notifier == nil {
		return
	}
	targetScreen := &p.TargetScreen
	if err := e.notifier.Publish(ctx, p.EventKey, p.Level, p.Title, p.Body, targetScreen, p.TargetParams, e.retention); err != nil {
		e.log.Error("마이그레이션 알림 발행 실패", err)
	}
}

// newBackupID는 백업 ID를 생성한다 — 스키마 제약: bkp- + 크록포드 26자.
func (e *Executor) newBackupID() (string, error) {
	return "bkp-" + ulid.New(), nil
}
