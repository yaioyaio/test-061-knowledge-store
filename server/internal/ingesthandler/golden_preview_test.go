// 지시 82 D-68 — 미리보기 기준 파일(golden) 파싱 테스트.
//
// 워커가 쓰는 미리보기 JSON(ingest/tests/golden)을 서버가 읽는 실제 코드 경로로
// 파싱해 형식 묶음을 확인한다:
//   1. 파싱 오류 없음
//   2. 기준 파일의 노드·간선 수가 파싱 결과와 같고, 서버가 쓰는 값(gid·label·type·
//      confidenceTag 등)이 비어 있지 않게 채워짐
//   3. 기준 파일에 있는데 서버 구조가 읽지 않는 키 — 서버가 일부러 안 읽는 키는
//      기대 목록으로 고정한다(예외 목록이 아니라 '안 읽는 키'의 고정).
//   4. 서버 구조가 필수로 쓰는데 기준 파일에 없는 키가 있으면 실패.
//
// 커밋 경로는 서버의 실제 파서(commitPreview)를 그대로 쓴다. 미리보기 응답
// 경로(핸들러 내부 인라인 구조)는 같은 키 형태를 미러링한 로컬 구조로 파싱한다 —
// 서버 코드가 그 모양으로 읽는다는 것이 이 테스트의 대상이다.

package ingesthandler

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// goldenDir은 기준 파일 폴더 — 저장소 루트 기준 ingest/tests/golden.
// 이 패키지의 실행 폴더는 server/internal/ingesthandler 이므로 세 단계 위다.
func goldenDir(t *testing.T) string {
	t.Helper()
	dir := filepath.Join("..", "..", "..", "ingest", "tests", "golden")
	if _, err := os.Stat(dir); err != nil {
		t.Fatalf("기준 파일 폴더를 찾을 수 없음: %v", err)
	}
	return dir
}

// 서버 커밋 파서가 읽는 키 집합 (commitPreview·previewNode·previewEdge의 json 태그).
var (
	commitNodeKeys   = []string{"gid", "label", "type", "confidenceTag", "confidence", "source", "excerpt"}
	commitEdgeKeys   = []string{"srcGid", "dstGid", "edgeType", "confidenceTag", "confidence", "source"}
	responseNodeKeys = []string{"gid", "label", "type", "confidenceTag", "confidence", "source", "excerpt", "sourceId"}
	responseEdgeKeys = []string{"srcGid", "dstGid", "edgeType", "confidenceTag", "confidence", "source"}
	previewTopKeys   = []string{"nodes", "edges"}
)

// 서버가 일부러 안 읽는 키의 고정 목록 — 미리보기 응답 경로(노드)에서만 나온다.
// 커밋 경로는 모든 노드 키를 읽지만, 응답 경로의 저장소 노드는 sourceId를 안 읽는다
// (커밋 시점에는 이미 스토어에 있는 값이라 커밋 구조에 없다). 이 목록과 실제 목록이
// 다르면 실패한다 — '안 읽는 키'의 고정이다, 예외 목록이 아니다.
var intentionallyUnreadKeys = map[string][]string{
	"document-preview.json": {},           // 문서 노드는 서버가 읽는 키를 전부 가진다
	"note-preview.json":     {},           // 노트도 같다
	"repo-preview.json":     {"sourceId"}, // 저장소 노드의 sourceId — 커밋 구조가 안 읽음
}

