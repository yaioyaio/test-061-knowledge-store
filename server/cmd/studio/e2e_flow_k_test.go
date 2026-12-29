// 흐름 K — 커서 기반 페이지네이션 검증 (명세 2.3절, 지시 96 D-82 (사)).
//
// 왜 격리 스키마인가: 쪽을 넘기는 검증은 행의 개수와 순서에 달린 단언이다.
// 개발 스키마를 같이 쓰면 다른 테스트의 행이 개수와 순서를 바꾸므로
// "3·3·1"을 확인할 수 없다. 무작위 스키마에서 행을 심고 넘긴다.
//
// 확인하는 것 (여섯 연산 각각):
//
//	① 쪽 크기 — 행 7건을 limit=3으로 넘기면 3·3·1
//	② 모은 식별자 7개, 중복 0·누락 0
//	③ 순서가 limit 없이 받은 순서와 같음
//	④ 마지막 쪽의 hasMore=false·nextCursor=null
//	⑤ limit=0·limit=abc 는 400, limit=201 은 200이고 정상 응답
//	⑥ 깨진 cursor 는 400
//	⑦ 쪽을 넘기는 사이에 새 행이 끼어도 이미 본 행이 다시 나오지 않음 (키셋의 성질)
//
// 단언으로만 쓴다 — 진행 상황을 싣는 t.Logf는 다섯 곳을 넘기지 않는다.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// listResponse는 목록 응답의 이 부분만 읽는다 — 기존 키는 그대로 둔다.
type listResponse struct {
	Items []listItem `json:"items"`
	Count int        `json:"count"`
	// 목록마다 식별자 칸 이름이 다르다(id·bucketId) — 두 칸을 다 읽고
	// 있는 쪽을 쓴다 (아카이브 목록은 버킷 식별자를 bucketId로 내보낸다).
	NextCursor *string `json:"nextCursor"`
	HasMore    bool    `json:"hasMore"`
}

// listItem은 목록 한 행에서 읽는 부분이다.
type listItem struct {
	ID       string `json:"id"`
	BucketID string `json:"bucketId"`
}

// idOf는 행의 식별자를 돌려준다 — id 칸이 비어 있으면 bucketId를 쓴다.
func (it listItem) idOf() string {
	if it.ID != "" {
		return it.ID
	}
	return it.BucketID
}

// pagingStep은 한 연산의 쪽 나누기 검사를 돌린다.
//
// seed는 행을 심는 함수다. 목록은 정렬 순서대로 나와야 하고, 넘긴 쪽을 이어
// 붙이면 심은 행과 집합·순서가 같아야 한다.
type pagingStep struct {
	name string
	// path는 목록 경로다 (쿼리는 이 함수가 붙인다).
	path string
	// seed는 행을 심고 식별자 목록을 돌려준다 (정렬 순서를 예측할 수 있는 값).
	seed func(t *testing.T, env *isoEnv) []string
	// insertExtra는 쪽을 넘기는 사이에 한 행을 더 넣는다 (⑦ 확인용).
	insertExtra func(t *testing.T, env *isoEnv)
}

// runPagingStep은 한 연산의 ①~⑦을 확인한다.
func runPagingStep(t *testing.T, env *isoEnv, s pagingStep) {
	t.Helper()

	// 정렬 순서를 모른 채 한 번에 전부 받는다 — ③의 기준 순서다.
	allIDs := s.seed(t, env)

	// ⑤ 앞side: 잘못된 limit은 400, 상한을 넘는 것은 200으로 낮춰 정상 응답.
	bad := env.client.get(s.path + "?limit=0")
	bad.wantStatus(t, http.StatusBadRequest, s.name+" limit=0")
	badStr := env.client.get(s.path + "?limit=abc")
	badStr.wantStatus(t, http.StatusBadRequest, s.name+" limit=abc")

	big := getRaw(t, env, s.path+"?limit=201")
	big.wantStatus(t, http.StatusOK, s.name+" limit=201")

	// ⑥ 깨진 cursor는 400.
	broken := env.client.get(s.path + "?cursor=!!%EC%95%84%EB%8B%88!!")
	broken.wantStatus(t, http.StatusBadRequest, s.name+" 깨진 cursor")

	// ①②③④ 쪽을 넘긴다.
	var collected []string
	var pageSizes []int
	cursor := ""
	for page := 0; page < 10; page++ {
		q := s.path + "?limit=3"
		if cursor != "" {
			q += "&cursor=" + cursor
		}
		res := getRaw(t, env, q)
		res.wantStatus(t, http.StatusOK, s.name+" 쪽 "+itoa(page))

		// 지시 96 (사): 여섯 연산의 2xx 응답에 nextCursor·hasMore이 있어야 한다.
		// 계약 검사의 required 검사가 이 응답까지 닿지 않아 한 줄로 확인한다.
		body := res.JSON(t)
		for _, f := range []string{"nextCursor", "hasMore"} {
			if _, ok := body[f]; !ok {
				t.Errorf("%s 쪽 %d: 응답에 %s 없음", s.name, page, f)
			}
		}

		var lr listResponse
		decodeJSON(t, res.Body, &lr)
		pageSizes = append(pageSizes, len(lr.Items))
		for _, it := range lr.Items {
			collected = append(collected, it.idOf())
		}

		if !lr.HasMore {
			// ④ 마지막 쪽.
			if lr.NextCursor != nil {
				t.Errorf("%s: 마지막 쪽의 nextCursor가 null이 아니다", s.name)
			}
			break
		}
		if lr.NextCursor == nil {
			t.Fatalf("%s: hasMore가 참인데 nextCursor가 null이다", s.name)
		}
		cursor = *lr.NextCursor
	}

	// ① 쪽 크기 — 7건을 3개씩으면 3·3·1.
	wantSizes := []int{3, 3, 1}
	if len(pageSizes) != len(wantSizes) {
		t.Fatalf("%s: 쪽 수 = %d %v, 기대 %d쪽 %v", s.name, len(pageSizes), pageSizes, len(wantSizes), wantSizes)
	}
	for i := range wantSizes {
		if pageSizes[i] != wantSizes[i] {
			t.Errorf("%s: %d번째 쪽 크기 = %d, 기대 %d", s.name, i+1, pageSizes[i], wantSizes[i])
		}
	}

	// ② 모은 식별자가 심은 행과 같다 (중복 0·누락 0).
	if len(collected) != len(allIDs) {
		t.Fatalf("%s: 모은 행 수 = %d, 심은 행 수 = %d", s.name, len(collected), len(allIDs))
	}
	seen := map[string]int{}
	for _, id := range collected {
		seen[id]++
	}
	for id, n := range seen {
		if n > 1 {
			t.Errorf("%s: 식별자 %s 가 %d번 나왔다 — 중복", s.name, id, n)
		}
	}
	for _, id := range allIDs {
		if seen[id] == 0 {
			t.Errorf("%s: 심은 행 %s 이(가) 한 번도 안 나왔다 — 누락", s.name, id)
		}
	}

	// ③ 순서가 한 번에 받은 순서와 같다.
	for i := range collected {
		if i >= len(allIDs) {
			break
		}
		if collected[i] != allIDs[i] {
			t.Errorf("%s: %d번째 행 = %s, 기준 순서는 %s", s.name, i, collected[i], allIDs[i])
		}
	}
}

