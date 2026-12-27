// Package reporthandler는 그래프 리포트 엔드포인트를 구현한다.
// 규격: API 명세 §4.4 — 그래프 리포트 데이터 (R-VIS-5, 부록 C N18 선택).
// 핵심 개념·서브시스템·놀라운 연결·추천 질문 대시보드 — 그래프 노드 기반 파생 데이터.
package reporthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 리포트 요청을 처리한다.
type Handler struct {
	pool        *pgxpool.Pool
	log         *logging.Logger
	graphStores GraphStore
}

// GraphStore는 리포트 파생용 노드 조회 인터페이스다. 구현체: graphstore.StoreManager.
type GraphStore interface {
	Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error)
}

// New는 리포트 핸들러를 생성한다. graphStores는 선택 (nil이면 통계만).
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{pool: pool, log: log, graphStores: graphStores}
}

type reportResponse struct {
	KeyConcepts     []string       `json:"keyConcepts"`     // 핵심 개념 — 고신뢰 노드 라벨 상위
	Subsystems      []string       `json:"subsystems"`      // 서브시스템 — 노드 유형(커뮤니티) 분포
	SurprisingLinks []string       `json:"surprisingLinks"` // 놀라운 연결 — 후속 (LLM 파생)
	Questions       []string       `json:"questions"`       // 추천 질문 — 후속 (LLM 파생)
	Meta            map[string]any `json:"meta"`
}

// Report는 그래프 리포트 데이터를 반환한다 (GET /graph/report — R-VIS-5).
// 핵심 개념: 신뢰도 높은 노드 라벨. 서브시스템: 노드 유형 분포.
// 놀라운 연결·추천 질문은 LLM 파생 후속.
func (h *Handler) Report(w http.ResponseWriter, r *http.Request) {
	// 통계를 위해 버킷 수와 페이지 수 조회
	var bucketCount, wikiCount int
	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*) FROM bucket WHERE state = 'active'").Scan(&bucketCount); err != nil {
		h.log.Error("버킷 수 조회 실패 (리포트)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*) FROM wiki_page").Scan(&wikiCount); err != nil {
		h.log.Error("위키 페이지 수 조회 실패 (리포트)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	keyConcepts := []string{}
	subsystems := []string{}
	surprisingLinks := []string{}
	questions := []string{}
	nodeTotal := 0

	// 그래프 파생 — 활성 버킷의 노드 조회
	if h.graphStores != nil {
		rows, err := h.pool.Query(r.Context(),
			"SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order")
		if err == nil {
			bucketIDs := []string{}
			for rows.Next() {
				var id string
				if err := rows.Scan(&id); err == nil {
					bucketIDs = append(bucketIDs, id)
				}
			}
			rows.Close()

			type conceptCandidate struct {
				label      string
				confidence float64
			}
			candidates := []conceptCandidate{}
			typeCounts := map[string]int{}

			for _, bucketID := range bucketIDs {
				results, err := h.graphStores.Query(r.Context(), bucketID, "all_nodes", map[string]any{
					"confidence": "all",
					"limit":      200,
				})
				if err != nil {
					continue // 빈 스토어는 건너뜀
				}
				nodeTotal += len(results)
				for _, n := range results {
					typeCounts[n.Type]++
					if n.Confidence >= 0.8 && n.Label != "" {
						candidates = append(candidates, conceptCandidate{
							label:      n.Label,
							confidence: n.Confidence,
						})
					}
				}
			}

			// 핵심 개념 — 신뢰도 순 상위 10개 (라벨 중복 제거)
			sort.Slice(candidates, func(i, j int) bool {
				return candidates[i].confidence > candidates[j].confidence
			})
			seen := map[string]bool{}
			for _, c := range candidates {
				if seen[c.label] || len(keyConcepts) >= 10 {
					continue
				}
				seen[c.label] = true
				keyConcepts = append(keyConcepts, c.label)
			}

			// 서브시스템 — 유형별 노드 수 내림차순 라벨
			type typeSize struct {
				name string
				size int
			}
			sizes := []typeSize{}
			for name, size := range typeCounts {
				sizes = append(sizes, typeSize{name, size})
			}
			sort.Slice(sizes, func(i, j int) bool {
				if sizes[i].size != sizes[j].size {
					return sizes[i].size > sizes[j].size
				}
				return sizes[i].name < sizes[j].name
			})
			for _, s := range sizes {
				subsystems = append(subsystems, s.name)
			}
		}
	}

	_ = json.NewEncoder(w).Encode(reportResponse{
		KeyConcepts:     keyConcepts,
		Subsystems:      subsystems,
		SurprisingLinks: surprisingLinks,
		Questions:       questions,
		Meta: map[string]any{
			"bucketCount": bucketCount,
			"wikiCount":   wikiCount,
			"nodeTotal":   nodeTotal,
			"note":        "핵심 개념·서브시스템은 그래프 노드 파생. 놀라운 연결·추천 질문은 LLM 파생 후속 (R-VIS-5)",
		},
	})
}
