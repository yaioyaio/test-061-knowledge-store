// Package migrationhandler는 통합 모드 마이그레이션 엔드포인트를 구현한다.
// 규격: API 명세 §4.7 — 논리→물리 병합, 스냅샷 복원, 진행 상태, 스냅샷 목록.
// 지시 32 D-22: 확인 토큰 2단계 — 토큰 없으면 422 + 확장 필드(일회용 토큰·미리보기),
// 같은 본문에 토큰을 넣어 다시 보내면 실행(202 + 마이그레이션 ID).
// 지시 32 D-23: 실행은 백그라운드 실행기(executor.go)가 단계 ①~⑥으로 수행한다.
// R-INT-3: 원본 스토어는 archived로 보존, 삭제하지 않는다.
package migrationhandler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/conftoken"
	"github.com/yaioyaio/knowledge-studio/server/internal/idempotency"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// Handler는 마이그레이션 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
	// backups는 스냅샷 백업 실행기 — 스토어 파일 실제 복사 (R-MIG-1).
	backups BackupExecutor
	// tokens는 확인 토큰 저장소 (지시 32 D-22) — 서버 메모리, 일회용.
	tokens *conftoken.Store
	// exec는 마이그레이션 실행기 (지시 32 D-25) — nil이면 잡만 만들고 실행하지 않는다.
	exec *Executor
	// nowFn은 토큰 만료 검사의 시간 소스 (테스트 주입용).
	nowFn func() time.Time
}

// BackupExecutor는 스냅샷 백업 실행 인터페이스다. 구현체: backupstore.Store.
// 지시 27: ExecuteScoped로 전환 — 기본 범위(스토어·노트·업로드)로 복사한다.
type BackupExecutor interface {
	ExecuteScoped(ctx context.Context, id string, includesGraph includesGraphAlias, scope backupstore.Scope) (int64, error)
}

// includesGraphAlias는 bool 별칭 — 인터페이스 시그니처 가독성용.
type includesGraphAlias = bool

// New는 마이그레이션 핸들러를 생성한다. backups는 선택 (nil이면 스냅샷 기록만).
func New(pool *pgxpool.Pool, log *logging.Logger, backups BackupExecutor) *Handler {
	return &Handler{
		pool:    pool,
		log:     log,
		backups: backups,
		tokens:  conftoken.New(),
		nowFn:   time.Now,
	}
}

// SetExecutor는 마이그레이션 실행기를 주입한다 (지시 32 D-25).
func (h *Handler) SetExecutor(ex *Executor) { h.exec = ex }

// SetTokens는 확인 토큰 저장소를 주입한다 (테스트·조립부 공용 저장소용).
func (h *Handler) SetTokens(s *conftoken.Store) { h.tokens = s }

// PhysicalTokens는 확인 토큰 저장소를 반환한다 (워크스페이스 위임용 — 지시 32 D-22).
// PUT /workspace/integration-mode 의 physical이 같은 토큰 저장소를 쓰도록 한다.
func (h *Handler) PhysicalTokens() *conftoken.Store { return h.tokens }

// SetNowFn은 시간 소스를 주입한다 (테스트 전용 — 토큰 만료 시뮬레이션).
func (h *Handler) SetNowFn(fn func() time.Time) { h.nowFn = fn }