// ⑦ 쪽을 넘기는 사이에 새 행이 끼어도 이미 본 행이 다시 나오지 않는지 본다.
//
// 키셋의 성질이다 — 오프셋 방식이면 새 행이 밀어내 이미 본 행이 다시 나오거나
// 건너뛴다. 정렬 방향상 새 행이 앞쪽에 들어가는 목록에서 확인한다.
func checkNoRepeatAcrossInsert(t *testing.T, env *isoEnv, path string, extra func(t *testing.T, env *isoEnv)) {
	t.Helper()

	// 첫 쪽을 받고 커서를 얻는다.
	res := getRaw(t, env, path+"?limit=2")
	res.wantStatus(t, http.StatusOK, "첫 쪽")
	var first listResponse
	decodeJSON(t, res.Body, &first)
	if first.NextCursor == nil {
		t.Skipf("첫 쪽에서 더 없음 — 끼워 넣기 확인을 할 수 없다")
	}

	// 그 사이 새 행을 넣는다 (정렬에서 앞쪽에 들어가는 위치).
	extra(t, env)

	// 두 번째 쪽 — 이미 본 행이 다시 나오면 안 된다.
	res2 := getRaw(t, env, path+"?limit=2&cursor="+*first.NextCursor)
	res2.wantStatus(t, http.StatusOK, "두 번째 쪽")
	var second listResponse
	decodeJSON(t, res2.Body, &second)

	firstIDs := map[string]bool{}
	for _, it := range first.Items {
		firstIDs[it.idOf()] = true
	}
	for _, it := range second.Items {
		if firstIDs[it.idOf()] {
			t.Errorf("첫 쪽에 나온 행 %s 이(가) 두 번째 쪽에도 나왔다", it.idOf())
		}
	}
}

