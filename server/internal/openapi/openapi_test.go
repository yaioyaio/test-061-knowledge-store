package openapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestSpecJSONIsValid은 임베드된 OpenAPI JSON이 파싱 가능한지 검증한다.
func TestSpecJSONIsValid(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("JSON 파싱 실패: %v", err)
	}

	// 필수 필드 확인
	for _, field := range []string{"openapi", "info", "paths"} {
		if _, ok := doc[field]; !ok {
			t.Errorf("필드 누락: %s", field)
		}
	}

	// 오픈스펙 버전 확인 (API 명세 §6.1: OpenAPI 3.1)
	if v, ok := doc["openapi"].(string); !ok || v != "3.1.0" {
		t.Errorf("openapi=%v, 기대 3.1.0", doc["openapi"])
	}
}

// TestEndpointCount는 오퍼레이션 수가 API 명세와 일치하는지 검증한다.
// 원본: API 명세 §4(82종) + §5 인증(5종) = 87종
func TestEndpointCount(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	count := 0
	for _, methods := range doc.Paths {
		for m := range methods {
			switch m {
			case "get", "post", "put", "patch", "delete":
				count++
			}
		}
	}

	if count != 87 {
		t.Errorf("오퍼레이션 수 = %d, 기대 87 (API 명세 표 82종 + §5 인증 5종)", count)
	}
}

// TestHandlerServesJSON은 핸들러가 올바른 Content-Type으로 서빙하는지 검증한다.
func TestHandlerServesJSON(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/openapi.json", nil)
	rec := httptest.NewRecorder()

	Handler(rec, req)

	if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Errorf("Content-Type=%q", ct)
	}
	if rec.Code != http.StatusOK {
		t.Errorf("상태=%d, 기대 200", rec.Code)
	}

	var doc map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("본문 JSON 파싱 실패: %v", err)
	}
}

// TestAuthEndpointsExist는 인증 5종이 스펙에 있는지 검증한다 (API 명세 §5).
func TestAuthEndpointsExist(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	authPaths := []string{
		"/auth/setup",
		"/auth/login",
		"/auth/logout",
		"/auth/password",
		"/auth/session",
	}
	for _, p := range authPaths {
		if _, ok := doc.Paths[p]; !ok {
			t.Errorf("인증 경로 누락: %s", p)
		}
	}
}