// HasInProgress는 진행 중(pending/running) 마이그레이션이 있는지 반환한다
// (지시 32 D-26 — 검색 응답 meta.transitioning 판정).
func (h *Handler) HasInProgress(ctx context.Context) bool {
	var busy bool
	_ = h.pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM migration WHERE state IN ('pending','running'))`).Scan(&busy)
	return busy
}

// InProgressID는 진행 중(pending/running) 마이그레이션의 id를 반환한다
// (지시 284 — 검색 응답 meta.transitionMigrationId). 여럿이면 가장 먼저
// 만든 것(requested_at 오름차순, 동률이면 id 오름차순). 오류·행 없음은 ("", false).
// 열 이름은 db/migrations 000001의 migration 테이블 원본(requested_at TIMESTAMPTZ)에서 따왔다.
func (h *Handler) InProgressID(ctx context.Context) (string, bool) {
	var id string
	err := h.pool.QueryRow(ctx,
		`SELECT id FROM migration WHERE state IN ('pending','running')
		 ORDER BY requested_at ASC, id ASC LIMIT 1`).Scan(&id)
	if err != nil {
		return "", false
	}
	return id, true
}

type physicalRequest struct {
	SourceBuckets []string `json:"sourceBuckets"`
	TargetBucket  string   `json:"targetBucket"`
	ConfirmToken  string   `json:"confirmToken"`
}

// 미리보기 — 원본 버킷별 노드 수·간선 수, 대상 버킷 이름 (지시 32 D-22).
type bucketPreview struct {
	BucketID  string `json:"bucketId"`
	NodeCount int64  `json:"nodeCount"`
	EdgeCount int64  `json:"edgeCount"`
}

type physicalPreview struct {
	Sources      []bucketPreview `json:"sources"`
	TargetName   string          `json:"targetName"`
	TargetExists bool            `json:"targetExists"`
}

// Physical은 논리→물리 마이그레이션(버킷 병합)을 시작한다
// (POST /migration/physical — R-MIG-1). 지시 32 D-22 확인 토큰 2단계:
//
//	1차(토큰 없음): 검증 후 아무것도 실행하지 않고 422 문제 응답 —
//	  확장 필드에 일회용 confirmToken(유효 5분, 조합 묶임)과 미리보드를 싣는다.
//	2차(같은 본문+토큰): 실행 — 202 + 마이그레이션 ID, 백그라운드 실행기 시작.
func (h *Handler) Physical(w http.ResponseWriter, r *http.Request) {
	// 지시 98 D-84: 멱등 키 (명세 2.5절). 헤더가 없으면 아래가 그대로 돈다.
	idemKey, ok := idempotency.FromRequest(r)
	if !ok {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "Idempotency-Key 형식이 잘못되었습니다 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)."
		problem.Write(w, p)
		return
	}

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
	// 대상 버킷은 요청에 있으면 그것, 없으면 첫 원본 버킷 이름 + '-merged'로
	// 새 버킷을 만든다 (지시 32 D-22). 미리보기 계산에만 쓰고 저장은 실행 단계에서.
	target := req.TargetBucket

	// 원본 버킷 확인 (검증 ①과 동일 규칙 — 미리보기에도 같은 검증을 쓴다).
	if err := h.checkSources(r, req.SourceBuckets); err != nil {
		h.writeProblem(w, err)
		return
	}

	if req.ConfirmToken == "" {
		// 1차: 토큰 발급 + 미리보기. 아무것도 실행하지 않는다 (migration 행 0).
		preview := h.buildPreview(r, req.SourceBuckets, target)
		tok := h.tokens.Issue(req.SourceBuckets, target, preview)
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 통합은 확인 토큰이 필요합니다. 미리보드를 확인한 뒤 confirmToken을 넣어 다시 요청하세요."
		p.Extensions = map[string]any{
			"confirmToken": tok,
			"expiresIn":    300,
			"preview":      preview,
		}
		problem.Write(w, p)
		return
	}

	// 지시 98 D-84: 같은 키가 있으면 새 마이그레이션을 만들지 않고 기존 것을
	// 돌려준다 (명세 2.5절). 대상은 방향이다 — 본문 내용은 비교하지 않는다.
	//
	// 확인 토큰 검증보다 먼저 본다. 토큰은 한 번 쓰면 폐기되므로
	// (conftoken.Store.Consume) 재전송은 토큰 검증을 못 넘긴다. 여기서 먼저
	// 잡히지 않으면 재전송이 항상 422가 되어 멱등성이 동작하지 않는다.
	// 미리보기(1차, 토큰 없음)는 마이그레이션 행을 만들지 않으므로
	// 아래 토큰 발급 경로로 그냥 지나간다.
	if idemKey != "" && req.ConfirmToken != "" {
		existing, found, err := h.findMigrationByKey(r, idemKey)
		if err != nil {
			h.log.Error("멱등 키 조회 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if found {
			if !idempotency.SameTarget(existing.target(), []string{"logical_to_physical"}) {
				h.writeIdempotencyConflict(w)
				return
			}
			h.writeMigrationAccepted(w, existing, req.SourceBuckets, derefStr(existing.TargetBucketID), physicalSteps())
			return
		}
	}

	// 2차: 토큰 검증 — 조합이 다르거 만료·재사용이면 422.
	ok, reason := h.consumeToken(req.ConfirmToken, req.SourceBuckets, target)
	if !ok {
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		switch reason {
		case "expired":
			p.Detail = "확인 토큰이 만료되었습니다. 미리보드를 다시 확인하세요."
		case "mismatch":
			p.Detail = "확인 토큰이 다른 버킷 조합에 발급되었습니다."
		default:
			p.Detail = "확인 토큰이 유효하지 않습니다."
		}
		problem.Write(w, p)
		return
	}

	// 진행 중 마이그레이션 차단 — 있으면 409.
	var busy bool
	_ = h.pool.QueryRow(r.Context(),
		`SELECT EXISTS(
			SELECT 1 FROM migration
			WHERE state IN ('pending','running')
			  AND (source_bucket_ids && $1 OR target_bucket_id = ANY($1)))`,
		append(req.SourceBuckets, target)).Scan(&busy)
	if busy {
		p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
		p.Detail = "동일 버킷에 대한 마이그레이션이 이미 진행 중입니다."
		problem.Write(w, p)
		return
	}

	// 원본 스토어 실행 중이면 409.
	for _, bkt := range req.SourceBuckets {
		var storeState string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM bucket_store WHERE bucket_id = $1", bkt).Scan(&storeState)
		if err == nil && storeState == "running" {
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "원본 스토어가 실행 중입니다: " + bkt
			problem.Write(w, p)
			return
		}
	}

	// 잡 생성 — 스냅샷·복사는 실행기(백그라운드)가 단계별로 수행한다.
	// 단, 스키마 CHECK(migration_logical_to_physical_needs_snapshot)가 있어
	// logical_to_physical 잡은 snapshot_backup_id가 비어 있을 수 없다.
	// 지시 32 D-23은 스냅샷을 단계 ②(실행기)에서 만들라고 했지만, 잡 생성 시점에
	// 백업 레코드를 먼저 만들어 CHECK를 통과시킨 뒤 실행기가 상태를 채운다.
	migID, err := newMigrationID()
	if err != nil {
		h.log.Error("마이그레이션 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	bkpID, err := h.reserveSnapshot()
	if err != nil {
		h.log.Error("스냅샷 레코드 예약 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	var targetPtr *string
	if target != "" {
		targetPtr = &target
	}
	steps := physicalSteps()
	stepsJSON, _ := json.Marshal(steps)

	// 대상 버킷이 요청에 없으면 실행 단계에서 '-merged' 버킷을 만든다 —
	// 스키마 제약(logical_to_physical은 target 필수) 때문에 여기서는
	// 미리 계산한 대상을 넣는다: 요청에 있으면 그것, 없으면 새 버킷을 먼저 만든다.
	if targetPtr == nil {
		newID, err := h.createMergedTarget(r, req.SourceBuckets[0])
		if err != nil {
			h.log.Error("대상 버킷 생성 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		targetPtr = newID
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at, idempotency_key)
		 VALUES ($1, 'logical_to_physical'::migration_direction, 'pending', $2, $3, $4, $5, now(), $6)`,
		migID, req.SourceBuckets, *targetPtr, bkpID, stepsJSON, nullString(idemKey))
	if err != nil {
		// 지시 98 D-84: 동시 요청에서 유니크 위반이 나면 기존 행을 읽어 답한다.
		if existing, found, ferr := h.findMigrationByKey(r, idemKey); ferr == nil && found && idemKey != "" {
			if idempotency.SameTarget(existing.target(), []string{"logical_to_physical"}) {
				h.writeMigrationAccepted(w, existing, req.SourceBuckets, derefStr(existing.TargetBucketID), physicalSteps())
				return
			}
			h.writeIdempotencyConflict(w)
			return
		}
		h.log.Error("마이그레이션 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 백그라운드 실행 (지시 32 D-25 — 서버 수명 컨텍스트, 동시 1건).
	if h.exec != nil {
		h.exec.Start(migID)
	}

	h.writeMigrationAccepted(w, migrationRow{
		ID:               migID,
		State:            "pending",
		Direction:        "logical_to_physical",
		TargetBucketID:   targetPtr,
		SnapshotBackupID: &bkpID,
	}, req.SourceBuckets, *targetPtr, steps)
}

// migrationRow는 마이그레이션 행의 응답에 쓰는 부분이다.
//
// 새 잡은 핸들러가 만든 값을 넣고, 기존 잡(멱등 재전송)은 DB에서 읽은 값을 넣는다.
type migrationRow struct {
	ID               string
	State            string
	Direction        string
	TargetBucketID   *string
	SnapshotBackupID *string
}

// target은 멱등 대상이다 (명세 2.5절) — 방향.
// 같은 키인데 방향이 다르면 물리 통합과 논리 복원은 다른 작업이므로 409 로 답한다.
func (m migrationRow) target() []string { return []string{m.Direction} }

// writeMigrationAccepted는 물리 통합 성공 응답을 쓴다 (202 — 재전송도 같은 코드).
//
// 상태는 지금 값이다 — 재전송은 기존 잡의 현재 상태를 돌려준다(명세 2.5절).
func (h *Handler) writeMigrationAccepted(w http.ResponseWriter, row migrationRow, sources []string, target string, steps []map[string]any) {
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"migrationId":  row.ID,
		"status":       row.State,
		"snapshotId":   derefStr(row.SnapshotBackupID),
		"sourceBucket": sources,
		"targetBucket": target,
		"steps":        steps,
	})
}