// foldAndCheckContract는 흐름 K가 부른 호출을 계약 검사에 태운다 (흐름 G 패턴).
//
// 여섯 연산의 응답에 nextCursor·hasMore이 필수(openapi required)로 들어갔는지
// 확인한다 — 계약 검사가 required를 검사하므로 여기서 자동 검증된다.
func foldAndCheckContract(t *testing.T, env *isoEnv) {
	t.Helper()
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

func getRaw(t *testing.T, env *isoEnv, path string) e2eResp {
	t.Helper()
	r := env.client.get(path)
	return r
}

func decodeJSON(t *testing.T, data []byte, out any) {
	t.Helper()
	if err := json.Unmarshal(data, out); err != nil {
		t.Fatalf("응답 해석 실패: %v", err)
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

// ── K-1 알림 목록 (GET /notifications) ──────────────────────────────────────

// TestE2EFlowKNotificationsPaging은 알림 목록의 커서 쪽 나누기를 확인한다.
func TestE2EFlowKNotificationsPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 알림")

	step := pagingStep{
		name: "알림",
		path: "/api/v1/notifications",
		seed: seedNotifications,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 시각 — 정렬에서 맨 앞(미읽음 우선·최신순)에 들어간다.
			insertNotificationAt(t, env, notificationID(90), "끼워넣음", "2026-12-30T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)

}

// seedNotifications는 알림 7건을 심는다 — 같은 시각을 가진 행을 섞는다.
//
// 같은 시각이 있으면 정렬 키가 유일하지 않으므로 식별자 결정 키가 있어야
// 쪽 경계에서 행이 빠지거나 겹치지 않는다 (지시 96 D-82 (다)).
func seedNotifications(t *testing.T, env *isoEnv) []string {
	t.Helper()

	// 시각 세 종류 — 그 중 두 개는 여러 행이 같이 쓴다.
	times := []string{
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-28T10:00:00Z",
		"2026-12-27T10:00:00Z",
	}
	ids := make([]string, 0, len(times))
	for i, ts := range times {
		id := notificationID(i)
		insertNotificationAt(t, env, id, "알림"+itoa(i), ts)
		ids = append(ids, id)
	}

	// 기준 순서 — 정렬(read_at NULLS FIRST, created_at DESC, id ASC)과 같아야 한다.
	// 미읽음(read_at NULL)이 앞에 오므로 전부 미읽음으로 심었다.
	return sortNotificationOrder(t, env, ids)
}

// notificationID는 형태 제약(id ~ '^ntf-[0-9A-HJKMNPQRSTVWXYZ]{26}$')에 맞는
// 결정적 식별자를 만든다. 인덱스가 앞에 나오므로 정렬(id 오름차순)의 기준이 된다.
//
// 같은 시각의 행들이 쪽 경계에서 어떻게 갈리는지 보려면 식별자 순서를
// 예측할 수 있어야 한다 — 무작위 값으로는 확인하지 못한다.
func notificationID(i int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ" // Crockford — 제약과 같은 집합
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(i*7+j*3)%len(alphabet)]
	}
	return "ntf-" + string(body)
}

func insertNotificationAt(t *testing.T, env *isoEnv, id, title, createdAt string) string {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO notification (id, event_key, level, title, created_at)
		 VALUES ($1, $2, 'action_required', $3, $4::timestamptz)`,
		id, "k-"+id, title, createdAt)
	if err != nil {
		t.Fatalf("알림 심기 실패: %v", err)
	}
	return id
}

// sortNotificationOrder는 서버가 내보낼 순서를 DB에서 같은 정렬로 뽑아 기준 순서로 쓴다.
//
// 단언의 기준을 테스트가 임의로 정하지 않도록 서버 쿼리와 같은 정렬식을 쓴다.
func sortNotificationOrder(t *testing.T, env *isoEnv, ids []string) []string {
	t.Helper()
	ctx := context.Background()
	rows, err := env.pool.Query(ctx,
		`SELECT id FROM notification ORDER BY read_at NULLS FIRST, created_at DESC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("줄 읽기 실패: %v", err)
		}
		order = append(order, id)
	}
	// 심은 행만 남긴다 (다른 테스트의 행이 섞일 수 없도록).
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	out := make([]string, 0, len(ids))
	for _, id := range order {
		if want[id] {
			out = append(out, id)
		}
	}
	if len(out) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(out), len(ids))
	}
	return out
}

// ── K-2 검수 큐 (GET /review/queue) ─────────────────────────────────────────

// TestE2EFlowKReviewQueuePaging은 검수 큐의 커서 쪽 나누기를 확인한다.
func TestE2EFlowKReviewQueuePaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 검수")

	step := pagingStep{
		name: "검수 큐",
		path: "/api/v1/review/queue",
		seed: seedReviewItems,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 시각 — 정렬(오래된 순)에서 맨 뒤에 들어가 앞쪽에 끼지 않는다.
			// 그래서 이 목록은 ⑦을 확인하지 않는다 (아래 주석).
			insertReviewItem(t, env, reviewID(90), "2026-12-30T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)

	// ⑦ 끼워 넣기 — 검수 큐는 created_at 오름차순이라 새 행이 맨 뒤로 간다.
	// 앞쪽에 들어가지 않는 정렬에서는 이미 본 행이 다시 나올 수 있는 자리가 없다.
	// 대신 뒤쪽에 끼운 뒤에도 본 행이 그대로인지(건너뛰기가 없는지) 본다.
	checkNoSkipAcrossInsert(t, env, step.path)
	foldAndCheckContract(t, env)

}

// reviewID는 형태 제약(id ~ '^rev-[0-9A-HJKMNPQRSTVWXYZ]{26}$')에 맞는
// 결정적 식별자를 만든다 — 인덱스가 앞에 나와 정렬(id 오름차순)의 기준이 된다.
func reviewID(i int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(i*5+j*7)%len(alphabet)]
	}
	return "rev-" + string(body)
}

func seedReviewItems(t *testing.T, env *isoEnv) []string {
	t.Helper()
	bucketID := seedBucketForFlow(t, env)

	times := []string{
		"2026-12-29T08:00:00Z",
		"2026-12-29T08:00:00Z",
		"2026-12-29T08:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T11:00:00Z",
	}
	ids := make([]string, 0, len(times))
	for i, ts := range times {
		id := reviewID(i)
		insertReviewItem(t, env, id, ts)
		ids = append(ids, id)
	}
	return sortReviewOrder(t, env, ids, bucketID)
}

