package main

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// 지시 112 결함 2 검증 시험: 위키 생성(재생성)이 도는 동안 같은 버킷의
// 페이지를 계속 조회해도 404가 한 번도 나오지 않아야 한다 (D-98 2번 —
// 지우기와 넣기가 한 트랜잭션이므로 조회는 '전부 반영' 또는 '변경 전'만 본다).
// 격리 스키마에서 돌려야 한다 — 실제 위키 테이블과 동일하다.
func TestWikiRegenNoGap(t *testing.T) {
	env, st := newFlowAEnv(t)
	st.bucketID = env.e2eCreateBucket(t, "재생성 경합 검증", 980)

	// 노드가 많은 원본 — 개념 페이지가 여러 개 생긴다.
	var b strings.Builder
	b.WriteString("# 원본\n\n")
	for i := 0; i < 8; i++ {
		b.WriteString(fmt.Sprintf("## 문서%d\n\n본문 내용 문서%d 고유단어.\n\n", i, i))
	}
	jobID := env.uploadDoc(t, st.bucketID, "원본.md", b.String())
	env.commitAll(t, jobID)

	created := env.client.post("/api/v1/wiki/generate", map[string]any{"bucketId": st.bucketID})
	created.wantStatus(t, http.StatusOK, "위키 생성")

	list := env.client.get("/api/v1/wiki/pages")
	list.wantStatus(t, http.StatusOK, "위키 목록")
	var slugs []string
	for _, item := range list.Arr(t, "items") {
		if str(t, item, "bucketId") == st.bucketID {
			if s := str(t, item, "slug"); s != "" {
				slugs = append(slugs, s)
			}
		}
	}
	if len(slugs) == 0 {
		t.Fatal("버킷 페이지 슬러그를 못 찾음")
	}

	stop := make(chan struct{})
	var wg sync.WaitGroup

	// 그래프 변경 반복 — 자동 재생성 트리거를 계속 태운다.
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			job := env.uploadDoc(t, st.bucketID,
				fmt.Sprintf("변경-%d.md", i), "# 변경\n\n본문 "+fmt.Sprint(i)+"\n")
			env.commitAll(t, job)
		}
	}()

	// 조회 반복 — 404가 한 번이라도 나오면 실패다.
	var notFound int64
	var checked int64
	var mu sync.Mutex
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			slug := slugs[i%len(slugs)]
			got, _ := authRawDo(t, env.handler, http.MethodGet, "/api/v1/wiki/pages/"+slug, "")
			mu.Lock()
			checked++
			if got == http.StatusNotFound {
				notFound++
			}
			mu.Unlock()
		}
	}()

	time.Sleep(3 * time.Second)
	close(stop)
	wg.Wait()

	if checked < 10 {
		t.Fatalf("조회 횟수 %d건 — 시험이 도는 동안 조회가 거의 없다 (환경 확인 필요)", checked)
	}
	if notFound > 0 {
		t.Fatalf("조회 중 404 %d건 — 재생성 중 페이지가 조회에서 사라짐 (결함 2 재발)", notFound)
	}
	t.Logf("재생성 경합 검증: 단건 조회 %d건, 404 0건", checked)
}