// writeRestoreAccepted는 논리 복원 성공 응답을 쓴다 (202 — 재전송도 같은 코드).
func (h *Handler) writeRestoreAccepted(w http.ResponseWriter, row migrationRow, restores, snapshotID string) {
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"migrationId": row.ID,
		"status":      row.State,
		"restores":    restores,
		"snapshotId":  snapshotID,
	})
}

// writeIdempotencyConflict는 같은 키가 다른 대상을 가리킬 때의 응답이다 (명세 2.5절).
func (h *Handler) writeIdempotencyConflict(w http.ResponseWriter) {
	p := problem.New(problem.CodeIdempotencyKeyConflict, http.StatusConflict)
	p.Detail = "같은 멱등 키가 다른 대상에 이미 쓰였습니다."
	problem.Write(w, p)
}

// findMigrationByKey는 멱등 키에 걸린 마이그레이션 행을 찾아 돌려준다.
func (h *Handler) findMigrationByKey(r *http.Request, key string) (migrationRow, bool, error) {
	if key == "" {
		return migrationRow{}, false, nil
	}
	var row migrationRow
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, state::text, direction::text, target_bucket_id, snapshot_backup_id
		 FROM migration WHERE idempotency_key = $1`, key).
		Scan(&row.ID, &row.State, &row.Direction, &row.TargetBucketID, &row.SnapshotBackupID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return migrationRow{}, false, nil
		}
		return migrationRow{}, false, err
	}
	return row, true, nil
}

// nullString은 빈 키를 NULL 로 보낸다 — 헤더 없는 요청은 열에 아무것도 넣지 않는다.
func nullString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// StartPhysicalMigration은 물리적 통합 잡을 만들어 실행을 시작한다
// (지시 32 D-22 — 워크스페이스 핸들러의 위임 대상).
// 토큰 검증은 호출자(워크스페이스 핸들러)가 이미 마쳤다 — 여기서는 잡 생성과
// 백그라운드 실행만 수행한다. 반환: 마이그레이션 ID.
func (h *Handler) StartPhysicalMigration(ctx context.Context, sourceBuckets []string, targetBucket string) (string, error) {
	migID, err := newMigrationID()
	if err != nil {
		return "", err
	}

	steps := physicalSteps()
	stepsJSON, _ := json.Marshal(steps)

	// 스냅샷 레코드를 미리 만든다 — 스키마 CHECK(needs_snapshot) 통과용.
	bkpID, err := h.reserveSnapshot()
	if err != nil {
		return "", err
	}

	// 대상 버킷이 비어 있으면 첫 원본 버킷 이름 + '-merged'로 새 버킷을 만든다
	// (지시 32 D-22 — 스키마 제약: logical_to_physical은 target 필수).
	var targetPtr *string
	if targetBucket != "" {
		targetPtr = &targetBucket
	} else {
		var firstName string
		if err := h.pool.QueryRow(ctx,
			"SELECT name FROM bucket WHERE id = $1", sourceBuckets[0]).Scan(&firstName); err != nil {
			return "", err
		}
		if h.exec == nil || h.exec.creator == nil {
			return "", errors.New("물리적 통합: 대상 버킷을 만들 수 없습니다 (버킷 생성기 미설정)")
		}
		newID, err := h.exec.creator.CreateMergedBucket(ctx, firstName+"-merged")
		if err != nil {
			return "", err
		}
		targetPtr = &newID
	}

	_, err = h.pool.Exec(ctx,
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at)
		 VALUES ($1, 'logical_to_physical'::migration_direction, 'pending', $2, $3, $4, $5, now())`,
		migID, sourceBuckets, *targetPtr, bkpID, stepsJSON)
	if err != nil {
		return "", err
	}

	if h.exec != nil {
		h.exec.Start(migID)
	}
	return migID, nil
}
func (h *Handler) checkSources(r *http.Request, sourceBuckets []string) error {
	for _, bkt := range sourceBuckets {
		var exists, exception bool
		err := h.pool.QueryRow(r.Context(),
			`SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active'),
			        COALESCE((SELECT integration_exception FROM bucket WHERE id = $1), false)`,
			bkt).Scan(&exists, &exception)
		if err != nil {
			return err
		}
		if !exists {
			return ErrSourceNotFound
		}
		if exception {
			return ErrExceptionBucket
		}
	}
	return nil
}