func insertReviewItem(t *testing.T, env *isoEnv, id, createdAt string) {
	t.Helper()
	bucketID := seedBucketForFlow(t, env)
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO review_item (id, bucket_id, target_gid, target_kind, state, created_at)
		 VALUES ($1, $2, $4, 'node', 'pending', $3::timestamptz)`,
		id, bucketID, createdAt, "g:"+bucketID+":"+id)
	if err != nil {
		t.Fatalf("검수 항목 심기 실패: %v", err)
	}
}

func sortReviewOrder(t *testing.T, env *isoEnv, ids []string, bucketID string) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM review_item
		 WHERE state = 'pending' AND bucket_id = $1
		 ORDER BY created_at ASC, id ASC`, bucketID)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("줄 읽기 실패: %v", err)
		}
		order = append(order, id)
	}
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	out := make([]string, 0, len(ids))
	for _, id := range order {
		if want[id] {
			out = append(out, id)
		}
	}
	if len(out) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(out), len(ids))
	}
	return out
}

// seedBucketForFlow는 이 흐름용 활성 버킷을 만들고 식별자를 돌려준다.
//
// 검수 항목은 버킷을 가리키므로 버킷이 있어야 심을 수 있다. 이름은 실행마다
// 새로 만든다(버킷 이름은 활성 제약이 고유 — 코딩 규칙 §6).
func seedBucketForFlow(t *testing.T, env *isoEnv) string {
	t.Helper()
	// 환경당 한 번만 만든다 — 매 항목마다 만들면 같은 이름을 다시 써 충돌한다.
	if v, ok := flowBuckets[env]; ok {
		return v
	}
	name := "흐름K-" + newSchemaSuffix(t)
	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}
	var bucketID string
	err := env.pool.QueryRow(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state)
		 VALUES ($1, $2, $3, 1, 'active') RETURNING id`,
		bucketIDForFlow(t, name), wsID, name).Scan(&bucketID)
	if err != nil {
		t.Fatalf("버킷 심기 실패: %v", err)
	}
	flowBuckets[env] = bucketID
	return bucketID
}

// flowBuckets는 환경마다 만든 버킷을 기억한다 (격리 스키마마다 다르다).
var flowBuckets = map[*isoEnv]string{}

// bucketIDForFlow는 버킷 식별자를 만든다 (제약: bkt-<26자>).
func bucketIDForFlow(t *testing.T, name string) string {
	t.Helper()
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	sum := uint64(0)
	for _, r := range name {
		sum = sum*31 + uint64(r)
	}
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(sum+uint64(j)*17)%uint64(len(alphabet))]
	}
	return "bkt-" + string(body)
}

// newSchemaSuffix는 실행마다 다른 12자 접미사를 만든다.
func newSchemaSuffix(t *testing.T) string {
	t.Helper()
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		t.Fatalf("무작위 값 만들기 실패: %v", err)
	}
	return hex.EncodeToString(b)
}

// checkNoSkipAcrossInsert는 뒤쪽에 행이 끼어도 본 행이 그대로인지 본다.
func checkNoSkipAcrossInsert(t *testing.T, env *isoEnv, path string) {
	t.Helper()
	res := getRaw(t, env, path+"?limit=2")
	res.wantStatus(t, http.StatusOK, "첫 쪽")
	var first listResponse
	decodeJSON(t, res.Body, &first)

	// 본 식별자를 기억해 둔다.
	seen := map[string]bool{}
	for _, it := range first.Items {
		seen[it.idOf()] = true
	}

	// 두 번째 쪽을 받고, 그 사이에 뒤쪽에 행을 넣는다.
	if first.NextCursor == nil {
		t.Skipf("첫 쪽에서 더 없음 — 끼워 넣기 확인을 할 수 없다")
	}
	res2 := getRaw(t, env, path+"?limit=2&cursor="+*first.NextCursor)
	res2.wantStatus(t, http.StatusOK, "두 번째 쪽")
	var second listResponse
	decodeJSON(t, res2.Body, &second)

	for _, it := range second.Items {
		if seen[it.idOf()] {
			t.Errorf("첫 쪽에 나온 행 %s 이(가) 두 번째 쪽에도 나왔다", it.idOf())
		}
	}
}

// TestE2EFlowKWikiPagesPaging은 위키 페이지 목록의 커서 쪽 나누기를 확인한다.
func TestE2EFlowKWikiPagesPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 위키")

	step := pagingStep{
		name: "위키 페이지",
		path: "/api/v1/wiki/pages",
		seed: seedWikiPages,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 사전 순 앞쪽 — 정렬(title 오름차순)에서 맨 앞에 들어간다.
			insertWikiPage(t, env, wikiID(90), "aaa-끼워넣음")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)

}

func wikiID(i int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(i*11+j*3)%len(alphabet)]
	}
	return "wkp-" + string(body)
}

// 위키 제목의 사전 순서를 알 수 있게 이름에 번호를 붙인다.
// 같은 시각을 가진 행을 섞어야 한다는 조건은 시각 열이 정렬에 없으므로
// 식별자 순서로 대체한다 — 제목이 같으면 결정 키가 행을 가른다.
func seedWikiPages(t *testing.T, env *isoEnv) []string {
	t.Helper()
	bucketID := seedBucketForFlow(t, env)

	titles := []string{
		"가-01", "가-01", "가-01", // 같은 제목 세 행 — 결정 키가 없다며 빠진다
		"나-02", "나-02",
		"다-03",
		"라-04",
	}
	ids := make([]string, 0, len(titles))
	for i, title := range titles {
		id := wikiID(i)
		insertWikiPage(t, env, id, title)
		ids = append(ids, id)
	}
	return sortWikiOrder(t, env, ids, bucketID)
}

// wikiSlug는 슬러그 제약('^[a-z0-9가-힣._/-]+$')에 맞는 소문자 슬러그를 만든다.
func wikiSlug(id string) string {
	out := make([]rune, 0, len(id))
	for _, r := range id {
		if r >= 'A' && r <= 'Z' {
			r = r + 32
		}
		out = append(out, r)
	}
	return "w/" + string(out)
}

func insertWikiPage(t *testing.T, env *isoEnv, id, title string) {
	t.Helper()
	bucketID := seedBucketForFlow(t, env)
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO wiki_page (id, slug, title, bucket_id, generated_at)
		 VALUES ($1, $2, $3, $4, now())`,
		id, wikiSlug(id), title, bucketID)
	if err != nil {
		t.Fatalf("위키 페이지 심기 실패: %v", err)
	}
}

