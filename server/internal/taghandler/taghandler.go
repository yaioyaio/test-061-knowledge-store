// Package taghandler는 태그 엔드포인트를 구현한다.
// 규격: API 명세 §4.9 — 태그 정의 CRUD + 일괄 부여/해제 + 재계산.
// 태그 정의는 버킷 아카이브와 무관하게 보존된다 (R-TAG-3).
package taghandler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/tagrule"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// Handler는 태그 요청을 처리한다.
type Handler struct {
	pool      *pgxpool.Pool
	log       *logging.Logger
	graph     GraphStore // 그래프 노드 조회 (지시 28) — nil이면 재계산 안 함
	recalcReq RecalcReq  // 규칙 변경 뒤 재계산 요청 (지시 30 D-18) — nil이면 요청 안 함
}

// GraphStore는 태그 재계산에 필요한 그래프 조회 인터페이스다.
// 구현체: graphstore.StoreManager.
type GraphStore interface {
	QueryNodesForTagging(ctx context.Context, bucketID string) ([]graphstore.NodeResult, error)
}

// RecalcReq는 태그 재계산 요청 인터페이스다. 구현체: tagtrigger.Trigger.
type RecalcReq interface {
	Request()
}

// New는 태그 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log}
}

// SetGraphStore는 그래프 스토어를 주입한다 (지시 28 재계산용).
func (h *Handler) SetGraphStore(g GraphStore) {
	h.graph = g
}

// SetRecalcRequester는 재계산 요청기를 주입한다 (지시 30 — 규칙 변경 뒤 재계산).
func (h *Handler) SetRecalcRequester(r RecalcReq) {
	h.recalcReq = r
}

type tagResponse struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Color       *string `json:"color,omitempty"`
	Description *string `json:"description,omitempty"`
	UsageCount  int     `json:"usageCount"`
	// 지시 280 — 수동·자동 부여 건수 (화면 11 태그 관리용). 부여가 없으면 0.
	ManualCount int `json:"manualCount"`
	AutoCount   int `json:"autoCount"`
}