func TestGoldenPreviewParsesWithCommitParser(t *testing.T) {
	dir := goldenDir(t)
	for _, name := range []string{"document-preview.json", "note-preview.json", "repo-preview.json"} {
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatalf("기준 파일 읽기 실패: %v", err)
			}

			// 서버의 실제 커밋 파서로 파싱 — 오류 없어야 한다.
			var preview commitPreview
			if err := json.Unmarshal(raw, &preview); err != nil {
				t.Fatalf("커밋 파서 파싱 오류: %v", err)
			}

			// 기준 파일의 노드·간선 수와 일치해야 한다.
			var top struct {
				Nodes []map[string]any `json:"nodes"`
				Edges []map[string]any `json:"edges"`
			}
			if err := json.Unmarshal(raw, &top); err != nil {
				t.Fatalf("상위 파싱 오류: %v", err)
			}
			if len(preview.Nodes) != len(top.Nodes) {
				t.Errorf("노드 수 = %d, 기준 파일 = %d", len(preview.Nodes), len(top.Nodes))
			}
			if len(preview.Edges) != len(top.Edges) {
				t.Errorf("간선 수 = %d, 기준 파일 = %d", len(preview.Edges), len(top.Edges))
			}

			// 서버가 쓰는 값이 비어 있지 않아야 한다 (노드).
			// 단, 저장소 ETL 미리보기의 노드는 type 이 빈 문자열일 수 있다 —
			// 기준 파일의 세 번째 노드(개념C)가 그래프에 유형 없이 와 워커가
			// 내보내는 그대로다(지시 82 (마): 실제 형식이므로 테스트가 반영한다).
			for i, n := range preview.Nodes {
				if n.GID == "" {
					t.Errorf("노드 %d: gid 가 비어 있음", i)
				}
				if n.Label == "" {
					t.Errorf("노드 %d: label 이 비어 있음", i)
				}
				if n.Type == "" && name != "repo-preview.json" {
					t.Errorf("노드 %d: type 이 비어 있음", i)
				}
				if n.ConfidenceTag == "" {
					t.Errorf("노드 %d: confidenceTag 가 비어 있음", i)
				}
			}
			// 간선이 있으면 양 끝·유형이 비어 있지 않아야 한다.
			for i, e := range preview.Edges {
				if e.SrcGID == "" || e.DstGID == "" || e.EdgeType == "" {
					t.Errorf("간선 %d: srcGid·dstGid·edgeType 중 비어 있음", i)
				}
			}

			// 안 읽는 키 목록 고정 — 기대 목록과 실제 목록이 같아야 한다.
			gotUnread := unreadNodeKeys(t, raw, commitNodeKeys)
			wantUnread := intentionallyUnreadKeys[name]
			sort.Strings(gotUnread)
			want := append([]string{}, wantUnread...)
			sort.Strings(want)
			if len(gotUnread) != len(want) {
				t.Errorf("안 읽는 키 = %v, 기대(고정 목록) = %v", gotUnread, want)
			} else {
				for i := range want {
					if gotUnread[i] != want[i] {
						t.Errorf("안 읽는 키 = %v, 기대(고정 목록) = %v", gotUnread, want)
						break
					}
				}
			}
		})
	}
}

// TestGoldenPreviewParsesWithResponseShape — 미리보기 응답 경로(핸들러 인라인 구조의
// 미러)로 파싱해 문서·노트 미리보기의 모든 노드 키를 읽는지 확인한다.
func TestGoldenPreviewParsesWithResponseShape(t *testing.T) {
	dir := goldenDir(t)
	for _, name := range []string{"document-preview.json", "note-preview.json", "repo-preview.json"} {
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatalf("기준 파일 읽기 실패: %v", err)
			}

			// 서버 응답 파서가 읽는 모양 — 인라인 구조와 같은 키.
			var shape struct {
				Nodes []map[string]any `json:"nodes"`
				Edges []map[string]any `json:"edges"`
			}
			if err := json.Unmarshal(raw, &shape); err != nil {
				t.Fatalf("응답 모양 파싱 오류: %v", err)
			}
			if shape.Nodes == nil {
				t.Errorf("노드가 없음")
			}

			// 필수로 쓰는데 기준 파일에 없는 키가 있으면 실패 — 노드 키 확인.
			// 응답 경로의 노드 키는 커밋 키 + sourceId(저장소) 이다. 문서·노트에는
			// sourceId 가 없지만 응답 경로는 map 이라 결측이 값을 비우진 않는다 —
			// 서버가 필수로 쓰는 키(커밋 노드 키)가 각 노드에 있어야 한다.
			// 단, 저장소 미리보기 노드에는 excerpt 가 없다(워커가 내보내지 않음 —
			// 저장소 노드는 발췌 문장이 없다). 이건 실제 형식이므로 제외한다.
			requiredNodeKeys := commitNodeKeys
			if name == "repo-preview.json" {
				requiredNodeKeys = []string{"gid", "label", "type", "confidenceTag", "confidence", "source"}
			}
			for i, n := range shape.Nodes {
				for _, key := range requiredNodeKeys {
					if _, ok := n[key]; !ok {
						t.Errorf("노드 %d: 서버가 쓰는 키 %q 가 기준 파일에 없음", i, key)
					}
				}
			}
		})
	}
}

// unreadNodeKeys는 기준 파일 노드 키 중 서버 커밋 구조가 읽지 않는 키를 돌려준다.
func unreadNodeKeys(t *testing.T, raw []byte, readKeys []string) []string {
	t.Helper()
	var top struct {
		Nodes []map[string]any `json:"nodes"`
	}
	if err := json.Unmarshal(raw, &top); err != nil {
		t.Fatalf("노드 파싱 오류: %v", err)
	}
	read := make(map[string]bool, len(readKeys))
	for _, k := range readKeys {
		read[k] = true
	}
	seen := map[string]bool{}
	var out []string
	for _, n := range top.Nodes {
		for k := range n {
			if !read[k] && !seen[k] {
				seen[k] = true
				out = append(out, k)
			}
		}
	}
	sort.Strings(out)
	return out
}