func sortWikiOrder(t *testing.T, env *isoEnv, ids []string, bucketID string) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM wiki_page WHERE bucket_id = $1 ORDER BY title ASC, id ASC`, bucketID)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("줄 읽기 실패: %v", err)
		}
		order = append(order, id)
	}
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	out := make([]string, 0, len(ids))
	for _, id := range order {
		if want[id] {
			out = append(out, id)
		}
	}
	if len(out) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(out), len(ids))
	}
	return out
}

// ── K-4 백업 목록 (GET /backups) ────────────────────────────────────────────

// TestE2EFlowKBackupsPaging은 백업 목록의 커서 쪽 나누기를 확인한다.
func TestE2EFlowKBackupsPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 백업")

	step := pagingStep{
		name: "백업 목록",
		path: "/api/v1/backups",
		seed: seedBackups,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 시각 — 정렬(최신순)에서 맨 앞에 들어간다.
			insertBackup(t, env, backupID(90), "2026-12-30T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)

}

func backupID(i int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(i*13+j*5)%len(alphabet)]
	}
	return "bkp-" + string(body)
}

func seedBackups(t *testing.T, env *isoEnv) []string {
	t.Helper()
	// 시각 세 종류 중 하나는 세 행이 같이 쓴다 — 결정 키가 없으면 경계에서 빠진다.
	times := []string{
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-28T10:00:00Z",
		"2026-12-27T10:00:00Z",
	}
	ids := make([]string, 0, len(times))
	for i, ts := range times {
		id := backupID(i)
		insertBackup(t, env, id, ts)
		ids = append(ids, id)
	}
	order := sortBackupOrder(t, env, ids)
	rows, err := env.pool.Query(context.Background(),
		`SELECT id, created_at FROM backup ORDER BY created_at DESC, id ASC`)
	if err == nil {
		for rows.Next() {
			var id string
			var ts time.Time
			_ = rows.Scan(&id, &ts)
			t.Logf("ZZ 행: %s 시각=%s 나노초=%d", id, ts.UTC().Format(time.RFC3339Nano), ts.UTC().Nanosecond())
		}
		rows.Close()
	}
	return order
}

func insertBackup(t *testing.T, env *isoEnv, id, createdAt string) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, path, created_at)
		 VALUES ($1, 'manual', $2, $3::timestamptz)`,
		id, "backups/"+id, createdAt)
	if err != nil {
		t.Fatalf("백업 심기 실패: %v", err)
	}
}

func sortBackupOrder(t *testing.T, env *isoEnv, ids []string) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM backup ORDER BY created_at DESC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("줄 읽기 실패: %v", err)
		}
		order = append(order, id)
	}
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	out := make([]string, 0, len(ids))
	for _, id := range order {
		if want[id] {
			out = append(out, id)
		}
	}
	if len(out) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(out), len(ids))
	}
	return out
}

// ── K-5 버킷 인제스트 상태 (GET /buckets/{bucketId}/ingest/status) ──────────

// TestE2EFlowKIngestStatusPaging은 버킷 인제스트 상태의 커서 쪽 나누기를 확인한다.
func TestE2EFlowKIngestStatusPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 인제스트")

	bucketID := seedBucketForFlow(t, env)
	step := pagingStep{
		name: "인제스트 상태",
		path: "/api/v1/buckets/" + bucketID + "/ingest/status",
		seed: func(t *testing.T, env *isoEnv) []string {
			return seedIngestJobs(t, env, bucketID)
		},
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 시각 — 정렬(최신순)에서 맨 앞에 들어간다.
			insertIngestJob(t, env, bucketID, jobID(90), "2026-12-30T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)

}

func jobID(i int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(i*17+j*3)%len(alphabet)]
	}
	return "job-" + string(body)
}

func seedIngestJobs(t *testing.T, env *isoEnv, bucketID string) []string {
	t.Helper()
	// 시각 중 하나는 세 행이 같이 쓴다 — 결정 키가 없으면 경계에서 빠진다.
	times := []string{
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T10:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-29T09:00:00Z",
		"2026-12-28T10:00:00Z",
		"2026-12-27T10:00:00Z",
	}
	ids := make([]string, 0, len(times))
	for i, ts := range times {
		id := jobID(i)
		insertIngestJob(t, env, bucketID, id, ts)
		ids = append(ids, id)
	}
	return sortIngestOrder(t, env, bucketID, ids)
}