// writeProblem은 실행기 검증 오류를 HTTP 코드로 변환해 쓴다.
func (h *Handler) writeProblem(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrTooFewSources):
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = err.Error()
		problem.Write(w, p)
	case errors.Is(err, ErrSourceNotFound):
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
	case errors.Is(err, ErrExceptionBucket):
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "통합 예외 버킷(integration_exception)은 병합할 수 없습니다."
		problem.Write(w, p)
	case errors.Is(err, ErrSourceStoreBusy):
		p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
		p.Detail = err.Error()
		problem.Write(w, p)
	case errors.Is(err, ErrMigrationInProgress):
		p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
		p.Detail = err.Error()
		problem.Write(w, p)
	default:
		h.log.Error("요청 검증 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
	}
}

// buildPreview는 미리보기를 만든다 — 원본 버킷별 노드 수·간선 수, 대상 버킷 이름.
func (h *Handler) buildPreview(r *http.Request, sourceBuckets []string, target string) physicalPreview {
	pv := physicalPreview{Sources: []bucketPreview{}}
	for _, bkt := range sourceBuckets {
		bp := bucketPreview{BucketID: bkt}
		var name string
		_ = h.pool.QueryRow(r.Context(), "SELECT name FROM bucket WHERE id = $1", bkt).Scan(&name)
		bp.NodeCount = h.countNodes(bkt)
		bp.EdgeCount = h.countEdges(bkt)
		_ = name
		pv.Sources = append(pv.Sources, bp)
	}
	if target != "" {
		var name string
		err := h.pool.QueryRow(r.Context(),
			"SELECT name FROM bucket WHERE id = $1 AND state = 'active'", target).Scan(&name)
		if err == nil {
			pv.TargetName = name
			pv.TargetExists = true
		}
	}
	return pv
}

