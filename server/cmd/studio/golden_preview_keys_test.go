// 지시 82 D-68 (라) — 통합 테스트 가짜 실행기의 미리보기가 워커 기준 파일과
// 같은 형식인지 묶는다.
//
// 가짜 실행기(e2ePreviewNode·buildPreviewNodes)가 만드는 미리보기 노드의 키
// 집합이 기준 파일(문서 인제스트 미리보기)의 키 집합과 같은지 확인한다.
// 다르면 가짜 실행기를 워커 형식에 맞춘다 — 워커가 기준이다.

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// TestFakeRunnerPreviewKeysMatchGolden — 가짜 실행기 미리보기 노드 키 == 기준 파일 노드 키.
func TestFakeRunnerPreviewKeysMatchGolden(t *testing.T) {
	// 기준 파일 — 저장소 루트 기준 ingest/tests/golden/document-preview.json.
	// 이 패키지의 실행 폴더는 server/cmd/studio 이므로 세 단계 위가 루트다.
	goldenPath := filepath.Join("..", "..", "..", "ingest", "tests", "golden", "document-preview.json")
	raw, err := os.ReadFile(goldenPath)
	if err != nil {
		t.Fatalf("기준 파일 읽기 실패: %v", err)
	}
	var golden struct {
		Nodes []map[string]any `json:"nodes"`
	}
	if err := json.Unmarshal(raw, &golden); err != nil {
		t.Fatalf("기준 파일 파싱 오류: %v", err)
	}
	if len(golden.Nodes) == 0 {
		t.Fatalf("기준 파일에 노드가 없음")
	}

	// 기준 파일 노드 키 집합.
	goldenKeys := map[string]bool{}
	for k := range golden.Nodes[0] {
		goldenKeys[k] = true
	}

	// 가짜 실행기 노드 키 집합 — 실제 구조체의 json 태그에서 얻는다.
	var sample e2ePreviewNode
	b, err := json.Marshal(sample)
	if err != nil {
		t.Fatalf("가짜 실행기 노드 마셜 실패: %v", err)
	}
	var fakeMap map[string]any
	if err := json.Unmarshal(b, &fakeMap); err != nil {
		t.Fatalf("가짜 실행기 노드 역마셜 실패: %v", err)
	}
	fakeKeys := map[string]bool{}
	for k := range fakeMap {
		fakeKeys[k] = true
	}

	// 키 집합 비교 — 다르면 실패 (워커가 기준).
	var missing, extra []string
	for k := range goldenKeys {
		if !fakeKeys[k] {
			missing = append(missing, k)
		}
	}
	for k := range fakeKeys {
		if !goldenKeys[k] {
			extra = append(extra, k)
		}
	}
	sort.Strings(missing)
	sort.Strings(extra)
	if len(missing) > 0 || len(extra) > 0 {
		t.Errorf("가짜 실행기 미리보기 노드 키가 기준 파일과 다름 — 없는 키: %v, 남은 키: %v (워커가 기준, 가짜 실행기를 맞춰야 함)", missing, extra)
	}
}