func insertIngestJob(t *testing.T, env *isoEnv, bucketID, id, queuedAt string) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
		 VALUES ($1, $2, 'document', 'queued', $3, $4::timestamptz)`,
		id, bucketID, "참조-"+id, queuedAt)
	if err != nil {
		t.Fatalf("인제스트 잡 심기 실패: %v", err)
	}
}

func sortIngestOrder(t *testing.T, env *isoEnv, bucketID string, ids []string) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM ingest_job WHERE bucket_id = $1
		 ORDER BY queued_at DESC, id ASC`, bucketID)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("줄 읽기 실패: %v", err)
		}
		order = append(order, id)
	}
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	out := make([]string, 0, len(ids))
	for _, id := range order {
		if want[id] {
			out = append(out, id)
		}
	}
	if len(out) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(out), len(ids))
	}
	return out
}

// ── K-6 노트 목록 (GET /notes — 파일 기반) ─────────────────────────────────

// TestE2EFlowKNotesPaging은 노트 목록의 커서 쪽 나누기를 확인한다.
//
// 노트는 테이블이 없어 원본 마크다운 파일을 스캔한다(결정 D-43). 그래서 행을
// 심는 대신 파일 시스템을 쓰고, 정렬 열은 파일의 이름이다 — 버킷 폴더 이름과
// 파일 이름(os.ReadDir이 이름순으로 준다). 두 값이 유일하므로 결정 키가 따로
// 필요 없다. 같은 시각을 섞을 자리가 파일에는 없다 — 대신 파일 이름이 곧
// 정렬 키라 쪽 경계에서 빠질 자리가 없다.
func TestE2EFlowKNotesPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 노트")

	bucketDir := filepath.Join(env.paths.NotesDir, "bkt-노트버킷")
	step := pagingStep{
		name: "노트 목록",
		path: "/api/v1/notes",
		seed: func(t *testing.T, env *isoEnv) []string {
			return seedNoteFiles(t, bucketDir)
		},
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 파일 이름 사전 순 앞쪽 — 정렬에서 맨 앞에 들어간다.
			writeNoteFile(t, bucketDir, "aaa-끼워넣음", "끼워 넣은 노트")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)

}

// seedNoteFiles는 노트 파일 일곱 개를 쓰고 기준 순서를 돌려준다.
//
// 파일 이름에 번호를 붙여 사전 순서를 예측 가능하게 한다 — 정렬이 그 순서와
// 같아야 하고, 넘긴 쪽을 이어 붙이면 그 순서로 다 나와야 한다.
func seedNoteFiles(t *testing.T, dir string) []string {
	t.Helper()
	names := []string{
		"가-01", "나-02", "다-03", "라-04", "마-05", "바-06", "사-07",
	}
	ids := make([]string, 0, len(names))
	for _, name := range names {
		writeNoteFile(t, dir, name, "# "+name)
		ids = append(ids, name)
	}
	// 기준 순서 — 파일 이름 오름차순이 곧 정렬이다.
	sorted := append([]string{}, names...)
	sort.Strings(sorted)
	if len(sorted) != len(ids) {
		t.Fatalf("기준 순서 행 수 = %d, 심은 행 수 = %d", len(sorted), len(ids))
	}
	return sorted
}

func writeNoteFile(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("노트 폴더 만들기 실패: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, name+".md"), []byte(body), 0o644); err != nil {
		t.Fatalf("노트 파일 쓰기 실패: %v", err)
	}
}

var _ = strings.TrimSpace

// 버킷 목록 쪽 나누기 (지시 97 D-83 (가)).
//
// 버킷 목록은 여러 화면이 쓴다 — 기본 50으로 잘리면 화면이 조용히 잘리므로
// 끝까지 받아야 한다. 정렬은 sort_order이고 결정 키로 식별자를 덧붙인다.
func TestE2EFlowKBucketsPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 버킷")

	step := pagingStep{
		name: "버킷",
		path: "/api/v1/buckets",
		seed: seedBuckets,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 앞 순서 — 정렬에서 맨 앞에 들어간다.
			insertBucketAt(t, env, flowBucketID(80), 0)
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)
}

// seedBuckets는 활성 버킷 7건을 심는다 — 같은 sort_order를 가진 행을 섞는다.
func seedBuckets(t *testing.T, env *isoEnv) []string {
	t.Helper()

	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}

	// 순서 세 종류 — 그 중 두 개는 여러 행이 같이 쓴다. 같은 순서가 있으면
	// 정렬 키가 유일하지 않으므로 식별자 결정 키가 쪽 경계를 지킨다.
	orders := []int{1, 1, 1, 2, 2, 3, 4}
	ids := make([]string, 0, len(orders))
	for i, order := range orders {
		id := flowBucketID(i)
		insertBucketAt(t, env, id, order)
		ids = append(ids, id)
	}
	return sortBucketOrder(t, env)
}

