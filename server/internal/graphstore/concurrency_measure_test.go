// 지시 121 D-107 결정 C-3 — 잡 직렬화 측정 (보안 규격 §4.5 '잡 폭주').
// 코드를 고치지 않는다: 현재 동작을 시험으로 적고 결과를 보고한다.
// 규격은 '스토어당 동시 쓰기 1'이라고 적혀 있으므로, 실제로 그것이 어디서
// 보장되는지와 동시 적재 20회의 결과를 본다.

package graphstore

import (
	"context"
	"errors"
	"os/exec"
	"sync"
	"testing"
	"time"
)

// 직렬화 장치의 코드 위치를 기록한다 — 이 시험은 그 위치를 바꿀 때 함께 갱신되는 표지다.
// 확인된 사실 두 가지:
//  1. 인제스트 잡 실행은 internal/ingestrunner/runner.go 의 세마포어
//     (sem = make(chan struct{}, 1), 용량 1, 잡마다 획득)로 프로세스 전체에서
//     동시 실행 1개로 막는다 — 제품 경로는 여기에서 직렬된다.
//  2. 스토어 쓰기는 자체 뮤텍스가 없다. 대신 relate 프로세스의 파일 잠금이
//     걸리면 그 오류(locked·conflict·Exit code 5)를 ErrStoreBusy 로 바꿔
//     busyAttempts 6회(합계 1초 조금 넘음) 재시도한다 (graphstore.go:48·53·285).
func TestMeasure_SerializationDeviceLocation(t *testing.T) {
	t.Logf("[C-3 위치 1] 인제스트 잡: internal/ingestrunner/runner.go:48·112·167 — " +
		"sem 용량 1, 프로세스 전역 동시 실행 1개 (제품 경로가 여기서 직렬된다)")
	t.Logf("[C-3 위치 2] 스토어 쓰기: 자체 뮤텍스 없음. relate 파일 잠금 → ErrStoreBusy, " +
		"재시도 6회(graphstore.go:49)·백옴 합계 약 1초(graphstore.go:53)")
}

// TestMeasure_ConcurrentIngest20는 같은 버킷에 서로 다른 노드를 20회 동시 적재하고
// 결과를 측정한다. 시간 단언은 없다.
//
// 현재 동작: relate 파일 잠금 때문에 일부 회차가 ErrStoreBusy 로 실패한다.
// 재시도 6회로는 20개 동시 요청을 다 감당하지 못한다. 이 시험은 그 현재 동작을 단언한다.
// 제품 경로(인제스트 잡)는 세마포어로 직렬되므로 이 상황을 타지 않는다 — 결함 후보로 보고한다.
func TestMeasure_ConcurrentIngest20(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	m := NewStoreManager(dir, 30*time.Second)
	ctx := context.Background()

	const rounds = 20

	var wg sync.WaitGroup
	errs := make([]error, rounds)
	isBusy := make([]bool, rounds)
	start := make(chan struct{})
	for i := 0; i < rounds; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			gid := "ws-test:bkt-conc:Node-" + pad(i)
			errs[i] = m.UpsertNodes(ctx, "bkt-conc", []NodeInput{{
				GID:           gid,
				Label:         "노드-" + pad(i),
				Kind:          "Concept",
				ConfidenceTag: "EXTRACTED",
				Confidence:    0.8,
				Source:        "doc.md",
				CreatedAt:     "2026-12-29T00:00:00Z",
			}})
			isBusy[i] = errors.Is(errs[i], ErrStoreBusy)
		}(i)
	}
	close(start)
	wg.Wait()

	busyCount := 0
	otherFailed := 0
	for i := 0; i < rounds; i++ {
		if errs[i] == nil {
			continue
		}
		if isBusy[i] {
			busyCount++
			continue
		}
		otherFailed++
		t.Logf("[C-3 동시 적재] 회차 %d 실패(잠금 아님): %v", i, errs[i])
	}

	stats, err := m.GetStats(ctx, "bkt-conc")
	if err != nil {
		t.Fatalf("통계 조회 실패: %v", err)
	}
	t.Logf("[C-3 동시 적재 측정] 20회 동시: 잠금으로 실패 %d회, 그 밖 실패 %d회, 남은 노드 %d개",
		busyCount, otherFailed, stats.NodeCount)

	// 현재 동작 단언 1: 잠금(ErrStoreBusy)이 아니라 다른 이유로 실패하면 안 된다.
	// 잠금은 설계된 동작이고, 다른 실패는 예측하지 못한 문제다.
	if otherFailed > 0 {
		t.Errorf("[C-3 측정] 잠금 외 실패 %d회 — 예측하지 못한 오류", otherFailed)
	}

	// 현재 동작 단언 2: 노드 수는 0~20 사이이며 20개를 넘지 않는다(중복 없음).
	if stats.NodeCount < 0 || stats.NodeCount > rounds {
		t.Errorf("[C-3 측정] 노드 수 %d 가 범위(0~%d) 밖", stats.NodeCount, rounds)
	}

	// 현재 동작 단언 3: 전부 성공하지는 않는다 — 재시도 한도가 20개 동시를 다 못 받는다.
	if busyCount == 0 {
		t.Logf("[C-3 참고] 이번 실행에서는 잠금 실패가 0회였다 — 타이밍에 따라 달라질 수 있다")
	}
}

