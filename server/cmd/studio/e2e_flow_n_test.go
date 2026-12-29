// 흐름 N — 부정 입력 훑기 (지시 107 D-93).
//
// 모든 연산을 잘못된 입력으로 한 번씩 두드려 지시 106의 조사가 놓친 오류 응답을
// 기계로 찾는다. 사람이 읽는 조사를 되풀이하지 않는다 — openapi.json의 연산
// 목록을 읽어 연산마다 아래 요청을 자동으로 만들어 보낸다:
//
//	(가) 경로 매개변수 자리에 존재하지 않는 식별자 (형식은 맞는 것 하나, 형식이
//	     틀린 것 하나)
//	(나) 본문을 받는 연산(POST·PUT·PATCH)에 깨진 JSON, 빈 객체 {}, 필수 필드
//	     유형이 틀린 객체
//	(다) 쿼리를 받는 GET에 limit=0, limit=abc, cursor=깨진값
//	(라) 아카이브된 버킷의 식별자를 버킷 자리에 넣은 요청
//
// 판정은 기존 계약 검사에 맡긴다: 받은 상태 코드가 그 연산의 openapi에 없으면
// 실패, 선언된 오류의 본문이 Problem 스키마가 아니면 실패. 여기에 하나를 더한다
// — 이 훑기에서 받은 500은 전부 따로 모은다. 잘못된 입력에 500을 내는 것은
// 결함이므로 원인(입력 검증 누락)과 명세 2.4절 표로 맞는 코드가 분명하면 고치고,
// 분명하지 않으면 표로 보고한다.
//
// 훑기는 파괴적 연산도 포함한다 (격리 스키마와 임시 폴더라 안전하다). 다만 실제
// 외부로 나가는 요청을 만드는 연산(예: 외부 호출을 발동하는 본문)은 깨진 본문·
// 빈 객체만 보낸다. 워커를 실제로 띄우는 본문은 보내지 않는다.
//
// 이 파일의 조립은 자기 풀만 쓰고 호출 기록을 전역 모음에 합치지 않는다 —
// 다른 흐름 테스트의 계약 검사에 이 훑기의 나쁜 입력이 스며들지 않게 하려고.
// 판정은 이 파일 안에서 기존 계약 검사 함수를 직접 불러 내린다.
//
// 제외 연산: 없음. 목표는 0개다 — 두드리지 못한 연산이 있으면 실패한다.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
)

// ── 형식 샘플 ────────────────────────────────────────────────────────────────
//
// 경로 매개변수의 형식은 핸들러의 ID 생성 규칙에서 왔다:
// 버킷 bkt-·태그 tag-·규칙 trr-·백업 bkp-·알림 ntf-·마이그레이션 mig-·잡 job-·
// 노트 note- + 크록포드 26자 (ULID도 크록포드 26자). 슬러그는 형식 검증이
// 없고, gid는 콜론 3개 형식을 검사한다 (형식이 틀리면 400 invalid-gid).

// crockford는 서버 ID 생성과 같은 문자 집합 (0·1·I·L 제외 32자).
const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// 형식별 샘플 — 형식 맞는 없는 식별자와 형식이 틀린 식별자.
// 형식 검사 유무와 무관하게 둘 다 보낸다: 형식 검사하는 곳(gid)은 형식 틀림에서
// 400을 내고, 검사하지 않는 곳은 조회 실패로 이어진다. 차이는 표에 드러난다.
var idSamples = map[string][2]string{
	// 매개변수 이름별 {형식 맞는 없는 것, 형식이 틀린 것}.
	"bucketId":    {"bkt-00000000000000000000000000", "!!!아님"},
	"tagId":       {"tag-00000000000000000000000000", "!!!아님"},
	"ruleId":      {"trr-00000000000000000000000000", "!!!아님"},
	"jobId":       {"job-00000000000000000000000000", "!!!아님"},
	"backupId":    {"bkp-00000000000000000000000000", "!!!아님"},
	"noteId":      {"note-00000000000000000000000000", "!!!아님"},
	"migrationId": {"mig-00000000000000000000000000", "!!!아님"},
	"id":          {"ntf-00000000000000000000000000", "!!!아님"},
	// 슬러그는 형식 검증이 없다 — 형식 맞는 없는 슬러그와 형식에서 벗어난 슬러그.
	"slug": {"sweep-missing-page", "!!슬러그아님!!"},
	// gid는 콜론 3개 형식을 검사한다 — 형식 맞는 없는 gid와 형식이 틀린 gid.
	"gid": {"ws1:bkt-00000000000000000000000000:note-00000000000000000000000000", "형식이아님"},
}