// TestRoutesMatchSpec은 실제 라우터와 OpenAPI 스펙이 양방향으로 일치하는지 검증한다.
// 라우터의 /api/v1 경로가 모두 스펙에 있고, 스펙의 오퍼레이션이 모두 라우터에 있어야 한다.
// /healthz, /openapi.json은 제외 (인증 불필요).
func TestRoutesMatchSpec(t *testing.T) {
	// 실제 라우터에서 추출한 경로 목록 (main.go의 모든 마운트 경로)
	// 이 목록은 수동으로 관리되므로, 라우터 구조가 바뀌면 함께 업데이트해야 한다.
	routerRoutes := []struct {
		method string
		path   string
	}{
		// 인증 (5종)
		{"post", "/auth/setup"},
		{"post", "/auth/login"},
		{"post", "/auth/logout"},
		{"get", "/auth/session"},
		{"post", "/auth/password"},

		// 워크스페이스
		{"get", "/workspace"},
		{"get", "/workspace/integration-mode"},
		{"put", "/workspace/integration-mode"},
		{"get", "/workspace/stats"},
		{"patch", "/workspace"},

		// 마이그레이션
		{"post", "/migration/physical"},
		{"post", "/migration/restore-logical"},
		{"get", "/migration/snapshots"},
		{"get", "/migration/{migrationId}"},

		// 검색
		{"get", "/search"},
		{"post", "/search"},
		{"get", "/search/suggest"},

		// 노드·그래프
		{"get", "/nodes/{gid}"},
		{"get", "/nodes/{gid}/context"},
		{"get", "/nodes/{gid}/links"},
		{"post", "/nodes/{gid}/links"},
		{"get", "/nodes/{gid}/backlinks"},
		{"get", "/graph/neighbors"},
		{"get", "/graph/explore"},
		{"get", "/graph/report"},
		{"get", "/code/symbols/{gid}/calls"},
		{"get", "/code/symbols/{gid}/impact"},
		{"get", "/graph/communities"},

		// 위키
		{"get", "/wiki/pages"},
		{"get", "/wiki/pages/{slug}"},
		{"post", "/wiki/generate"},

		// 스토어
		{"get", "/stores"},
		{"get", "/stores/{bucketId}"},
		{"post", "/stores/rebuild"},
		{"post", "/stores/{bucketId}/start"},
		{"post", "/stores/{bucketId}/stop"},
		{"post", "/stores/{bucketId}/restart"},

		// 버킷
		{"get", "/buckets"},
		{"post", "/buckets"},
		{"patch", "/buckets/{bucketId}"},
		{"delete", "/buckets/{bucketId}"},
		{"post", "/buckets/{bucketId}/restore"},
		{"delete", "/buckets/{bucketId}/purge"},
		{"get", "/buckets/{bucketId}/ingest/status"},
		{"post", "/buckets/{bucketId}/ingest/repos"},
		{"post", "/buckets/{bucketId}/ingest/documents"},
		{"get", "/buckets/{bucketId}/stats"},

		// 인제스트
		{"get", "/ingest/jobs/{jobId}"},
		{"delete", "/ingest/jobs/{jobId}"},
		{"post", "/ingest/jobs/{jobId}/commit"},
		{"post", "/ingest/jobs/{jobId}/preview"},
		{"post", "/ingest/repositories"},

		// 검수
		{"get", "/review/queue"},
		{"get", "/review/queue/stats"},
		{"post", "/review/items/{gid}/approve"},
		{"post", "/review/items/{gid}/reject"},
		{"post", "/review/items/{gid}/edit"},

		// 태그
		{"get", "/tags"},
		{"post", "/tags"},
		{"patch", "/tags/{tagId}"},
		{"delete", "/tags/{tagId}"},
		{"post", "/tags/bulk"},
		{"post", "/tags/recalculate"},
		{"get", "/tags/rules"},
		{"post", "/tags/rules"},
		{"patch", "/tags/rules/{ruleId}"},
		{"delete", "/tags/rules/{ruleId}"},

		// 알림
		{"get", "/notifications"},
		{"get", "/notifications/unread-count"},
		{"post", "/notifications/{id}/read"},
		{"post", "/notifications/read-all"},
		{"post", "/notifications/rebuild"},
		{"delete", "/notifications/purge"},

		// 백업
		{"get", "/backups"},
		{"post", "/backups"},
		{"get", "/backups/archives"},
		{"delete", "/backups/{backupId}"},
		{"post", "/backups/{backupId}/restore"},

		// 설정
		{"get", "/settings"},
		{"put", "/settings"},
		{"get", "/settings/llm-backend"},
		{"post", "/settings/llm-backend/test"},

		// 노트
		{"get", "/notes"},
		{"post", "/notes"},
		{"get", "/notes/{noteId}"},
		{"put", "/notes/{noteId}"},
		{"post", "/notes/{noteId}/reindex"},
	}

	// 라우터 경로 집합 (라우터 → 스펙 방향)
	routerSet := make(map[string]bool)
	for _, r := range routerRoutes {
		key := r.method + " " + r.path
		routerSet[key] = true
	}

	// 라우터에 있는데 스펙에 없는 것 (라우터 → 스펙)
	routerOnly := []string{}
	for _, r := range routerRoutes {
		key := r.method + " " + r.path
		_ = key // 사용되지 않음
	}

	// OpenAPI 스펙 로드
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	// 라우터의 경로가 스펙에 있는지 확인
	for _, route := range routerRoutes {
		pathKey := route.path
		methods, ok := doc.Paths[pathKey]
		if !ok {
			routerOnly = append(routerOnly, route.method+" "+route.path)
			continue
		}
		if _, ok := methods[route.method]; !ok {
			routerOnly = append(routerOnly, route.method+" "+route.path)
		}
	}

	if len(routerOnly) > 0 {
		t.Errorf("라우터에 있는데 스펙에 없는 오퍼레이션 %d건:\n%s", len(routerOnly), strings.Join(routerOnly, "\n"))
	}

	// 스펙에 있는데 라우터에 없는 것 (스펙 → 라우터)
	specOnly := []string{}
	for path, methods := range doc.Paths {
		for method := range methods {
			if method != "get" && method != "post" && method != "put" && method != "patch" && method != "delete" {
				continue
			}
			key := method + " " + path
			if !routerSet[key] {
				specOnly = append(specOnly, key)
			}
		}
	}

	if len(specOnly) > 0 {
		t.Errorf("스펙에 있는데 라우터에 없는 오퍼레이션 %d건:\n%s", len(specOnly), strings.Join(specOnly, "\n"))
	}
}

// TestOperationsHaveResponses는 각 오퍼레이션이 최소 2개의 응답을 가지는지 검증한다.
func TestOperationsHaveResponses(t *testing.T) {
	data, err := SpecJSON()
	if err != nil {
		t.Fatalf("스펙 읽기 실패: %v", err)
	}

	var doc struct {
		Paths map[string]map[string]struct {
			Responses map[string]json.RawMessage `json:"responses"`
		} `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}

	missing := []string{}
	for path, methods := range doc.Paths {
		for method, methodSpec := range methods {
			if method != "get" && method != "post" && method != "put" && method != "patch" && method != "delete" {
				continue
			}
			if len(methodSpec.Responses) < 2 {
				missing = append(missing, method+" "+path+" (응답 "+string(rune('0'+len(methodSpec.Responses)))+"개)")
			}
		}
	}

	if len(missing) > 0 {
		t.Errorf("응답이 2개 미만인 오퍼레이션 %d건:\n%s", len(missing), strings.Join(missing, "\n"))
	}
}