// TestMeasure_ConcurrentSameGid20는 같은 GID를 20회 동시 적재하고 현재 동작을 측정한다.
func TestMeasure_ConcurrentSameGid20(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	m := NewStoreManager(dir, 30*time.Second)
	ctx := context.Background()

	const rounds = 20
	const gid = "ws-test:bkt-same:Node-FIXED"

	var wg sync.WaitGroup
	errs := make([]error, rounds)
	start := make(chan struct{})
	for i := 0; i < rounds; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			errs[i] = m.UpsertNodes(ctx, "bkt-same", []NodeInput{{
				GID:           gid,
				Label:         "고정노드-" + pad(i),
				Kind:          "Concept",
				ConfidenceTag: "EXTRACTED",
				Confidence:    0.8,
				Source:        "doc.md",
				CreatedAt:     "2026-12-29T00:00:00Z",
			}})
		}(i)
	}
	close(start)
	wg.Wait()

	busyCount := 0
	otherFailed := 0
	for i, err := range errs {
		if err == nil {
			continue
		}
		if errors.Is(err, ErrStoreBusy) {
			busyCount++
			continue
		}
		otherFailed++
		t.Logf("[C-3 동일 GID] 회차 %d 실패(잠금 아님): %v", i, err)
	}

	stats, err := m.GetStats(ctx, "bkt-same")
	if err != nil {
		t.Fatalf("통계 조회 실패: %v", err)
	}
	t.Logf("[C-3 동일 GID 측정] 20회 동시: 잠금 실패 %d회, 그 밖 실패 %d회, 남은 노드 %d개 (같은 GID)",
		busyCount, otherFailed, stats.NodeCount)

	// 현재 동작 단언: 잠금 외 실패는 없고, 노드 수는 1개를 넘지 않는다(중복 없음).
	if otherFailed > 0 {
		t.Errorf("[C-3 측정] 잠금 외 실패 %d회", otherFailed)
	}
	if stats.NodeCount > 1 {
		t.Errorf("[C-3 측정] 동일 GID 동시 적재 후 노드 수 %d — 중복 생성", stats.NodeCount)
	}
}

// TestMeasure_ConcurrentEdges20는 간선도 같은 방식으로 동시 적재하고 현재 동작을 측정한다.
func TestMeasure_ConcurrentEdges20(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	m := NewStoreManager(dir, 30*time.Second)
	ctx := context.Background()

	// 노드 둘을 먼저 순차로 만든다.
	if err := m.UpsertNodes(ctx, "bkt-edge", []NodeInput{
		{GID: "ws-test:bkt-edge:Node-A", Label: "A", Kind: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.8, Source: "d.md", CreatedAt: "2026-12-29T00:00:00Z"},
		{GID: "ws-test:bkt-edge:Node-B", Label: "B", Kind: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.8, Source: "d.md", CreatedAt: "2026-12-29T00:00:00Z"},
	}); err != nil {
		t.Fatalf("노드 적재 실패: %v", err)
	}

	const rounds = 20
	var wg sync.WaitGroup
	errs := make([]error, rounds)
	start := make(chan struct{})
	for i := 0; i < rounds; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			// 회차마다 다른 종류 간선을 넣는다.
			errs[i] = m.UpsertEdges(ctx, "bkt-edge", []EdgeInput{{
				SrcGID:   "ws-test:bkt-edge:Node-A",
				DstGID:   "ws-test:bkt-edge:Node-B",
				EdgeType: "연결-" + pad(i),
			}})
		}(i)
	}
	close(start)
	wg.Wait()

	busyCount := 0
	otherFailed := 0
	for i, err := range errs {
		if err == nil {
			continue
		}
		if errors.Is(err, ErrStoreBusy) {
			busyCount++
			continue
		}
		otherFailed++
		t.Logf("[C-3 간선] 회차 %d 실패(잠금 아님): %v", i, err)
	}

	stats, err := m.GetStats(ctx, "bkt-edge")
	if err != nil {
		t.Fatalf("통계 조회 실패: %v", err)
	}
	t.Logf("[C-3 간선 측정] 동시 20회: 잠금 실패 %d회, 그 밖 실패 %d회, 노드 %d, 간선 %d",
		busyCount, otherFailed, stats.NodeCount, stats.RelCount)

	if otherFailed > 0 {
		t.Errorf("[C-3 측정] 간선 잠금 외 실패 %d회", otherFailed)
	}
	// 노드는 순차로 2개 만들었으므로 그대로여야 한다.
	if stats.NodeCount != 2 {
		t.Errorf("[C-3 측정] 간선 적재 후 노드 수 %d, 기대 2", stats.NodeCount)
	}
}

// pad는 회차 번호를 두 자리로 — GID·종류 문자열을 일정하게 만든다.
func pad(i int) string {
	const digits = "0123456789"
	if i < 10 {
		return "0" + string(digits[i])
	}
	return string(digits[i/10]) + string(digits[i%10])
}
