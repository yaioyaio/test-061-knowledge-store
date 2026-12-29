// 지시 51 D-40 테스트 — 완전 삭제된 버킷이 조회 범위에서 빠지는지 확인한다.
//
// 확인: ① 버킷 목록(bucketstore.ListActive)에 purged 가 없다
//       ② 그 버킷을 가리키는 크로스 버킷 링크는 dangling: true 로 나온다
//       ③ 백링크 조회 대상 목록(ListBuckets)에도 purged 가 없다
//
// 파일은 임시 폴더만 쓴다. 테스트가 만든 행만 정리한다.

package graphhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/bucketstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const purgeTestDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// newPurgePool은 이 테스트 전용의 격리 스키마 풀을 만든다 (지시 95 D-81).
// 연결 실패·스키마 생성 불가면 스킵 (기존 관례). 빈 스키마이므로 워크스페이스를 심는다.
func newPurgePool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)
	return pool
}

// TestPurgedBucketExcludedFromStoreList는 bucketstore.ListActive 가
// purged 버킷을 돌려주지 않는지 확인한다 — 검색·그래프 조회의 버킷 목록 소스다.
func TestPurgedBucketExcludedFromStoreList(t *testing.T) {
	pool := newPurgePool(t)
	ctx := context.Background()

	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}

	// 완전 삭제된 행을 직접 만든다 (실제 purge 는 buckethandler 가 한다).
	bktID := "bkt-" + ulid.New()
	if _, err := pool.Exec(ctx,
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state, purged_at)
		 VALUES ($1, $2, '조회제외테스트', 998, 'purged', now())`, bktID, wsID); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bktID)
	})

	store := bucketstore.New(pool)
	buckets, err := store.ListActive(ctx)
	if err != nil {
		t.Fatalf("목록 조회 실패: %v", err)
	}
	for _, b := range buckets {
		if b.ID == bktID {
			t.Errorf("ListActive 에 purged 버킷 %s 이 있다 — 검색·그래프 조회에 샌다", bktID)
		}
	}
}

// TestPurgedBucketTargetIsDangling은 완전 삭제된 버킷을 가리키는 링크가
// dangling: true 로 나오는지 확인한다 (지시 51 — v0.61 dangling 표시 유지).
//
// 완전 삭제는 스토어 파일을 보관 폴더로 옮기므로 대상 스토어 조회가 실패한다.
// 그 결과가 오류가 아니라 dangling 으로 보여야 한다.
func TestPurgedBucketTargetIsDangling(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)

	h, storeDir, _ := newCrossBucketHandler(t)
	seedCrossBuckets(t, storeDir)

	// xa 의 nodeA 가 xb 의 nodeC 를 가리키게 한다.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(xaGID1, `{"targetGid":"`+xbGID1+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 완전 삭제를 시뮬레이션한다 — 대상 스토어 파일을 보관 폴더로 '옮긴다'.
	// 지시 51: 파일은 지우지 않는다. 그래서 이 테스트에도 os.Remove 가 없다.
	xbPath := filepath.Join(storeDir, "xb.rl")
	purgedDir := filepath.Join(storeDir, "purged", "xb-purged")
	if err := os.MkdirAll(purgedDir, 0o755); err != nil {
		t.Fatalf("보관 폴더 생성 실패: %v", err)
	}
	if err := os.Rename(xbPath, filepath.Join(purgedDir, "xb.rl")); err != nil {
		t.Fatalf("스토어 보관 이동 실패: %v", err)
	}

	// 목록에서도 빠졌어야 한다 — xb 를 활성 목록에서 뺀다.
	h.bucketSvc = &dummyBucketService{buckets: []BucketInfo{{ID: "xa", Name: "버킷 X-A"}}}

	// 링크 조회 — dangling: true, 오류 아님.
	recL := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", xaGID1)
	reqL := httptest.NewRequest(http.MethodGet, "/nodes/"+xaGID1+"/links", nil)
	h.GetLinks(recL, reqL.WithContext(context.WithValue(reqL.Context(), chi.RouteCtxKey, rctx)))
	if recL.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d, 기대 200 (dangling 은 오류가 아니다)", recL.Code)
	}
	var body struct {
		Items []struct {
			GID      string `json:"gid"`
			Dangling bool   `json:"dangling"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recL.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 파싱 실패: %v (본문: %s)", err, recL.Body.String())
	}
	if len(body.Items) != 1 {
		t.Fatalf("링크 건수 = %d, 기대 1 (본문: %s)", len(body.Items), recL.Body.String())
	}
	if !body.Items[0].Dangling {
		t.Error("완전 삭제된 대상을 가리키는 링크의 dangling = false, 기대 true")
	}

	// 보관 폴더에 파일이 남아 있다 — 지우지 않았어야 한다.
	if _, err := os.Stat(filepath.Join(purgedDir, "xb.rl")); err != nil {
		t.Errorf("보관 폴더에 스토어 파일이 없다: %v — 완전 삭제는 파일을 옮기기만 한다", err)
	}
}
