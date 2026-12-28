// 지시 76 (나) — 백링크 조회 스토어 수(meta.storesQueried)를 격리된 단위 테스트로 검증한다.
//
// 왜 여기에 있는가: 이 값은 '대상 버킷 + 아카이브되지 않은 모든 버킷'(명세 §4.4)이다.
// 통합 테스트(e2e_flow_a 14단계)는 개발 DB를 다른 테스트와 공유하므로 활성 버킷 수를
// 한 시점의 고정값으로 둘 수 없다 — 버킷을 만들고·아카이브하고·복원하는 다른 흐름이
// 끼어들면 수가 흔들린다. 그래서 정확한 개수는 여기서 세고, 통합 테스트는
// '최소 2개'(양쪽 스토어를 봤다)만 본다.
//
// 방식은 같은 패키지의 crossbucket_link_test.go 와 같다 — 가짜 버킷 서비스와
// 임시 폴더 스토어(t.TempDir). 실제 작업 폴더에 쓰지 않는다.
//
// relate 는 이 검증에 필요하다(스토어 조회가 relate CLI로 나간다). 없으면 건너뛰지
// 않고 실패시킨다 — 지시 68 D-54 '대상 없으면 건너뛰는 테스트 금지'와 이 지시의
// 관문(SKIP 0) 때문이다. 같은 패키지의 기존 헬퍼(requireRelate)는 t.Skip 이라
// 쓰지 않고 여기에 실패형 가드를 둔다.
package graphhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 지시 76 테스트용 백링크 응답 본문.
type backlinksCountBody struct {
	Items []struct {
		GID string `json:"gid"`
	} `json:"items"`
	Count int `json:"count"`
	Meta  struct {
		StoresQueried int `json:"storesQueried"`
		FailedStores  int `json:"failedStores"`
		Note          string
	} `json:"meta"`
}

// relateMissing은 relate CLI가 없으면 실패시키고 건너뛰지 않는다.
func relateMissing(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("relate"); err == nil {
		return
	}
	if _, err := os.Stat("/opt/homebrew/bin/relate"); err == nil {
		return
	}
	t.Fatal("relate CLI 없음 — 백링크 스토어 수를 검증할 수 없다 (건너뛰지 않고 실패)")
}

// newBacklinksHandler는 주어진 버킷 목록을 가진 핸들러와 임시 스토어 디렉토리를 만든다.
func newBacklinksHandler(t *testing.T, ids ...string) (*Handler, string) {
	t.Helper()

	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)

	buckets := make([]BucketInfo, 0, len(ids))
	for _, id := range ids {
		buckets = append(buckets, BucketInfo{ID: id, Name: "버킷 " + id})
	}

	h := New(stores, logging.New(), &dummyBucketService{buckets: buckets}, nil)
	return h, storeDir
}

// seedBacklinkStore는 버킷 스토어 파일을 만들고 노드 하나를 심는다.
// 스토어 파일이 있어야 조회가 실패하지 않는다 — 실패는 별도 테스트(3번)에서만 다룬다.
func seedBacklinkStore(t *testing.T, storeDir, bucketID, gid string) {
	t.Helper()

	ctx := context.Background()
	storePath := filepath.Join(storeDir, bucketID+".rl")
	cmd := exec.CommandContext(ctx, "relate", "query",
		"--database", storePath,
		"CREATE (n:Node {gid: '"+gid+"', name: '노드', type: 'Concept', bucketId: '"+bucketID+"'})")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%s 스토어 심기 실패: %v — %s", bucketID, err, out)
	}
}

// callBacklinks는 역링크를 부르고 200 본문을 돌려준다.
func callBacklinks(t *testing.T, h *Handler, gid string) backlinksCountBody {
	t.Helper()

	rec := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/backlinks", nil)
	h.GetBacklinks(rec, req.WithContext(
		context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))

	if rec.Code != http.StatusOK {
		t.Fatalf("역링크 조회 상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
	}

	var body backlinksCountBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("역링크 응답 파싱 실패: %v — 본문: %s", err, rec.Body.String())
	}
	return body
}

