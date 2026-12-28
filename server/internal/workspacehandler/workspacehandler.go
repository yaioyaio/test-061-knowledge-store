// Package workspacehandler는 워크스페이스 엔드포인트를 구현한다.
// 규격: API 명세 §4.1 — 워크스페이스 조회·통합 모드·통계.
// 통합 모드는 논리적 기본 (R-INT-2), 물리적은 확인 토큰 필요.
package workspacehandler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 워크스페이스 요청을 처리한다.
type Handler struct {
	pool        *pgxpool.Pool
	log         *logging.Logger
	graphStores GraphStore
	// ConfirmTokens는 물리적 통합 확인 토큰 발급소 — 서버 메모리 유지.
	mu     sync.Mutex
	tokens map[string]string
}

// GraphStore는 그래프 통계 조회 인터페이스다.
type GraphStore interface {
	GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error)
}

// New는 워크스페이스 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{
		pool:        pool,
		log:         log,
		graphStores: graphStores,
		tokens:      map[string]string{},
	}
}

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

	// 물리적 통합은 확인 토큰 필수 (R-INT-2)
	if req.Mode == "physical" && req.ConfirmToken == "" {
		p := problem.New(problem.CodePhysicalIntegrationForbidden, http.StatusUnprocessableEntity)
		p.Detail = "물리적 통합은 확인 토큰이 필요합니다."
		problem.Write(w, p)
		return
	}

	// 지시 24 B4·D-6: 물리적 통합(병합)은 실제 실행기가 없으므로 501
	// 논리적 복원은 후속 구현 — 여기서는 물리적 통합만 차단
	if req.Mode == "physical" {
		p := problem.New(problem.CodeNotImplemented, http.StatusNotImplemented)
		p.Detail = "아직 구현되지 않은 기능입니다."
		problem.Write(w, p)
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

	_ = json.NewEncoder(w).Encode(map[string]any{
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
	})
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

// IssueConfirmToken은 물리적 통합 확인 토큰을 발급한다 (화면 연동용).
func (h *Handler) IssueConfirmToken() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)
	h.mu.Lock()
	h.tokens[token] = "physical"
	h.mu.Unlock()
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
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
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
