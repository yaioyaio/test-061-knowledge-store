// Package workspacehandler는 워크스페이스 엔드포인트를 구현한다.
// 규격: API 명세 §4.1 — 워크스페이스 조회·통합 모드·통계.
// 통합 모드는 논리적 기본 (R-INT-2), 물리적은 확인 토큰 필요.
// 지시 32 D-22: 물리적 통합은 더 이상 501이 아니다 — 마이그레이션 실행기
// (migrationhandler.Executor)에 같은 실행기를 위임하고 확인 토큰 2단계를 쓴다.
package workspacehandler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/conftoken"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 워크스페이스 요청을 처리한다.
type Handler struct {
	pool        *pgxpool.Pool
	log         *logging.Logger
	graphStores GraphStore
	// legacyMu/legacyTokens는 과거 화면 연동용 토큰 발급소 (호출처 없음 — 호환 유지).
	legacyMu     sync.Mutex
	legacyTokens map[string]string
	// tokenMu/fallbackTokens는 마이그레이션 핸들러가 주입하지 않았을 때의 자체 토큰 저장소.
	tokenMu        sync.Mutex
	fallbackTokens *conftoken.Store
	// migrator는 물리적 통합 실행 위임 인터페이스 (지시 32 D-22 — 같은 실행기).
	migrator Migrator
}

// Migrator는 물리적 통합 실행 위임 인터페이스다 (지시 32 D-22).
// 구현체: migrationhandler.Handler — 같은 실행기·같은 토큰 저장소를 쓴다.
type Migrator interface {
	// StartPhysicalMigration은 물리적 통합 잡을 만들어 실행을 시작한다.
	// 반환: 마이그레이션 ID.
	StartPhysicalMigration(ctx context.Context, sourceBuckets []string, targetBucket string) (string, error)
	// PhysicalTokens는 확인 토큰 저장소 접근기다 (발급·소진 공용).
	PhysicalTokens() *conftoken.Store
}

// GraphStore는 그래프 통계 조회 인터페이스다.
type GraphStore interface {
	GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error)
}

// New는 워크스페이스 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{
		pool:         pool,
		log:          log,
		graphStores:  graphStores,
		legacyTokens: map[string]string{},
	}
}

// SetMigrator는 물리적 통합 실행 위임기를 주입한다 (지시 32 D-22 — 생성 후 주입).
func (h *Handler) SetMigrator(m Migrator) { h.migrator = m }

type workspaceResponse struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	IntegrationMode string `json:"integrationMode"`
}

// Get은 워크스페이스를 반환한다 (GET /workspace — 현재 1개).
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	var id, name, mode string
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, name, integration_mode::text FROM workspace ORDER BY created_at ASC LIMIT 1`).
		Scan(&id, &name, &mode)
	if err != nil {
		h.log.Error("워크스페이스 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(workspaceResponse{
		ID:              id,
		Name:            name,
		IntegrationMode: mode,
	})
}

// GetIntegrationMode는 통합 모드를 반환한다 (GET /workspace/integration-mode — R-INT-1).
func (h *Handler) GetIntegrationMode(w http.ResponseWriter, r *http.Request) {
	var mode string
	err := h.pool.QueryRow(r.Context(),
		"SELECT integration_mode::text FROM workspace ORDER BY created_at ASC LIMIT 1").
		Scan(&mode)
	if err != nil {
		h.log.Error("통합 모드 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]string{"mode": mode})
}

type updateModeRequest struct {
	Mode          string   `json:"mode"`
	TargetBuckets []string `json:"targetBuckets"`
	ConfirmToken  string   `json:"confirmToken"`
}

// UpdateIntegrationMode는 통합 모드를 변경한다
// (PUT /workspace/integration-mode — R-INT-1/2).
// 물리적 통합은 확인 토큰 필수, 없으면 422. 전환은 비동기 202.
func (h *Handler) UpdateIntegrationMode(w http.ResponseWriter, r *http.Request) {
	var req updateModeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if req.Mode != "logical" && req.Mode != "physical" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 지시 32 D-22: 물리적 통합도 확인 토큰 2단계다.
	// 토큰이 없으면 422 + 확장 필드(일회용 토큰·미리보기), 있으면 실행기 위임(202).
	if req.Mode == "physical" {
		h.physical(w, r, req)
		return
	}

	// 전환 잡 생성 (비동기 — 202). 스키마: migration 테이블
	// (id, direction, state, source_bucket_ids, requested_at)
	jobID, err := newMigrationID()
	if err != nil {
		h.log.Error("마이그레이션 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	direction := "logical_to_physical"
	if req.Mode == "logical" {
		direction = "physical_to_logical"
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, requested_at)
		 VALUES ($1, $2::migration_direction, 'pending', $3, now())`,
		jobID, direction, req.TargetBuckets)
	if err != nil {
		h.log.Error("마이그레이션 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  jobID,
		"status": "queued",
		"mode":   req.Mode,
	})
}

