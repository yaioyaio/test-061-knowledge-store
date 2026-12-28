// reviewstore 패키지 통합 테스트 — 로컬 PostgreSQL 5433 사용.
// 실행 조건: DATABASE_URL 환경변수 (기본: postgres://yaio@127.0.0.1:5433/knowledge_studio).
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.
// 기대값은 API 명세 §4.6 / 스키마 열거형(review_state, confidence_tag) 기준이다.

package reviewstore

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// setup은 테스트용 풀과 정리 콜백을 반환한다. 연결 불가 시에만 스킵.
func setup(t *testing.T) (*Store, *pgxpool.Pool) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	store := New(pool)
	return store, pool
}

// seedBucket은 테스트용 활성 버킷을 만들고 정리를 등록한다.
func seedBucket(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()

	ctx := context.Background()
	var wsID string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID)
	if err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	bktID := "bkt-" + ulid.New()
	// 이름은 버킷 ID 전체를 쓴다 — bktID[4:12]는 밀리초 타임스탬프 구간이라
	// 같은 밀리초의 버킷들과 이름이 겹쳐 활성 이름 유일 제약에 충돌한다.
	name := "검수테스트-" + bktID // 활성 이름 유일 제약 회피
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, $3, 900)",
		bktID, wsID, name)
	if err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})
	return bktID
}

// seedReviewItem은 테스트용 검수 항목을 만들고gid를 반환한다.
// 상태 열거형: review_state = ('pending','approved','rejected') — 스키마.
// withConfidence=false면 confidence_at_submit을 NULL로 둔다 (스키마상 허용: 열 정의가 NULL 가능).
func seedReviewItem(t *testing.T, pool *pgxpool.Pool, bucketID, state string, withConfidence ...bool) string {
	t.Helper()

	ctx := context.Background()
	id := "rev-" + ulid.New()
	gid := "ws01:" + bucketID + ":concept-test"
	conf := true
	if len(withConfidence) > 0 {
		conf = withConfidence[0]
	}
	var err error
	switch {
	case state == "pending" && conf:
		_, err = pool.Exec(ctx,
			"INSERT INTO review_item (id, bucket_id, target_gid, target_kind, state, confidence_at_submit) "+
				"VALUES ($1, $2, $3, 'node', 'pending', 0.35)",
			id, bucketID, gid)
	case state == "pending":
		_, err = pool.Exec(ctx,
			"INSERT INTO review_item (id, bucket_id, target_gid, target_kind, state) "+
				"VALUES ($1, $2, $3, 'node', 'pending')",
			id, bucketID, gid)
	default:
		_, err = pool.Exec(ctx,
			"INSERT INTO review_item (id, bucket_id, target_gid, target_kind, state, decided_at) "+
				"VALUES ($1, $2, $3, 'node', $4::review_state, now())",
			id, bucketID, gid, state)
	}
	if err != nil {
		t.Fatalf("테스트 검수 항목 생성 실패: %v", err)
	}
	return gid
}

// TestListPending은 대기 항목만 반환하는지 확인한다 (스키마 review_state='pending').
func TestListPending(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	gidPending := seedReviewItem(t, pool, bktID, "pending")
	_ = seedReviewItem(t, pool, bktID, "approved") // 목록에 나오면 안 됨

	items, err := store.List(ctx, bktID, 50)
	if err != nil {
		t.Fatalf("List 실패: %v", err)
	}

	found := false
	for _, it := range items {
		if it.BucketID != bktID {
			continue
		}
		if it.State != "pending" {
			t.Errorf("대기 아닌 항목이 목록에 포함됨: state=%s", it.State)
		}
		if it.TargetGID == gidPending {
			found = true
		}
	}
	if !found {
		t.Errorf("생성한 대기 항목이 목록에 없음: %s", gidPending)
	}
}

// TestListWithNullConfidence는 제출 시점 신뢰도가 NULL인 항목의 목록 조회를 검증한다.
// 스키마: review_item.confidence_at_submit은 NULL 가능 (CHECK가 "IS NULL OR 범위").
// 결함: Item.ConfidenceAtSubmit이 *float64가 아니라 NULL 스캔 시 실패한다.
// 이 테스트는 결함을 드러낸다 — 수정 전 FAIL이 정상이며, 결함 수정 커밋에서 통과한다.
func TestListWithNullConfidence(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	_ = seedReviewItem(t, pool, bktID, "pending", false) // 신뢰도 NULL

	items, err := store.List(ctx, bktID, 50)
	if err != nil {
		t.Fatalf("신뢰도 NULL 행에서 List 실패 (결함): %v", err)
	}
	for _, it := range items {
		if it.BucketID == bktID && it.State != "pending" {
			t.Errorf("대기 아닌 항목이 목록에 포함됨: state=%s", it.State)
		}
	}
}