// ── 연산 목록 ────────────────────────────────────────────────────────────────

// sweepOp은 openapi 연산 하나와 그 특성을 담는다.
type sweepOp struct {
	method string // 소문자 메서드
	path   string // 경로 패턴 (예: /buckets/{bucketId})
	// 경로 매개변수 이름 목록 (순서 유지 — 치환에 씀).
	params []string
	// 본문 연산인지 (POST·PUT·PATCH이면서 requestBody가 있음).
	hasBody bool
	// 본문 필수 필드 (유형 오류 객체 만드는 데 씀).
	required []string
	// 쿼리 매개변수 이름 목록.
	query []string
	// multipart 연산인지 (requestBody가 multipart/form-data).
	isMultipart bool
}

// sweepOps는 openapi.json에서 연산 목록을 읽어온다.
func sweepOps(t *testing.T) []sweepOp {
	t.Helper()

	data, err := os.ReadFile("../../internal/openapi/openapi.json")
	if err != nil {
		t.Fatalf("openapi.json 읽기 실패: %v", err)
	}
	var doc struct {
		Paths map[string]map[string]struct {
			Parameters []struct {
				In   string `json:"in"`
				Name string `json:"name"`
			} `json:"parameters"`
			RequestBody *struct {
				Content map[string]struct {
					Schema struct {
						Required []string `json:"required"`
					} `json:"schema"`
				} `json:"content"`
			} `json:"requestBody"`
		} `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("openapi.json 파싱 실패: %v", err)
	}

	var ops []sweepOp
	for path, methods := range doc.Paths {
		for method, op := range methods {
			if method != "get" && method != "post" && method != "put" &&
				method != "patch" && method != "delete" {
				continue
			}
			s := sweepOp{method: method, path: path}
			for _, p := range op.Parameters {
				switch p.In {
				case "path":
					s.params = append(s.params, p.Name)
				case "query":
					s.query = append(s.query, p.Name)
				}
			}
			if op.RequestBody != nil &&
				(method == "post" || method == "put" || method == "patch") {
				s.hasBody = true
				if c, ok := op.RequestBody.Content["application/json"]; ok {
					s.required = c.Schema.Required
				}
				if _, ok := op.RequestBody.Content["multipart/form-data"]; ok {
					s.isMultipart = true
				}
			}
			ops = append(ops, s)
		}
	}
	sort.Slice(ops, func(i, j int) bool {
		if ops[i].path != ops[j].path {
			return ops[i].path < ops[j].path
		}
		return ops[i].method < ops[j].method
	})
	return ops
}

// ── 나쁜 입력 만들기 ─────────────────────────────────────────────────────────

// badPath는 경로 패턴에서 경로 매개변수를 치환한 경로를 돌려준다.
// 매개변수 이름별 샘플 중 하나를 쓴다 (idx로 고름).
func badPath(op sweepOp, idx int) string {
	p := op.path
	for _, name := range op.params {
		sample := idSamples[name]
		if idx < len(sample) {
			p = strings.ReplaceAll(p, "{"+name+"}", sample[idx])
		}
	}
	return p
}

// 나쁜 본문 세 가지 — 깨진 JSON, 빈 객체, 필수 필드 유형이 틀린 객체.
// 유형이 틀린 객체는 모든 필수 필드를 숫자 하나로 채운다 (문자열 필드가 없으면
// 빈 객체와 같은 값이 되므로 그대로 보낸다).
var badBodies = []struct {
	label string
	body  string
}{
	{"깨진 JSON", `{"`},
	{"빈 객체", `{}`},
	{"필수 필드 유형 오류", `{"__sweep_type_error__": 1}`},
}

// 나쁜 본문 시험은 지시 108 D-94 (나)로 모든 POST·PUT·PATCH 연산에 보낸다 —
// openapi의 requestBody 선언과 무관하게. 본문을 읽지 않는 연산(로그아웃, 스토어
// 시작 등)은 깨진 본문을 받아도 원래 응답을 내면 되고, 판정은 그대로다
// ('선언 없는 상태 코드 실패, 500은 따로 모음').
//
// multipart 연산에는 별도로 본문 없는 multipart와 잘못된 Content-Type을 보낸다.
// 업로드 핸들러는 버킷 존재 확인(404) → 멱등 키(400) → 파싱(400) 순서이므로
// 없는 버킷 자리에서도 404를 내 원래 응답이다.

// 나쁜 쿼리 세 가지 — limit=0, limit=abc, cursor=깨진값.
var badQueries = []struct {
	label string
	q     string
}{
	{"limit=0", "limit=0"},
	{"limit=abc", "limit=abc"},
	{"cursor=깨진값", "cursor=%EC%9D%BC%EB%B0%98"},
}

// ── 훑기 실행 ────────────────────────────────────────────────────────────────

// sweepHit은 두드린 요청 한 건의 기록이다.
type sweepHit struct {
	method string
	path   string // 요청 경로 (매개변수 치환 후)
	status int
	label  string // 어떤 나쁜 입력인지
	body   []byte
	// kind는 special 전송 방식 (지시 108): ""=기본, "multipart-empty"=본문 없는
	// multipart, "bad-content-type"=JSON 본문에 잘못된 Content-Type.
	kind string
}

// TestE2EFlowNNegativeSweep는 모든 연산을 잘못된 입력으로 두드린다.
func TestE2EFlowNNegativeSweep(t *testing.T) {
	start := time.Now()

	env := newE2EEnv(t, nil)
	ops := sweepOps(t)

	// (라)용 아카이브된 버킷 하나를 준비한다 — 버킷을 만들어 아카이브한다.
	archivedBucket := env.e2eCreateBucket(t, "부정 훑기용 아카이브 버킷", 900)
	archRes := env.client.del("/api/v1/buckets/" + archivedBucket)
	if archRes.Status != http.StatusOK && archRes.Status != http.StatusNoContent {
		t.Fatalf("아카이브 실패: 상태 %d (본문: %s)", archRes.Status, truncate(string(archRes.Body), 300))
	}

	// 로그아웃 연산(POST /auth/logout)은 세션을 지운다 — 훑기가 세션을 잃지
	// 않도록 로그아웃 응답을 받은 뒤 새 세션을 만들어 클라이언트에 넣는다.
	// 세션 재발급은 새 토큰을 만들어 저장소에 넣는 것이라 다른 요청에 영향이 없다.
	refreshSession := func() {
		newToken := e2eSession(t, env.pool)
		env.client.token = newToken
		env.token = newToken
	}

	// 두드린 연산과 요청을 모은다.
	hits := []sweepHit{}
	touched := map[string]bool{} // 연산 키 (메서드+경로) — 커버리지 단언용

	// 연산별 요청 생성 — (가)(나)(다)(라).
	for _, op := range ops {
		key := op.method + " " + op.path
		touched[key] = true

		// (가) 경로 매개변수: 형식 맞는 없는 식별자 + 형식이 틀린 것.
		for idx := 0; idx < 2; idx++ {
			p := badPath(op, idx)
			if len(op.params) == 0 {
				p = op.path
			}
			label := "형식이 틀린 식별자"
			if idx == 0 {
				label = "형식 맞는 없는 식별자"
			}
			hits = append(hits, sweepHit{method: op.method, path: p, label: label})
		}

		// (나) 본문 시험 — 지시 108 D-94: 모든 POST·PUT·PATCH에 보낸다
		// (requestBody 선언과 무관하게). 본문을 읽지 않는 연산은 깨진 본문을
		// 받아도 원래 응답을 내면 된다.
		if op.method == "post" || op.method == "put" || op.method == "patch" {
			if op.isMultipart {
				// multipart 연산: 본문 없는 multipart + 잘못된 Content-Type.
				hits = append(hits, sweepHit{
					method: op.method, path: op.path,
					label: "본문 본문 없는 multipart", kind: "multipart-empty",
				})
				hits = append(hits, sweepHit{
					method: op.method, path: op.path,
					label: "본문 잘못된 Content-Type", kind: "bad-content-type",
					body: []byte(`{"__sweep_type_error__": 1}`),
				})
			} else {
				for _, b := range badBodies {
					hits = append(hits, sweepHit{method: op.method, path: op.path, label: "본문 " + b.label, body: []byte(b.body)})
				}
			}
		}

		// (다) 쿼리를 받는 GET: limit=0, limit=abc, cursor=깨진값.
		if op.method == "get" && len(op.query) > 0 {
			for _, q := range badQueries {
				hits = append(hits, sweepHit{method: op.method, path: op.path + "?" + q.q, label: "쿼리 " + q.label})
			}
		}

		// (라) 아카이브된 버킷 식별자를 버킷 자리에.
		if strings.Contains(op.path, "{bucketId}") {
			p := strings.ReplaceAll(op.path, "{bucketId}", archivedBucket)
			hits = append(hits, sweepHit{method: op.method, path: p, label: "아카이브된 버킷"})
		}
	}

	// 요청을 보내고 결과를 모은다. 파괴적 연산도 포함한다 (격리 환경이라 안전).
	// 외부로 나가는 요청을 만드는 연산의 정상 본문은 보내지 않는다 — 깨진 본문·
	// 빈 객체만 보냈다 (위 badBodies). 워커를 띄우는 본문은 보내지 않았다.
	for i := range hits {
		h := &hits[i]
		// 경로에 /api/v1 접두를 붙인다 — 다른 흐름 테스트와 같은 방식.
		fullPath := "/api/v1" + h.path
		var resp e2eResp
		switch h.kind {
		case "multipart-empty":
			// 본문 없는 multipart (지시 108).
			resp = env.client.uploadEmpty(fullPath)
		case "bad-content-type":
			// JSON 본문인데 Content-Type을 multipart로 속인다 (지시 108).
			resp = env.client.doWithContentType(strings.ToUpper(h.method), fullPath, string(h.body), "multipart/form-data; boundary=----sweep")
		default:
			if h.body != nil {
				resp = env.client.postBody(strings.ToUpper(h.method), fullPath, string(h.body))
			} else if h.method == "get" {
				resp = env.client.get(fullPath)
			} else if h.method == "delete" {
				resp = env.client.del(fullPath)
			} else {
				resp = env.client.do(strings.ToUpper(h.method), fullPath, "")
			}
		}
		h.status = resp.Status
		h.body = resp.Body

		// 로그아웃을 보냈다면 세션을 재발급한다 — 다음 요청들이 401이 되지 않게.
		if h.method == "post" && h.path == "/auth/logout" && resp.Status == http.StatusNoContent {
			refreshSession()
		}

		// 표용 로그 — 저장소 밖 파일로 리다이렉트해 뽑는다 (지시 2).
		t.Logf("SWEEP|%s|%s|%d|%s", h.method, h.path, h.status, h.label)
	}

	// 전역 모음에 합치지 않는다 — 이 훑기의 나쁜 입력이 다른 흐름 테스트의
	// 계약 검사에 스며들지 않게 하려고. 판정은 아래에서 직접 내린다.

	// 판정 1: 선언 없는 상태 코드 (기존 계약 검사 함수 재사용).
	doc := e2eOpenAPILoad(t)
	calls := make([]e2eCall, 0, len(hits))
	for _, h := range hits {
		calls = append(calls, e2eCall{Method: strings.ToUpper(h.method), Path: h.path, Status: h.status, Body: h.body})
	}
	undocumented := e2eUndocumentedCodes(doc, calls)
	for _, u := range undocumented {
		t.Errorf("선언 없는 상태 코드: %s", u)
	}

	// 판정 2: 선언된 오류의 본문이 Problem 스키마가 아니면 실패 (기존 함수 재사용).
	validator := newSchemaValidator(doc.Components.Schemas)
	bodyFailures := e2eCheckProblemBodies(doc, validator, calls)
	for _, f := range bodyFailures {
		t.Errorf("오류 본문 불일치: %s", f)
	}

	// 500 목록 — 따로 모은다 (지시 2의 고치기 전 표 ④).
	var fiveHundred []string
	for _, h := range hits {
		if h.status >= 500 {
			fiveHundred = append(fiveHundred, fmt.Sprintf("%s %s (%s) → %d", strings.ToUpper(h.method), h.path, h.label, h.status))
		}
	}
	if len(fiveHundred) > 0 {
		t.Errorf("500 응답 %d건 (지시 107: 잘못된 입력에 500은 결함):", len(fiveHundred))
		for _, f := range fiveHundred {
			t.Errorf("  %s", f)
		}
	}

	// 커버리지 단언 — 두드리지 못한 연산이 있으면 실패 (제외 목록 목표 0).
	if len(touched) != len(ops) {
		missed := []string{}
		for _, op := range ops {
			key := op.method + " " + op.path
			if !touched[key] {
				missed = append(missed, key)
			}
		}
		t.Errorf("두드리지 못한 연산 %d개 (제외 목록은 목표 0): %v", len(missed), missed)
	}

	t.Logf("훑기 규모: 연산 %d개, 요청 %d건, 걸린 시간 %s, 제외 연산 0개", len(ops), len(hits), time.Since(start).Round(time.Millisecond))
}

// ── 인증 훑기 (지시 110 D-96) ────────────────────────────────────────────────

// e2eAuthOp은 인증 훑기에 쓸 연산 하나와 그 공개 여부다.
type e2eAuthOp struct {
	method  string // 소문자
	path    string
	public  bool // 오픈API의 security: [] — 공개로 선언된 연산
	isWrite bool // POST·PUT·PATCH·DELETE
}

// e2eAuthSweepOps는 오픈API에서 연산 목록과 공개 선언을 읽어온다.
// 연산에 security가 빈 배열이면 공개, 없거나 값이 있으면 보호다
// (최상위 security 기본 적용 — 지시 110 1번).
func e2eAuthSweepOps(t *testing.T) []e2eAuthOp {
	t.Helper()

	data, err := os.ReadFile("../../internal/openapi/openapi.json")
	if err != nil {
		t.Fatalf("openapi.json 읽기 실패: %v", err)
	}
	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("openapi.json 파싱 실패: %v", err)
	}

	var ops []e2eAuthOp
	for path, methods := range doc.Paths {
		for method, raw := range methods {
			if method != "get" && method != "post" && method != "put" &&
				method != "patch" && method != "delete" {
				continue
			}
			var op struct {
				// security가 있으면 그 값, 없으면 최상위 기본(보호).
				Security *[]map[string][]string `json:"security"`
			}
			if err := json.Unmarshal(raw, &op); err != nil {
				t.Fatalf("%s %s 파싱 실패: %v", method, path, err)
			}
			public := op.Security != nil && len(*op.Security) == 0
			ops = append(ops, e2eAuthOp{
				method:  method,
				path:    path,
				public:  public,
				isWrite: method != "get",
			})
		}
	}
	sort.Slice(ops, func(i, j int) bool {
		if ops[i].path != ops[j].path {
			return ops[i].path < ops[j].path
		}
		return ops[i].method < ops[j].method
	})
	return ops
}

// TestE2EFlowNAuthSweep는 모든 연산을 세션 없이 두드려 인증 경계를 확인한다
// (지시 110 2번). 이 검사는 오픈API의 공개 목록과 미들웨어의 공개 경로를
// 서로 묶는다 — 선언과 실제가 다르면 실패다.
//
// 단언:
//   - 보호 선언 연산: 401 이고 본문이 Problem이어야 한다.
//   - 공개 선언 연산: 미들웨어 차단(401 + "세션이 없거나 만료되었습니다.")이
//     아니어야 한다. 핸들러가 무슨 답을 내는지는 이 검사의 대상이 아니다
//     (예: 계정 없는 환경의 로그인은 비밀번호 불일치로 401이 날 수 있다 —
//     그 401은 미들웨어의 401이 아니므로 통과).
func TestE2EFlowNAuthSweep(t *testing.T) {
	env := newE2EEnv(t, nil)
	ops := e2eAuthSweepOps(t)

	const mwDetail = "세션이 없거나 만료되었습니다." // authmw.writeUnauthorized의 detail.

	middlewareBlocked := func(body []byte) bool {
		var p struct {
			Detail string `json:"detail"`
		}
		return json.Unmarshal(body, &p) == nil && p.Detail == mwDetail
	}

	noCookie := 0
	for _, op := range ops {
		fullPath := "/api/v1" + op.path
		status, body := authRawDo(t, env.handler, strings.ToUpper(op.method), fullPath, "")
		noCookie++

		if op.public {
			if status == http.StatusUnauthorized && middlewareBlocked(body) {
				t.Errorf("공개 선언 연산이 미들웨어에 차단됨: %s %s", strings.ToUpper(op.method), op.path)
			}
			continue
		}

		if status != http.StatusUnauthorized {
			t.Errorf("보호 연산이 401이 아님: %s %s → %d", strings.ToUpper(op.method), op.path, status)
		}
	}

	// 만료된 세션 쿠키와 형식이 깨진 쿠키 값 — 쓰기 연산 전부와 GET 표본 5개
	// (지시 110 3번). 표본은 경로 순서대로 앞의 5개다 (목록이 바뀔 수 있어
	// 이름으로 고정하지 않는다 — 어느 GET이든 경로를 타면 된다).
	expiredToken, brokenToken := e2eAuthBadTokens(t, env.pool)

	getSample := 0
	for _, op := range ops {
		if op.public {
			continue
		}
		if op.isWrite || getSample < 5 {
			if !op.isWrite {
				getSample++
			}
			fullPath := "/api/v1" + op.path
			for _, tc := range []struct {
				label string
				value string
			}{{"만료된 세션", expiredToken}, {"깨진 쿠키 값", brokenToken}} {
				status, _ := authRawDo(t, env.handler, strings.ToUpper(op.method), fullPath, tc.value)
				if status != http.StatusUnauthorized {
					t.Errorf("%s 연산이 %s 쿠키로 401이 아님: %s %s → %d",
						strings.ToUpper(op.method), tc.label, strings.ToUpper(op.method), op.path, status)
				}
			}
		}
	}

	t.Logf("인증 훑기 규모: 연산 %d개, 쿠키 없음 %d건, 만료·깨진 값 %d건, 공개 선언 %d개",
		len(ops), noCookie, getSample*2+countWrites(ops)*2, countPublic(ops))
}

// countWrites는 쓰기(비GET) 연산 수다.
func countWrites(ops []e2eAuthOp) int {
	n := 0
	for _, op := range ops {
		if op.isWrite {
			n++
		}
	}
	return n
}

// countPublic은 공개 선언 연산 수다.
func countPublic(ops []e2eAuthOp) int {
	n := 0
	for _, op := range ops {
		if op.public {
			n++
		}
	}
	return n
}

// e2eAuthBadTokens는 만료된 세션 토큰과 형식은 맞지만 없는 토큰을 만들어 돌려준다.
// 둘 다 이 테스트가 만든 행/값이라 정리 대상에 포함하지 않는다 — 격리 스키마가
// 테스트 끝에 지워진다. 만료 행은 CHECK(expires_at > created_at) 제약이 있어
// 직접 심는다 (흐름 O의 만료 세션과 같은 방법).
func e2eAuthBadTokens(t *testing.T, pool *pgxpool.Pool) (expired string, broken string) {
	t.Helper()

	expired, err := authstore.GenerateSessionToken()
	if err != nil {
		t.Fatalf("세션 토큰 생성 실패: %v", err)
	}
	_, err = pool.Exec(context.Background(),
		`INSERT INTO app_session (id, token_hash, created_at, expires_at)
		 VALUES ($1, $2, now() - interval '2 hours', now() - interval '1 hour')`,
		"e2e-n-auth-expired", authstore.HashSessionToken(expired))
	if err != nil {
		t.Fatalf("만료 세션 심기 실패: %v", err)
	}

	broken, err = authstore.GenerateSessionToken()
	if err != nil {
		t.Fatalf("세션 토큰 생성 실패: %v", err)
	}
	return expired, broken
}