var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// List는 태그 목록을 반환한다 (GET /tags — 사용 수 포함, R-TAG-1).
// 태그 목록의 정렬 열은 name이고, 결정 키로 식별자를 덧붙인다.
var tagListKeys = []pagination.Key{
	{Column: "name"},
	{Column: "id"},
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, tagListKeys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	where, whereArgs := page.Where()
	rows, err := h.pool.Query(r.Context(),
		`SELECT t.id, t.name, t.color, t.description,
		        (SELECT count(*) FROM tag_assignment a WHERE a.tag_id = t.id)::int,
		        (SELECT count(*) FROM tag_assignment a WHERE a.tag_id = t.id AND a.origin = 'manual')::int,
		        (SELECT count(*) FROM tag_assignment a WHERE a.tag_id = t.id AND a.origin = 'auto')::int
		 FROM tag t WHERE true`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		h.log.Error("태그 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []tagResponse{}
	for rows.Next() {
		var t tagResponse
		if err := rows.Scan(&t.ID, &t.Name, &t.Color, &t.Description, &t.UsageCount, &t.ManualCount, &t.AutoCount); err != nil {
			h.log.Error("태그 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, t)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("태그 행 반복 실패", err)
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
		last := items[len(items)-1]
		next = pagination.CursorOf(tagListKeys,
			[]string{last.Name, last.ID}, []bool{false, false})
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

type createRequest struct {
	Name        string  `json:"name"`
	Color       *string `json:"color"`
	Description *string `json:"description"`
}

// Create는 태그를 정의한다 (POST /tags — R-TAG-1).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if req.Name == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Color != nil && !colorPattern.MatchString(*req.Color) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	id, err := newTagID()
	if err != nil {
		h.log.Error("태그 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO tag (id, name, color, description) VALUES ($1, $2, $3, $4)`,
		id, req.Name, req.Color, req.Description)
	if err != nil {
		h.log.Error("태그 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(tagResponse{
		ID:          id,
		Name:        req.Name,
		Color:       req.Color,
		Description: req.Description,
	})
}

// Update는 태그의 이름·색을 변경한다 (PATCH /tags/{tagId}).
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	tagID := chi.URLParam(r, "tagId")

	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Color != nil && !colorPattern.MatchString(*req.Color) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE tag SET name = COALESCE(NULLIF($1, ''), name),
		        color = COALESCE($2, color),
		        description = COALESCE($3, description),
		        updated_at = now()
		 WHERE id = $4`,
		req.Name, req.Color, req.Description, tagID)
	if err != nil {
		h.log.Error("태그 수정 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// Delete는 태그를 삭제한다 (DELETE /tags/{tagId}) — 노드 부여는 CASCADE로 해제 (R-TAG-3).
// 지시 90 D-76: 멱등 — 없는 태그도 204를 낸다 (명세 §2.5).
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	tagID := chi.URLParam(r, "tagId")

	tag, err := h.pool.Exec(r.Context(),
		"DELETE FROM tag WHERE id = $1", tagID)
	if err != nil {
		h.log.Error("태그 삭제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	// 지시 90 D-76: RowsAffected가 0이어도(없거나 이미 삭제됨) 204를 낸다.
	_ = tag

	w.WriteHeader(http.StatusNoContent)
}

// ── 일괄 부여·해제 (R-TAG-5) ────────────────────────────────────────

type bulkRequest struct {
	Action     string   `json:"action"` // assign | unassign
	TagID      string   `json:"tagId"`
	TargetGids []string `json:"targetGids"`
}

// Bulk는 태그를 일괄 부여·해제한다 (POST /tags/bulk — R-TAG-5).
// 대상 수를 먼저 반환하는 ?dryRun=true 지원. 되돌리기는 batch로 기록.
func (h *Handler) Bulk(w http.ResponseWriter, r *http.Request) {
	dryRun := r.URL.Query().Get("dryRun") == "true"

	var req bulkRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if req.Action != "assign" && req.Action != "unassign" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Action == "assign" && req.TagID == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if len(req.TargetGids) == 0 {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 대상 수 확인 — 실제 부여 가능한 대상 (태그 존재 확인)
	if req.Action == "assign" {
		var exists bool
		_ = h.pool.QueryRow(r.Context(),
			"SELECT EXISTS(SELECT 1 FROM tag WHERE id = $1)", req.TagID).Scan(&exists)
		if !exists {
			problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
			return
		}
	}

	if dryRun {
		// 대상 수는 필터 대상 전체 — 현재는 요청 GID 수
		_ = json.NewEncoder(w).Encode(map[string]any{
			"dryRun":      true,
			"action":      req.Action,
			"targetCount": len(req.TargetGids),
		})
		return
	}

	// 일괄 작업 기록 (되돌리기용 배치)
	batchID, err := newBulkID()
	if err != nil {
		h.log.Error("일괄 작업 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO tag_bulk_operation (id, action, tag_id, filter, target_count, executed_at)
		 VALUES ($1, $2, $3, $4, $5, now())`,
		batchID, req.Action, nilIfEmpty(req.TagID), req.TargetGids, len(req.TargetGids))
	if err != nil {
		h.log.Error("일괄 작업 기록 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 부여/해제 실행 — tag_assignment에 기록
	affected := 0
	for _, gid := range req.TargetGids {
		if req.Action == "assign" {
			assignID, idErr := newAssignmentID()
			if idErr != nil {
				h.log.Error("부여 ID 생성 실패", idErr)
				continue
			}
			tag, err := h.pool.Exec(r.Context(),
				`INSERT INTO tag_assignment (id, tag_id, target_gid, origin)
				 VALUES ($1, $2, $3, 'manual')
				 ON CONFLICT (tag_id, target_gid) DO NOTHING`,
				assignID, req.TagID, gid)
			if err == nil && tag.RowsAffected() > 0 {
				affected++
			}
		} else {
			tag, err := h.pool.Exec(r.Context(),
				"DELETE FROM tag_assignment WHERE target_gid = $1 AND tag_id = $2",
				gid, req.TagID)
			if err == nil && tag.RowsAffected() > 0 {
				affected++
			}
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"batchId":  batchID,
		"action":   req.Action,
		"affected": affected,
	})
}

// Recalculate는 자동 태그를 재계산한다 (POST /tags/recalculate — R-TAG-2, 지시 28).
// 실제로 수행하고 결과를 반환한다. 표현식이 틀린 규칙은 그 규칙만 error로 표시하고
// 나머지는 계속한다. 응답: { ruleCount, recalculated: true, results: [...] }.
func (h *Handler) Recalculate(w http.ResponseWriter, r *http.Request) {
	results, err := h.RecalculateAll(r.Context())
	if err != nil {
		h.log.Error("태그 재계산 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ruleCount":    len(results),
		"recalculated": true,
		"results":      results,
	})
}

// RecalculateResult는 규칙별 재계산 결과다.
type RecalculateResult struct {
	RuleID        string `json:"ruleId"`
	Matched       int    `json:"matched"`
	Added         int    `json:"added"`
	Removed       int    `json:"removed"`
	SkippedManual int    `json:"skippedManual"`
	Error         string `json:"error,omitempty"`
}

// RecalculateAll은 모든 규칙의 자동 태그를 재계산한다 (지시 28 D-13).
// 켜진 규칙마다 조건에 맞는 노드 집합 M을 구해 auto 부여를 M과 같게 만든다.
// manual 부여는 절대 건드리지 않는다. 꺼진 규칙의 기존 auto 부여는 지운다.
// 규칙 하나는 트랜잭션 하나. 끝나면 last_recalculated_at 갱신.
// 그래프 스토어가 없으면 빈 결과를 반환한다 (조립 전 상태).
func (h *Handler) RecalculateAll(ctx context.Context) ([]RecalculateResult, error) {
	// 규칙 전체 조회 (켜진·꺼진 모두 — 꺼진 것은 auto 부여 제거 대상).
	rows, err := h.pool.Query(ctx,
		`SELECT id, tag_id, expression, enabled FROM tag_rule ORDER BY name`)
	if err != nil {
		return nil, fmt.Errorf("태그 규칙 조회 실패: %w", err)
	}
	defer rows.Close()

	type ruleRow struct {
		ID         string
		TagID      string
		Expression string
		Enabled    bool
	}
	var rules []ruleRow
	for rows.Next() {
		var rl ruleRow
		if err := rows.Scan(&rl.ID, &rl.TagID, &rl.Expression, &rl.Enabled); err != nil {
			return nil, fmt.Errorf("태그 규칙 스캔 실패: %w", err)
		}
		rules = append(rules, rl)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("태그 규칙 행 순회 실패: %w", err)
	}

	// 아카이브되지 않은 버킷 목록.
	buckets, err := h.activeBucketIDs(ctx)
	if err != nil {
		return nil, err
	}

	results := make([]RecalculateResult, 0, len(rules))
	for _, rl := range rules {
		res := RecalculateResult{RuleID: rl.ID}

		if !rl.Enabled {
			// 꺼진 규칙 — 기존 auto 부여 제거.
			removed, err := h.removeAutoAssignments(ctx, rl.ID)
			if err != nil {
				res.Error = err.Error()
			} else {
				res.Removed = removed
			}
			results = append(results, res)
			continue
		}

		// 표현식 파싱 — 틀린 규칙은 그 규칙만 error로 표시하고 나머지는 계속.
		rule, perr := tagrule.Parse(rl.Expression)
		if perr != nil {
			res.Error = perr.Error()
			results = append(results, res)
			continue
		}

		// 버킷별 노드 조회 — 조건에 맞는 집합 M.
		matched, err := h.matchedGIDs(ctx, rule, buckets)
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}
		res.Matched = len(matched)

		// auto 부여를 M과 같게 만들기 — 없는 것은 넣고, M에 없는 기존 auto는 지운다.
		added, removed, skipped, err := h.syncAutoAssignments(ctx, rl.ID, rl.TagID, matched)
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}
		res.Added = added
		res.Removed = removed
		res.SkippedManual = skipped

		// last_recalculated_at 갱신.
		if _, err := h.pool.Exec(ctx,
			`UPDATE tag_rule SET last_recalculated_at = now() WHERE id = $1`, rl.ID); err != nil {
			res.Error = err.Error()
		}
		results = append(results, res)
	}

	return results, nil
}

// activeBucketIDs는 활성 버킷 ID 목록을 반환한다.
// 지시 51 D-40: 'archived' 제외만으로는 완전 삭제(purged)된 버킷이 샌다 —
// 활성만 골라낸다. purged 버킷은 태그 재계산 대상이 아니다.
func (h *Handler) activeBucketIDs(ctx context.Context) ([]string, error) {
	rows, err := h.pool.Query(ctx,
		`SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order`)
	if err != nil {
		return nil, fmt.Errorf("버킷 목록 조회 실패: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("버킷 행 스캔 실패: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// matchedGIDs는 규칙 조건에 맞는 노드의 gid 집합을 반환한다.
func (h *Handler) matchedGIDs(ctx context.Context, rule tagrule.Rule, buckets []string) (map[string]bool, error) {
	set := map[string]bool{}
	if h.graph == nil {
		return set, nil // 그래프 스토어 없으면 빈 집합
	}
	for _, bkt := range buckets {
		nodes, err := h.graph.QueryNodesForTagging(ctx, bkt)
		if err != nil {
			// 스토어 없음·Busy는 건너뜀 (해당 버킷만).
			continue
		}
		for _, n := range nodes {
			if rule.Match(tagrule.Node{Kind: n.Type, ConfidenceTag: n.ConfidenceTag, Source: n.Source}) {
				set[n.GID] = true
			}
		}
	}
	return set, nil
}

// syncAutoAssignments는 규칙의 auto 부여를 matched와 같게 만든다.
// 반환: 추가 수, 제거 수, 건너뛴 수(manual 충돌).
// 트랜잭션: 규칙 하나는 트랜잭션 하나 (지시 28 D-13).
func (h *Handler) syncAutoAssignments(ctx context.Context, ruleID, tagID string, matched map[string]bool) (added, removed, skipped int, err error) {
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("트랜잭션 시작 실패: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 기존 auto 부여 조회 (이 규칙의 것).
	existing := map[string]bool{}
	rows, err := tx.Query(ctx,
		`SELECT target_gid FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'`, ruleID)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("기존 auto 부여 조회 실패: %w", err)
	}
	for rows.Next() {
		var gid string
		if err := rows.Scan(&gid); err != nil {
			rows.Close()
			return 0, 0, 0, fmt.Errorf("기존 auto 부여 스캔 실패: %w", err)
		}
		existing[gid] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, 0, 0, fmt.Errorf("기존 auto 부여 순회 실패: %w", err)
	}

	// M에 없는 기존 auto 부여 제거.
	for gid := range existing {
		if matched[gid] {
			continue
		}
		tag, err := tx.Exec(ctx,
			`DELETE FROM tag_assignment WHERE rule_id = $1 AND target_gid = $2 AND origin = 'auto'`, ruleID, gid)
		if err != nil {
			return 0, 0, 0, fmt.Errorf("auto 부여 제거 실패: %w", err)
		}
		if tag.RowsAffected() > 0 {
			removed++
		}
	}

	// M에 있고 없는 것 추가. 같은 (tag, gid)에 manual이 있으면 넣지 않는다.
	for gid := range matched {
		if existing[gid] {
			continue
		}
		// manual 충돌 확인.
		var manualCount int
		err := tx.QueryRow(ctx,
			`SELECT count(*) FROM tag_assignment WHERE tag_id = $1 AND target_gid = $2 AND origin = 'manual'`,
			tagID, gid).Scan(&manualCount)
		if err != nil {
			return 0, 0, 0, fmt.Errorf("manual 충돌 확인 실패: %w", err)
		}
		if manualCount > 0 {
			skipped++
			continue
		}
		_, err = tx.Exec(ctx,
			`INSERT INTO tag_assignment (id, tag_id, target_gid, origin, rule_id)
			 VALUES ($1, $2, $3, 'auto', $4)`,
			"tga-"+ulid.New(), tagID, gid, ruleID)
		if err != nil {
			return 0, 0, 0, fmt.Errorf("auto 부여 추가 실패: %w", err)
		}
		added++
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, 0, 0, fmt.Errorf("트랜잭션 커밋 실패: %w", err)
	}
	return added, removed, skipped, nil
}

// removeAutoAssignments는 규칙의 모든 auto 부여를 제거한다 (꺼진 규칙용).
func (h *Handler) removeAutoAssignments(ctx context.Context, ruleID string) (int, error) {
	tag, err := h.pool.Exec(ctx,
		`DELETE FROM tag_assignment WHERE rule_id = $1 AND origin = 'auto'`, ruleID)
	if err != nil {
		return 0, fmt.Errorf("auto 부여 제거 실패: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// Compile-time assertion: Handler가 인터페이스를 만족하는지 (테스트에서 사용).
var _ interface {
	RecalculateAll(ctx context.Context) ([]RecalculateResult, error)
} = (*Handler)(nil)

// 사용되지 않는 import 방지 — errors, strings는 재계산 로직에서 사용된다.
var _ = errors.Is
var _ = strings.TrimSpace

// nilIfEmpty는 빈 문자열을 nil로 변환한다 (배열 파라미터용).
func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// newTagID는 태그 ID를 생성한다 — 스키마 제약: tag- + 크록포드 26자.
func newTagID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "tag-" + string(out), nil
}

// newRuleID는 태그 규칙 ID를 생성한다 — 스키마 제약: trr- + 크록포드 26자.
func newRuleID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "trr-" + string(out), nil
}

// newBulkID는 일괄 작업 ID를 생성한다 — 스키마 제약: tgb- + 크록포드 26자.
func newBulkID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "tgb-" + string(out), nil
}

// newAssignmentID는 태그 부여 ID를 생성한다 — 스키마 제약: tga- + 크록포드 26자.
func newAssignmentID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "tga-" + string(out), nil
}