// physical은 물리적 통합 분기다 (지시 32 D-22 — 같은 실행기 위임).
// 토큰 없음: 422 + 확장 필드(일회용 토큰·미리보기, migration 행 0).
// 토큰 있음: 검증·소진 후 잡 생성 + 백그라운드 실행 시작 (202 + 마이그레이션 ID).
func (h *Handler) physical(w http.ResponseWriter, r *http.Request, req updateModeRequest) {
	tokens := h.physicalTokens()
	if req.ConfirmToken == "" {
		// 1차: 토큰 발급 + 미리보기. 아무것도 실행하지 않는다 (migration 행 0).
		preview := h.migrationPreview(r, req.TargetBuckets)
		tok := tokens.Issue(req.TargetBuckets, "", preview)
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

	// 2차: 토큰 검증 — 조합이 다르거나 만료·재사용이면 422.
	ok, reason := tokens.Consume(req.ConfirmToken, req.TargetBuckets, "")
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

	// 실행 위임 — 같은 실행기(202 + 마이그레이션 ID).
	if h.migrator == nil {
		// 실행기 미설정 — 거짓 성공을 내보내지 않는다 (지시 24 D-6 원칙 유지).
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 통합 실행기를 사용할 수 없습니다."
		problem.Write(w, p)
		return
	}
	// 지시 480: targetBuckets 는 병합할 원본 목록이다. 대상은 넘기지 않는다 —
	// 실행기가 「첫 원본 이름 + -merged」 새 버킷을 대상으로 만든다(명세 §4.7).
	// 전에는 첫 원본을 대상으로 넘겨, 자료가 든 버킷으로는 전환할 수 없었다.
	migID, err := h.migrator.StartPhysicalMigration(r.Context(), req.TargetBuckets, "")
	if err != nil {
		h.log.Error("물리적 통합 시작 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":       migID,
		"migrationId": migID,
		"status":      "pending",
		"mode":        req.Mode,
	})
}

// migrationPreview는 미리보기를 만든다 — 원본 버킷별 노드 수·간선 수, 대상 버킷 이름.
// 조회 실패는 best-effort(0)로 둔다 — 미리보기는 확인용 부가 정보다.
func (h *Handler) migrationPreview(r *http.Request, buckets []string) map[string]any {
	sources := make([]map[string]any, 0, len(buckets))
	for _, bkt := range buckets {
		var name string
		_ = h.pool.QueryRow(r.Context(), "SELECT name FROM bucket WHERE id = $1", bkt).Scan(&name)
		sources = append(sources, map[string]any{
			"bucketId":  bkt,
			"nodeName":  name,
			"nodeCount": h.bucketNodeCount(r, bkt),
		})
	}
	return map[string]any{"sources": sources}
}

// bucketNodeCount는 버킷 스토어의 노드 수다 — 조회 실패면 0 (best-effort).
func (h *Handler) bucketNodeCount(r *http.Request, bucketID string) int64 {
	if h.graphStores == nil {
		return 0
	}
	st, err := h.graphStores.GetStats(r.Context(), bucketID)
	if err != nil {
		return 0
	}
	return st.NodeCount
}

// Stats는 워크스페이스 통계를 반환한다 (GET /workspace/stats).
// 버킷 수·스토어 상태·그래프 통계(노드·간선 수)를 반환한다 (지시 17-C).
func (h *Handler) Stats(w http.ResponseWriter, r *http.Request) {
	var bucketCount, activeBucketCount, runningStoreCount, totalStoreCount int

	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*), count(*) FILTER (WHERE state = 'active') FROM bucket").
		Scan(&bucketCount, &activeBucketCount); err != nil {
		h.log.Error("버킷 수 조회 실패 (통계)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*), count(*) FILTER (WHERE state = 'running') FROM bucket_store").
		Scan(&totalStoreCount, &runningStoreCount); err != nil {
		h.log.Error("스토어 수 조회 실패 (통계)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 그래프 통계 — 활성 버킷의 노드·간선 수 합계 (지시 17-C)
	var totalNodes, totalEdges int64
	var availableStoreCount int
	if h.graphStores != nil {
		rows, err := h.pool.Query(r.Context(),
			"SELECT id FROM bucket WHERE state = 'active'")
		if err == nil {
			bucketIDs := []string{}
			for rows.Next() {
				var id string
				if err := rows.Scan(&id); err == nil {
					bucketIDs = append(bucketIDs, id)
				}
			}
			rows.Close()

			for _, bucketID := range bucketIDs {
				st, err := h.graphStores.GetStats(r.Context(), bucketID)
				if err == nil {
					totalNodes += st.NodeCount
					totalEdges += st.RelCount
					availableStoreCount++
				}
			}
		}
	}

	// 최근 인제스트 완료 시각 (지시 129 D-115) — 목업 하단 상태 바의 '마지막 인제스트' 자리.
	// 전 버킷을 한 번에 모은 조회 하나다 (버킷마다 따로 조회하지 않는다).
	// 아직 끝나지 않은 잡(대기·실행 중)은 finished_at 이 비어 있어서 저절로 빠지고,
	// 끝난 잡이 하나도 없으면 칸을 싣지 않는다 — 빈 값으로 없음을 속이지 않는다.
	resp := map[string]any{
		"buckets": map[string]any{
			"total":  bucketCount,
			"active": activeBucketCount,
		},
		"stores": map[string]any{
			"total":     totalStoreCount,
			"running":   runningStoreCount,
			"available": availableStoreCount,
		},
		"graph": map[string]any{
			"nodeCount": totalNodes,
			"edgeCount": totalEdges,
		},
	}

	var lastFinished *time.Time
	if err := h.pool.QueryRow(r.Context(),
		"SELECT max(finished_at) FROM ingest_job").Scan(&lastFinished); err != nil {
		// 조회 실패는 통계를 무너뜨리지 않는다 — 선택 칸이 없으면 싣지 않기만 한다.
		h.log.Warn("최근 인제스트 시각 조회 실패 (통계) — 이 칸은 싣지 않는다")
	}
	if lastFinished != nil {
		resp["ingest"] = map[string]any{
			"lastFinishedAt": apitime.Format(*lastFinished),
		}
	}

	_ = json.NewEncoder(w).Encode(resp)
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

// physicalTokens는 확인 토큰 저장소를 반환한다.
// 마이그레이션 핸들러가 주입한 공용 저장소가 있으면 그것, 없으면 자체 저장소.
// 지시 32 D-22: PUT /workspace/integration-mode 의 physical은
// POST /migration/physical과 같은 토큰 저장소를 쓴다.
func (h *Handler) physicalTokens() *conftoken.Store {
	if h.migrator != nil {
		if s := h.migrator.PhysicalTokens(); s != nil {
			return s
		}
	}
	h.tokenMu.Lock()
	defer h.tokenMu.Unlock()
	if h.fallbackTokens == nil {
		h.fallbackTokens = conftoken.New()
	}
	return h.fallbackTokens
}

// IssueConfirmToken은 물리적 통합 확인 토큰을 발급한다 (화면 연동용 — 호환 유지).
func (h *Handler) IssueConfirmToken() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)
	h.legacyMu.Lock()
	h.legacyTokens[token] = "physical"
	h.legacyMu.Unlock()
	return token
}

type updateWorkspaceRequest struct {
	Name *string `json:"name"`
}

// Update는 워크스페이스 설정을 변경한다 (PATCH /workspace).
// 현재 변경 가능 항목은 이름뿐이다 — 통합 모드는 전용 엔드포인트(R-INT-1/2).
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	var req updateWorkspaceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "이름은 비어 있을 수 없습니다."
			problem.Write(w, p)
			return
		}
		tag, err := h.pool.Exec(r.Context(),
			"UPDATE workspace SET name = $1, updated_at = now()", name)
		if err != nil {
			h.log.Error("워크스페이스 이름 변경 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if tag.RowsAffected() == 0 {
			problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
			return
		}
	}

	// 변경 후 현재 상태 반환
	var id, currentName, mode string
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, name, integration_mode::text FROM workspace
		 ORDER BY created_at ASC LIMIT 1`).
		Scan(&id, &currentName, &mode)
	if err != nil {
		h.log.Error("워크스페이스 조회 실패 (변경 후)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(workspaceResponse{
		ID:              id,
		Name:            currentName,
		IntegrationMode: mode,
	})
}
