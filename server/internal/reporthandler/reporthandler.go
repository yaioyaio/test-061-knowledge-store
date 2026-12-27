// Package reporthandler는 그래프 리포트 엔드포인트를 구현한다.
// 규격: API 명세 §4.4 — 그래프 리포트 데이터 (R-VIS-5, 부록 C N18 선택).
// 핵심 개념·서브시스템·놀라운 연결·추천 질문 대시보드 — 현재는 그래프 통계 기반 파생 데이터.
package reporthandler

import (
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 리포트 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
}

// New는 리포트 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

type reportResponse struct {
	KeyConcepts   []string `json:"keyConcepts"`   // 핵심 개념 (고신뢰 노드 상위로부터)
	Subsystems    []string `json:"subsystems"`    // 서브시스템 (커뮤니티 — 현재는 빈 배열)
	SurprisingLinks []string `json:"surprisingLinks"` // 놀라운 연결 (후속)
	Questions     []string `json:"questions"`     // 추천 질문 (후속)
	Meta          map[string]any `json:"meta"`
}

// Report는 그래프 리포트 데이터를 반환한다 (GET /graph/report — R-VIS-5).
// 현재는 통계 기반 최소 구현 — 핵심 개념·서브시스템·놀라운 연결·추천 질문 파생은 후속.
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

	// 핵심 개념 — 상위 신뢰도 버킷 이름 (임시, 그래프 노드 연동 후속)
	keyConcepts := []string{}
	subsystems := []string{}
	surprisingLinks := []string{}
	questions := []string{}

	_ = json.NewEncoder(w).Encode(reportResponse{
		KeyConcepts:    keyConcepts,
		Subsystems:     subsystems,
		SurprisingLinks: surprisingLinks,
		Questions:      questions,
		Meta: map[string]any{
			"bucketCount": bucketCount,
			"wikiCount":   wikiCount,
			"note":        "핵심 개념·서브시스템 파생은 그래프 연동 후속",
		},
	})
}