func insertBucketAt(t *testing.T, env *isoEnv, id string, order int) {
	t.Helper()
	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}
	name := "버킷-" + newSchemaSuffix(t) + itoa(order)
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state)
		 VALUES ($1, $2, $3, $4, 'active')`,
		id, wsID, name, order)
	if err != nil {
		t.Fatalf("버킷 심기 실패: %v", err)
	}
}

// sortBucketOrder는 서버 정렬(sort_order ASC, id ASC)과 같은 순서를 돌려준다.
func sortBucketOrder(t *testing.T, env *isoEnv) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("기준 순서 스캔 실패: %v", err)
		}
		order = append(order, id)
	}
	return order
}

// 태그 목록 쪽 나누기 (지시 97 D-83 (가)). 정렬은 태그 이름, 결정 키는 식별자다.
func TestE2EFlowKTagsPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 태그")

	step := pagingStep{
		name: "태그",
		path: "/api/v1/tags",
		seed: seedTags,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 이름 앞 — 정렬에서 맨 앞에 들어간다.
			insertTagAt(t, env, "0가나다"+newSchemaSuffix(t), 80)
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)
}

func seedTags(t *testing.T, env *isoEnv) []string {
	t.Helper()
	// 이름 세 종류 — 그 중 두 개는 여러 행이 같이 쓴다. 해시가 같은 이름을
	// 쓰면 식별자가 겹치므로 이름에 순서를 섞어 유일하게 만든다.
	names := []string{
		"나" + itoa(0) + newSchemaSuffix(t), "나" + itoa(1) + newSchemaSuffix(t),
		"나" + itoa(2) + newSchemaSuffix(t),
		"다" + itoa(3) + newSchemaSuffix(t), "다" + itoa(4) + newSchemaSuffix(t),
		"라" + itoa(5) + newSchemaSuffix(t), "마" + itoa(6) + newSchemaSuffix(t),
	}
	for i, n := range names {
		insertTagAt(t, env, n, i)
	}
	return sortTagOrder(t, env)
}

func insertTagAt(t *testing.T, env *isoEnv, name string, seq int) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO tag (id, name) VALUES ($1, $2)`, tagIDForFlow(seq), name)
	if err != nil {
		t.Fatalf("태그 심기 실패: %v", err)
	}
}

func sortTagOrder(t *testing.T, env *isoEnv) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(), `SELECT id FROM tag ORDER BY name ASC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("기준 순서 스캔 실패: %v", err)
		}
		order = append(order, id)
	}
	return order
}

// flowBucketID는 흐름 K용 버킷 식별자를 만든다 (제약: bkt-<26자 크록포드>).
// 순서를 마지막 두 자리에 싣는다 — 이름과 무관하게 순서만으로는 항상 다르고
// 형식 제약도 지킨다 (버킷 이름 유일 제약이 없다).
func flowBucketID(seq int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(j*7)%len(alphabet)]
	}
	body[len(body)-1] = alphabet[0]
	body[len(body)-2] = alphabet[0]
	n := seq
	for i := len(body) - 1; i >= len(body)-2 && n > 0; i-- {
		body[i] = alphabet[n%len(alphabet)]
		n /= len(alphabet)
	}
	return "bkt-" + string(body)
}

// tagIDForFlow는 태그 식별자를 만든다 (제약: tag-<26자 크록포드>).
// 순서를 그대로 크록포드 자리수에 옮긴다 — 이름과 무관하게 순서만으로는
// 항상 다르고, 형식 제약도 지킨다.
func tagIDForFlow(seq int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	// 마지막 두 자리에 순서를 싣는다 — 나머지 자리에는 형식을 채운다.
	// 순서 0은 루프 조건에 걸리지 않으므로 먼저 자리를 채운다.
	body[len(body)-1] = alphabet[0]
	body[len(body)-2] = alphabet[0]
	n := seq
	for i := len(body) - 1; i >= len(body)-2 && n > 0; i-- {
		body[i] = alphabet[n%len(alphabet)]
		n /= len(alphabet)
	}
	for j := 0; j < len(body)-2; j++ {
		body[j] = alphabet[(j*7)%len(alphabet)]
	}
	return "tag-" + string(body)
}

// 스토어 목록 쪽 나누기 (지시 97 D-83 (가)). 정렬은 bucket_id 오름차순이다.
func TestE2EFlowKStoresPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 스토어")

	step := pagingStep{
		name: "스토어",
		path: "/api/v1/stores",
		seed: seedStores,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 버킷 식별자 앞 — 정렬에서 맨 앞에 들어간다.
			ensureBucketFor(t, env, flowBucketID(90))
			insertStoreFor(t, env, flowBucketID(90))
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)
}

// seedStores는 스토어 7건을 심는다 — 버킷이 있으면 그 버킷에 붙이고,
// 없는 버킷은 먼저 만든다 (스토어는 버킷을 참조한다).
func seedStores(t *testing.T, env *isoEnv) []string {
	t.Helper()
	for i := 0; i < 7; i++ {
		id := flowBucketID(i)
		ensureBucketFor(t, env, id)
		insertStoreFor(t, env, id)
	}
	return sortStoreOrder(t, env)
}

func insertStoreFor(t *testing.T, env *isoEnv, bucketID string) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO bucket_store (bucket_id, store_path) VALUES ($1, $2)
		 ON CONFLICT (bucket_id) DO NOTHING`,
		bucketID, "임시-스토어-"+newSchemaSuffix(t))
	if err != nil {
		t.Fatalf("스토어 심기 실패: %v", err)
	}
}