// TestApproveSetsApprovedState는 승인 시 DB에 'approved'가 기록되는지 재조회로 확인한다.
// 열거형: review_state = ('pending','approved','rejected') — 스키마 §8.
// 응답 규격: API 명세 §4.6 — 승인 → EXTRACTED 승격 (F6).
func TestApproveSetsApprovedState(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	gid := seedReviewItem(t, pool, bktID, "pending")

	tag, conf, err := store.Approve(ctx, gid, nil)
	if err != nil {
		t.Fatalf("Approve 실패: %v", err)
	}
	if tag != "EXTRACTED" {
		t.Errorf("승격 태그 = %s, 기대 EXTRACTED (명세 §4.6)", tag)
	}
	if conf != 1.0 {
		t.Errorf("신뢰도 = %v, 기대 1.0 (명세 §4.6 예시)", conf)
	}

	// 재조회: 상태 + 결정 시각 정합성 (스키마 review_item_decision_coherent)
	var state string
	var decidedAt *string
	err = pool.QueryRow(ctx,
		"SELECT state::text, decided_at::text FROM review_item WHERE target_gid = $1", gid).
		Scan(&state, &decidedAt)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "approved" {
		t.Errorf("DB 상태 = %s, 기대 approved", state)
	}
	if decidedAt == nil || *decidedAt == "" {
		t.Error("승인 항목의 decided_at이 비어 있음 (스키마 결정 정합성 제약 위반)")
	}
}

// TestApproveNotFound는 없는 항목 승인이 ErrNotFound인지 확인한다.
func TestApproveNotFound(t *testing.T) {
	store, _ := setup(t)
	_, _, err := store.Approve(context.Background(), "ws01:bkt-000000000000000000000000:none", nil)
	if !errors.Is(err, ErrNotFound) {
		t.Errorf("에러 = %v, 기대 ErrNotFound", err)
	}
}

// TestApproveNonPending은 이미 결정된 항목이 ErrAlreadyDecided인지 확인한다.
// 지시 18-2/19: 이미 판정된 항목은 덮어쓰지 않고 ErrAlreadyDecided (핸들러는 409).
func TestApproveNonPending(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	gid := seedReviewItem(t, pool, bktID, "rejected")

	_, _, err := store.Approve(ctx, gid, nil)
	if !errors.Is(err, ErrAlreadyDecided) {
		t.Errorf("기존 거부 항목 재승인 에러 = %v, 기대 ErrAlreadyDecided", err)
	}
}

// TestRejectSetsRejectedState는 거부 시 DB에 'rejected'가 기록되는지 확인한다.
func TestRejectSetsRejectedState(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	gid := seedReviewItem(t, pool, bktID, "pending")

	if err := store.Reject(ctx, gid, nil); err != nil {
		t.Fatalf("Reject 실패: %v", err)
	}

	var state string
	err := pool.QueryRow(ctx,
		"SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "rejected" {
		t.Errorf("DB 상태 = %s, 기대 rejected", state)
	}
}

// TestRejectNotFound는 없는 항목 거부가 ErrNotFound인지 확인한다.
func TestRejectNotFound(t *testing.T) {
	store, _ := setup(t)
	err := store.Reject(context.Background(), "ws01:bkt-000000000000000000000000:none", nil)
	if !errors.Is(err, ErrNotFound) {
		t.Errorf("에러 = %v, 기대 ErrNotFound", err)
	}
}

// TestEditApprovePromotedTag는 수정 승격 시 promoted_tag 열거형 값이 기록되는지 확인한다.
// 열거형: confidence_tag = ('EXTRACTED','INFERRED','AMBIGUOUS') — 스키마.
func TestEditApprovePromotedTag(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bktID := seedBucket(t, pool)
	gid := seedReviewItem(t, pool, bktID, "pending")

	tag, _, err := store.EditApprove(ctx, gid, "INFERRED", 1.0, "테스트 노트", nil)
	if err != nil {
		t.Fatalf("EditApprove 실패: %v", err)
	}
	if tag != "INFERRED" {
		t.Errorf("반환 태그 = %s, 기대 INFERRED", tag)
	}

	var state string
	var promoted string
	err = pool.QueryRow(ctx,
		"SELECT state::text, promoted_tag::text FROM review_item WHERE target_gid = $1", gid).
		Scan(&state, &promoted)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if state != "approved" {
		t.Errorf("DB 상태 = %s, 기대 approved", state)
	}
	if promoted != "INFERRED" {
		t.Errorf("DB 승격 태그 = %s, 기대 INFERRED", promoted)
	}
}

// TestEditApproveInvalidTag는 유효하지 않은 태그가 ErrInvalidTag인지 확인한다.
func TestEditApproveInvalidTag(t *testing.T) {
	store, _ := setup(t)
	_, _, err := store.EditApprove(context.Background(), "ws01:bkt-000000000000000000000000:none",
		"WRONG", 1.0, "", nil)
	if !errors.Is(err, ErrInvalidTag) {
		t.Errorf("에러 = %v, 기대 ErrInvalidTag", err)
	}
}

// TestStatsThreshold는 큐 통계의 임계 필드를 확인한다 (R-NTF-1, 기본 임계 10건).
func TestStatsThreshold(t *testing.T) {
	store, _ := setup(t)
	stats, err := store.Stats(context.Background())
	if err != nil {
		t.Fatalf("Stats 실패: %v", err)
	}
	if stats["threshold"] != 10 {
		t.Errorf("임계 = %v, 기대 10 (R-NTF-1 기본값)", stats["threshold"])
	}
	for _, k := range []string{"pending", "overThreshold"} {
		if _, ok := stats[k]; !ok {
			t.Errorf("통계에 %s 필드 없음", k)
		}
	}
}