// TestBacklinksStoresQueriedCountsActiveBucketsOnce는 활성 버킷 수와 정확히 같은지 본다.
// 대상 노드의 버킷이 활성 목록 안에 있으면 한 번만 세야 한다 (지시 76 (나) 1).
func TestBacklinksStoresQueriedCountsActiveBucketsOnce(t *testing.T) {
	relateMissing(t)

	ids := []string{"bka", "bkb", "bkc", "bkd", "bke"}
	h, storeDir := newBacklinksHandler(t, ids...)

	// 활성 버킷이 5개 — 대상 노드도 그 안(c)에 있다. 전부 스토어를 만들어 실패를 0으로 둔다.
	for _, id := range ids {
		seedBacklinkStore(t, storeDir, id, "ws1:"+id+":node-"+id)
	}

	target := "ws1:bkc:node-bkc"
	body := callBacklinks(t, h, target)

	if body.Meta.StoresQueried != 5 {
		t.Errorf("storesQueried = %d, 기대 5 (활성 버킷 5개 — 대상 버킷을 두 번 세면 안 된다)",
			body.Meta.StoresQueried)
	}
	if body.Meta.FailedStores != 0 {
		t.Errorf("failedStores = %d, 기대 0 (스토어를 모두 만들었음)", body.Meta.FailedStores)
	}
}

// TestBacklinksStoresQueriedIncludesArchivedTarget은 대상 버킷이 활성 목록에 없을 때
// 활성 버킷 수에 1을 더하는지 본다 (명세 §4.4: 대상 버킷 + 아카이브되지 않은 모든 버킷).
// 지시 76 (나) 2 — 활성 3개면 4.
func TestBacklinksStoresQueriedIncludesArchivedTarget(t *testing.T) {
	relateMissing(t)

	// 활성 3개 — 대상 버킷(zed)은 목록에 없다(아카이브됨을 흉내낸다).
	ids := []string{"bka", "bkb", "bkc"}
	h, storeDir := newBacklinksHandler(t, ids...)

	for _, id := range ids {
		seedBacklinkStore(t, storeDir, id, "ws1:"+id+":node-"+id)
	}
	// 대상 버킷의 스토어도 만든다 — 조회 실패가 수를 흐리지 않게 하기 위해서다.
	seedBacklinkStore(t, storeDir, "zed", "ws1:zed:node-zed")

	target := "ws1:zed:node-zed"
	body := callBacklinks(t, h, target)

	if body.Meta.StoresQueried != 4 {
		t.Errorf("storesQueried = %d, 기대 4 (대상 버킷 1 + 활성 3) — 명세 §4.4",
			body.Meta.StoresQueried)
	}
	if body.Meta.FailedStores != 0 {
		t.Errorf("failedStores = %d, 기대 0 (스토어를 모두 만들었음)", body.Meta.FailedStores)
	}
}

// TestBacklinksStoresQueriedWithMissingStoreFiles는 스토어 파일이 없는 버킷이 섞일 때
// 응답이 200이고 실패한 스토어 수를 단언하는지 본다 (지시 76 (나) 3).
//
// 코드가 실제로 내는 값(읽어서 단언): 핸들러는 스토어 조회 오류를 건너뛰고
// 그 수를 failedStores 에 싣는다(graphhandler 872~882행). 스토어 파일이 없으면
// graphstore.statForRead 가 ErrStoreNotFound 를 내므로(90~101행) 그 버킷이 실패로 센다.
// 즉 없는 버킷 수만큼 failedStores 가 크고, 상태 코드는 200 이다.
func TestBacklinksStoresQueriedWithMissingStoreFiles(t *testing.T) {
	relateMissing(t)

	ids := []string{"bka", "bkb", "bkc"}
	h, storeDir := newBacklinksHandler(t, ids...)

	// 첫 번째만 스토어를 만든다 — 나머지 두 개는 파일이 없다.
	seedBacklinkStore(t, storeDir, "bka", "ws1:bka:node-bka")

	target := "ws1:bka:node-bka"
	body := callBacklinks(t, h, target)

	// 조회 대상 수는 파일 유무와 무관하게 버킷 수다 — 실패는 별도 칸으로 알린다.
	if body.Meta.StoresQueried != 3 {
		t.Errorf("storesQueried = %d, 기대 3 (활성 3개, 대상은 그 안)", body.Meta.StoresQueried)
	}
	// 없는 스토어 두 개가 실패로 센다 — 코드가 내는 값(graphhandler 877행).
	if body.Meta.FailedStores != 2 {
		t.Errorf("failedStores = %d, 기대 2 (스토어 파일 없는 버킷 2개)", body.Meta.FailedStores)
	}
}