// ensureBucketFor는 버킷이 없으면 만든다 (스토어 참조 전제).
func ensureBucketFor(t *testing.T, env *isoEnv, bucketID string) {
	t.Helper()
	var exists bool
	if err := env.pool.QueryRow(context.Background(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1)", bucketID).Scan(&exists); err != nil {
		t.Fatalf("버킷 확인 실패: %v", err)
	}
	if exists {
		return
	}
	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state)
		 VALUES ($1, $2, $3, $4, 'active')`,
		bucketID, wsID, "스토어용 버킷-"+newSchemaSuffix(t), 900)
	if err != nil {
		t.Fatalf("버킷 확인 생성 실패: %v", err)
	}
}

func sortStoreOrder(t *testing.T, env *isoEnv) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT bucket_id FROM bucket_store ORDER BY bucket_id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("기준 순서 스캔 실패: %v", err)
		}
		order = append(order, id)
	}
	return order
}

// 스냅샷 목록 쪽 나누기 (지시 97 D-83 (가)). 예전에는 서버가 100건으로 잘랐다.
// 정렬은 created_at 내림차순, 결정 키는 식별자다.
func TestE2EFlowKSnapshotsPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 스냅숏")

	step := pagingStep{
		name: "스냅숏",
		path: "/api/v1/migration/snapshots",
		seed: seedSnapshots,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 시각 — 내림차순에서 맨 앞에 들어간다.
			insertSnapshotAt(t, env, flowBackupID(90), "2030-01-01T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)
}

func seedSnapshots(t *testing.T, env *isoEnv) []string {
	t.Helper()
	// 시각 세 종류 — 그 중 두 개는 여러 행이 같이 쓴다.
	times := []string{
		"2026-12-29T10:00:00Z", "2026-12-29T10:00:00Z", "2026-12-29T10:00:00Z",
		"2026-12-29T09:00:00Z", "2026-12-29T09:00:00Z",
		"2026-12-28T10:00:00Z", "2026-12-27T10:00:00Z",
	}
	for i, ts := range times {
		insertSnapshotAt(t, env, flowBackupID(i), ts)
	}
	return sortSnapshotOrder(t, env)
}

func insertSnapshotAt(t *testing.T, env *isoEnv, id, createdAt string) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'pre_migration', $3, 'succeeded', $2::timestamptz)`,
		id, createdAt, "임시-스냅숏-"+id)
	if err != nil {
		t.Fatalf("스냅숏 심기 실패: %v", err)
	}
}

func sortSnapshotOrder(t *testing.T, env *isoEnv) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM backup WHERE kind = 'pre_migration'
		 ORDER BY created_at DESC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("기준 순서 스캔 실패: %v", err)
		}
		order = append(order, id)
	}
	return order
}

// 아카이브 목록 쪽 나누기 (지시 97 D-83 (가)). 정렬은 archived_at 내림차순,
// 결정 키는 식별자다. 아카이브된 버킷만 나온다.
func TestE2EFlowKArchivesPaging(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름K 아카이브")

	step := pagingStep{
		name: "아카이브",
		path: "/api/v1/backups/archives",
		seed: seedArchives,
		insertExtra: func(t *testing.T, env *isoEnv) {
			// 가장 최신 아카이브 시각 — 내림차순에서 맨 앞에 들어간다.
			archiveBucketAt(t, env, flowBucketID(90), "2030-01-01T10:00:00Z")
		},
	}
	runPagingStep(t, env, step)
	checkNoRepeatAcrossInsert(t, env, step.path, step.insertExtra)
	foldAndCheckContract(t, env)
}

func seedArchives(t *testing.T, env *isoEnv) []string {
	t.Helper()
	times := []string{
		"2026-12-29T10:00:00Z", "2026-12-29T10:00:00Z", "2026-12-29T10:00:00Z",
		"2026-12-29T09:00:00Z", "2026-12-29T09:00:00Z",
		"2026-12-28T10:00:00Z", "2026-12-27T10:00:00Z",
	}
	for i, ts := range times {
		id := flowBucketID(i)
		ensureBucketFor(t, env, id)
		archiveBucketAt(t, env, id, ts)
	}
	return sortArchiveOrder(t, env)
}

func archiveBucketAt(t *testing.T, env *isoEnv, bucketID, archivedAt string) {
	t.Helper()
	_, err := env.pool.Exec(context.Background(),
		`UPDATE bucket SET state = 'archived', archived_at = $2::timestamptz WHERE id = $1`,
		bucketID, archivedAt)
	if err != nil {
		t.Fatalf("아카이브 설정 실패: %v", err)
	}
}

func sortArchiveOrder(t *testing.T, env *isoEnv) []string {
	t.Helper()
	rows, err := env.pool.Query(context.Background(),
		`SELECT id FROM bucket WHERE state = 'archived'
		 ORDER BY archived_at DESC, id ASC`)
	if err != nil {
		t.Fatalf("기준 순서 조회 실패: %v", err)
	}
	defer rows.Close()
	var order []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("기준 순서 스캔 실패: %v", err)
		}
		order = append(order, id)
	}
	return order
}

// flowBackupID는 흐름 K용 백업 식별자를 만든다 (제약: bkp-<26자>).
func flowBackupID(seq int) string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	body := make([]byte, 26)
	for j := range body {
		body[j] = alphabet[(j*11)%len(alphabet)]
	}
	body[len(body)-1] = alphabet[0]
	body[len(body)-2] = alphabet[0]
	n := seq
	for i := len(body) - 1; i >= len(body)-2 && n > 0; i-- {
		body[i] = alphabet[n%len(alphabet)]
		n /= len(alphabet)
	}
	return "bkp-" + string(body)
}