// countNodes는 버킷 스토어의 노드 수다 — 조회 실패면 0 (미리보기는best-effort).
func (h *Handler) countNodes(bucketID string) int64 {
	if h.exec == nil || h.exec.graph == nil {
		return 0
	}
	cnt, err := h.exec.graph.CountNodes(context.Background(), bucketID)
	if err != nil {
		return 0
	}
	return cnt
}

// countEdges는 버킷 스토어의 간선 수다 — 조회 실패면 0 (미리보기는best-effort).
func (h *Handler) countEdges(bucketID string) int64 {
	if h.exec == nil || h.exec.graph == nil {
		return 0
	}
	cnt, err := h.exec.graph.CountEdges(context.Background(), bucketID)
	if err != nil {
		return 0
	}
	return cnt
}

// consumeToken은 토큰을 검증·소진한다. 실행기의 시간 소스를 쓰지 않고
// 핸들러 own의 만료 규칙(5분)을 conftoken이 평가한다.
func (h *Handler) consumeToken(tok string, sources []string, target string) (bool, string) {
	return h.tokens.Consume(tok, sources, target)
}

// reserveSnapshot은 스냅샷 백업 레코드를 미리 만들어 ID를 반환한다.
// 스키마 CHECK(migration_logical_to_physical_needs_snapshot)가 있어
// logical_to_physical 잡은 snapshot_backup_id가 비어 있을 수 없기 때문이다.
// 실제 복사·상태 갱신(succeeded)은 실행기 단계 ②가 수행한다 (지시 32 D-23).
func (h *Handler) reserveSnapshot() (string, error) {
	bkpID := "bkp-" + ulid.New()
	_, err := h.pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, includes_graph, path, state, created_at)
		 VALUES ($1, 'pre_migration', true, $2, 'queued', now())`,
		bkpID, "backups/"+bkpID+"/")
	if err != nil {
		return "", err
	}
	return bkpID, nil
}

// createMergedTarget은 대상 버킷이 없을 때 새 버킷(+스토어)을 만든다.
// 이름 규칙: 첫 원본 버킷 이름 + '-merged' (지시 32 D-22).
func (h *Handler) createMergedTarget(r *http.Request, firstSource string) (*string, error) {
	if h.exec == nil || h.exec.creator == nil {
		return nil, errors.New("대상 버킷을 만들 수 없습니다 (버킷 생성기 미설정)")
	}
	var firstName string
	if err := h.pool.QueryRow(r.Context(),
		"SELECT name FROM bucket WHERE id = $1", firstSource).Scan(&firstName); err != nil {
		return nil, err
	}
	newID, err := h.exec.creator.CreateMergedBucket(r.Context(), firstName+"-merged")
	if err != nil {
		return nil, err
	}
	return &newID, nil
}

type restoreRequest struct {
	MigrationID  string `json:"migrationId"`
	ConfirmToken string `json:"confirmToken"`
}

// RestoreLogical은 물리→논리 복원(스냅샷 복원)을 시작한다
// (POST /migration/restore-logical — R-MIG-1, 스냅샷 복원).
// 지시 32 D-22: 물리 통합과 같은 확인 토큰 2단계 규칙을 쓴다.
func (h *Handler) RestoreLogical(w http.ResponseWriter, r *http.Request) {
	// 지시 98 D-84: 멱등 키 (명세 2.5절). 헤더가 없으면 아래가 그대로 돈다.
	idemKey, ok := idempotency.FromRequest(r)
	if !ok {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "Idempotency-Key 형식이 잘못되었습니다 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)."
		problem.Write(w, p)
		return
	}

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
			problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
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

	// 지시 98 D-84: 같은 키가 있으면 새 복원 잡을 만들지 않고 기존 것을
	// 돌려준다 (명세 2.5절). 진행 중 차단과 확인 토큰 검증보다 먼저 본다.
	//
	// 순서가 필요한 두 이유: ① 첫 복원이 남긴 잡이 진행 중(pending)이므로
	// 아래 '진행 중 차단'에 걸린다 — 재전송은 바로 그 잡을 돌려주는 경로다.
	// ② 토큰은 일회용이라 재전송은 토큰 검증을 못 넘긴다(물리 통합과 같은 이유).
	// 미리보기(1차, 토큰 없음)는 행을 만들지 않으므로 그냥 지나간다.
	if idemKey != "" && req.ConfirmToken != "" {
		existing, found, err := h.findMigrationByKey(r, idemKey)
		if err != nil {
			h.log.Error("멱등 키 조회 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if found {
			if !idempotency.SameTarget(existing.target(), []string{"physical_to_logical"}) {
				h.writeIdempotencyConflict(w)
				return
			}
			h.writeRestoreAccepted(w, existing, req.MigrationID, derefStr(snapshotID))
			return
		}
	}

	// 진행 중 마이그레이션이 있으면 409.
	var busy bool
	_ = h.pool.QueryRow(r.Context(),
		`SELECT EXISTS(SELECT 1 FROM migration WHERE state IN ('pending','running'))`).Scan(&busy)
	if busy {
		p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
		p.Detail = "진행 중인 마이그레이션이 있습니다."
		problem.Write(w, p)
		return
	}

	// 지시 32 D-22: 같은 2단계 토큰 — 조합은 (원본 버킷, 병합 대상 버킷).
	if req.ConfirmToken == "" {
		preview := map[string]any{
			"migrationId": req.MigrationID,
			"snapshotId":  derefStr(snapshotID),
			// 지시 32 D-24: 병합 뒤 대상 버킷에만 추가된 노드는 원본으로 돌아가지 않는다.
			"notice": "병합 이후 추가된 노드는 대상 버킷 아카이브에만 남습니다.",
		}
		tok := h.tokens.Issue(sourceBuckets, targetBucket, preview)
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 복원은 확인 토큰이 필요합니다."
		p.Extensions = map[string]any{
			"confirmToken": tok,
			"expiresIn":    300,
			"preview":      preview,
		}
		problem.Write(w, p)
		return
	}
	ok, reason := h.consumeToken(req.ConfirmToken, sourceBuckets, targetBucket)
	if !ok {
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		switch reason {
		case "expired":
			p.Detail = "확인 토큰이 만료되었습니다."
		case "mismatch":
			p.Detail = "확인 토큰이 다른 마이그레이션에 발급되었습니다."
		default:
			p.Detail = "확인 토큰이 유효하지 않습니다."
		}
		problem.Write(w, p)
		return
	}

	// 스냅샷이 없으면 복원할 수 없다.
	if snapshotID == nil || *snapshotID == "" {
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		p.Detail = "복원할 스냅샷이 없습니다."
		problem.Write(w, p)
		return
	}

	// 반대 방향 잡 생성 — 실행은 백그라운드 (지시 32 D-25).
	migID, err := newMigrationID()
	if err != nil {
		h.log.Error("마이그레이션 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	steps := restoreSteps()
	stepsJSON, _ := json.Marshal(steps)

	var targetPtr *string
	if targetBucket != "" {
		targetPtr = &targetBucket
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, steps, requested_at, idempotency_key)
		 VALUES ($1, 'physical_to_logical'::migration_direction, 'pending', $2, $3, $4, $5, now(), $6)`,
		migID, sourceBuckets, targetPtr, *snapshotID, stepsJSON, nullString(idemKey))
	if err != nil {
		// 지시 98 D-84: 동시 요청에서 유니크 위반이 나면 기존 행을 읽어 답한다.
		if existing, found, ferr := h.findMigrationByKey(r, idemKey); ferr == nil && found && idemKey != "" {
			if idempotency.SameTarget(existing.target(), []string{"physical_to_logical"}) {
				h.writeRestoreAccepted(w, existing, req.MigrationID, *snapshotID)
				return
			}
			h.writeIdempotencyConflict(w)
			return
		}
		h.log.Error("복원 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if h.exec != nil {
		h.exec.Start(migID)
	}

	h.writeRestoreAccepted(w, migrationRow{ID: migID, State: "pending"}, req.MigrationID, *snapshotID)
}

// derefStr은 포인터 문자열을 값으로 꺼낸다 (없으면 빈 문자열).
func derefStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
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
			problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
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
// 스냅샷 목록의 정렬 열은 created_at이고, 결정 키로 식별자를 덧붙인다.
// 예전에는 LIMIT 100이 하드코딩돼 있었다 — 쪽 크기는 명세(기본 50, 최대 200)를
// 따르고 그보다 크게 청하면 상한 200에서 멈춘다.
var snapshotListKeys = []pagination.Key{
	{Column: "created_at", Desc: true, Cast: "timestamptz"},
	{Column: "id"},
}

func (h *Handler) Snapshots(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, snapshotListKeys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	where, whereArgs := page.Where()
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, state::text, COALESCE(byte_size, 0), created_at
		 FROM backup WHERE kind = 'pre_migration'`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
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
	// 커서에 담을 마지막 행의 시각을 함께 기억해 둔다 — 응답에는 초 단위
	// 모양이 나가지만 커서는 초보다 정밀해야 하므로 원본 값을 쓴다.
	var lastCreatedAt time.Time
	for rows.Next() {
		var s snapshotInfo
		var createdAt time.Time
		if err := rows.Scan(&s.ID, &s.State, &s.ByteSize, &createdAt); err != nil {
			h.log.Error("스냅샷 스캔 실패", err)
			continue
		}
		s.CreatedAt = apitime.Format(createdAt)
		items = append(items, s)
		lastCreatedAt = createdAt
	}
	if err := rows.Err(); err != nil {
		h.log.Error("스냅샷 행 반복 실패", err)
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
		next = pagination.CursorOf(snapshotListKeys,
			[]string{lastCreatedAt.UTC().Format(time.RFC3339Nano), items[len(items)-1].ID},
			[]bool{false, false})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      items,
		"count":      len(items),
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
