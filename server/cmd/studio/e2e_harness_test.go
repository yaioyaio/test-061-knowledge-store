// 조립 경로 통합 테스트 (지시 53) — 실제 서버 조립 경로를 그대로 띄워 사용자 흐름을 밟는다.
//
// 왜 이 테스트가 필요한가: 지금까지 테스트는 핸들러를 하나씩, 노드를 직접 심어
// 검증했다. 그래서 '테스트는 통과하는데 실제 흐름은 틀린' 결함이 뒤늦게 나왔다
// (v0.68 커밋한 노드에 유형·버킷·발췌 미저장, v0.61 링크 201인데 간선 없음,
// 원본 읽기를 서버에 연결하지 않음). 실제 서버를 띄워 확인한 사람이 없었다.
//
// 이 파일은 main.go가 부르는 그 조립 함수(buildApp)를 그대로 불러
// 인증 미들웨어를 포함한 라우터를 만들고, httptest로 HTTP 요청을 보낸다.
// 실제 포트를 띄우지 않는다(httptest만).
//
// 경로: 전부 임시 폴더(t.TempDir)를 넘긴다 — 실제 작업 폴더(ws-local, stores 등)를 쓰지 않는다.
// DB: 기존 통합 테스트와 같은 접속 환경변수(DATABASE_URL)를 쓴다. 값은 읽거나 출력하지 않는다.
// 정리: 테스트가 만든 행만 지운다(t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.
//
// 인증: 계정이 이미 있어 POST /auth/setup은 409('이미 설정됨')로 넘긴다.
// 테스트 세션은 서버가 실제로 쓰는 그 저장소 메서드(authstore.CreateSession — Login이
// 내부적으로 부르는 것과 동일)로 만들고, 미들웨어는 그대로 통과시킨다.
// 계정 행을 지우거나 비밀번호를 바꾸지 않고, 인증 미들웨어를 우회하지 않는다.

package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"

	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingesthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingestrunner"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

// 기본 테스트 DB 접속 문자열 — 기존 통합 테스트들과 같은 값.
const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// e2eEnv는 흐름 테스트가 같이 쓰는 조립 결과·DB 풀·경로다.
//
// 지시 99 D-85: 격리 스키마 하네스(isoEnv)와 하나로 합쳤다. 예전에는 이 구조체가
// 개발 스키마(public)를 쓰고 흐름 G의 isoEnv가 별개로 격리 스키마를 썼다 —
// 같은 조립 코드가 두 벌이었다. 이제 풀 하나를 만드는 코드가 한 곳(e2ePool)뿐이고
// 그 풀은 무작위 이름의 격리 스키마에 고정된다.
type e2eEnv struct {
	pool    *pgxpool.Pool
	schema  string // e2e_iso_ + 12자 (지시 99 D-85)
	handler http.Handler
	paths   AppPaths
	root    string
	token   string
	client  e2eClient
	// calls — 호출 기록 (지시 66 H1). 클라이언트가 모든 호출을 남긴다.
	calls *e2eCallLog
	// parent은 정리를 등록할 부모 테스트다.
	// 하위 테스트(t.Run)에 정리를 등록하면 그 단계가 끝날 때 지워지므로
	// 다음 단계가 읽을 자료가 사라진다 — 부모에 등록해야 흐름 전체가 산다.
	parent *testing.T
}

// e2eTempPaths는 조립에 넘길 폴더 경로와 그 루트를 임시 폴더로 만들어 돌려준다.
//
// AppPaths 의 모든 키를 채워야 한다 (지시 78 D-64). 하나라도 비우면 조립이 기본값을
// 쓰고 그 기본값은 상대 경로라서 테스트의 현재 폴더(패키지 폴더) 기준이 된다 —
// 실제로 호스트 가드 테스트가 Paths 를 비워 넘겨 서버 패키지에 ws-local/notes 가
// 생겼다. 기본값은 서버 동작용이지 테스트용이 아니다.
// 폴더까지 만들어 둔다 — 조립 일부가 폴더 유무로 갈라지지 않게 하려고다.
// 루트를 같이 돌려주는 이유는 흐름 테스트가 그 아래에 파일을 심기 때문이다 —
// 경로와 루트가 다른 임시 폴더면 심은 자리를 못 찾는다.
func e2eTempPaths(t *testing.T) (AppPaths, string) {
	t.Helper()

	root := t.TempDir()
	paths := AppPaths{
		StoresDir:  filepath.Join(root, "stores"),
		NotesDir:   filepath.Join(root, "ws-local", "notes"),
		LinksDir:   filepath.Join(root, "ws-local", "links"),
		UploadsDir: filepath.Join(root, "uploads"),
		BackupRoot: filepath.Join(root, "backups"),
		RelateBin:  "relate",
	}
	for _, dir := range []string{paths.StoresDir, paths.NotesDir, paths.LinksDir, paths.UploadsDir, paths.BackupRoot} {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			t.Fatalf("임시 폴더 생성 실패: %v", err)
		}
	}
	return paths, root
}

// newE2EEnv는 조립을 임시 폴더로 띄운다. runner가 nil이면 기본 ExecRunner를 쓴다.
func newE2EEnv(t *testing.T, runner ingesthandler.JobRunner) *e2eEnv {
	t.Helper()

	paths, root := e2eTempPaths(t)

	pool, schema := e2eIsolatedPool(t)
	token := e2eSession(t, pool)

	app, err := buildApp(AppConfig{
		Pool:    pool,
		Log:     logging.New(),
		BaseCtx: context.Background(),
		Paths:   paths,
		Runner:  runner,
	})
	if err != nil {
		t.Fatalf("조립 실패: %v", err)
	}
	t.Cleanup(app.Cleanup)

	env := &e2eEnv{
		pool:    pool,
		schema:  schema,
		handler: app.Handler,
		paths:   paths,
		root:    root,
		token:   token,
		calls:   &e2eCallLog{},
		parent:  t,
	}
	env.client = e2eClient{t: t, handler: app.Handler, token: token, calls: env.calls}
	return env
}

// e2eAssembleWithWorker는 실제 워커 실행기를 조립에 넣어 띄운다 (흐름 B, 지시 53 T3).
//
// 흐름 A와 같은 임시 폴더·세션·정리를 쓰되, 실행기 자리만 실제 ExecRunner로 채운다.
// 실행기는 환경변수 대신 Config로 받는다 — 테스트가 python3 경로와 워커 폴더를 지정해서다.
// REPO_ROOT는 환경변수로 넘긴다: 실행기가 자식 프로세스에 통과시키는 목록에 있어서다.
func e2eAssembleWithWorker(t *testing.T, pythonBin, workerDir string) *e2eEnv {
	t.Helper()

	paths, root := e2eTempPaths(t)

	pool, schema := e2eIsolatedPool(t)
	token := e2eSession(t, pool)

	// 지시 99 D-85 (나) — 워커는 자식 프로세스라 풀을 물려받을 수 없다.
	// 접속 문자열을 다루지 않고 스키마 이름만 넘긴다: 값이 있으면 워커가 접속
	// 직후 search_path를 그 스키마로 고정한다. 이 값이 워커 환경에 도달하는지가
	// 이 테스트의 핵심이며, 도달하지 않으면 워커는 개발 스키마를 본다(= 실패).
	t.Setenv("STUDIO_DB_SCHEMA", schema)

	// 워커는 접속 문자열을 자기 환경에서 읽는다(실행기는 이 값을 통과시킨다).
	// 호출자가 매번 설정하지 않아도 되도록 여기서 채운다 — 값은 읽거나 출력하지 않는다.
	if os.Getenv("DATABASE_URL") == "" {
		t.Setenv("DATABASE_URL", testDatabaseURL)
	}

	// 실행기를 직접 만들어 넘긴다 — 조립이 만들면 환경변수만 보므로 테스트가 지정할 수 없다.
	// 정리(자식 프로세스 종료)는 이 테스트가 맡는다: 조립은 넘겨받은 실행기를 종료하지 않는다.
	runner := ingestrunner.NewExecRunner(ingestrunner.Config{
		PythonBin: pythonBin,
		WorkerDir: workerDir,
		Pool:      ingestrunner.NewPGPool(pool),
		Log:       logging.New(),
		BaseCtx:   context.Background(),
		Notifier:  ntfstore.New(pool),
		Retention: 30,
		// 지시 58 D-44: 조립이 하듯 노트 루트를 절대 경로로 주입한다 —
		// 실행기가 워커 환경에 NOTES_ROOT로 항상 넘긴다.
		NotesRoot: filepath.Join(root, "ws-local", "notes"),
	})
	t.Cleanup(runner.Shutdown)

	app, err := buildApp(AppConfig{
		Pool:    pool,
		Log:     logging.New(),
		BaseCtx: context.Background(),
		Paths:   paths,
		Runner:  runner,
	})
	if err != nil {
		t.Fatalf("조립 실패: %v", err)
	}
	t.Cleanup(app.Cleanup)

	env := &e2eEnv{
		pool:    pool,
		schema:  schema,
		handler: app.Handler,
		paths:   paths,
		root:    root,
		token:   token,
		calls:   &e2eCallLog{},
		parent:  t,
	}
	env.client = e2eClient{t: t, handler: app.Handler, token: token, calls: env.calls}
	return env
}

// e2eIsolatedPool은 흐름 테스트가 쓸 격리 스키마 풀을 반환한다 (지시 99 D-85).
// 스키마 이름은 무작위이고, 테스트가 끝나면 지워진다.
//
// 예전의 e2ePool은 개발 스키마(public)에 직접 붙었다. 그래서 테스트가 만든 행을
// 지우는 정리를 봐도 개발 DB가 항상 같은 상태로 남지 보장이 없었다.
// 이제 풀을 여는 코드가 이 함수 하나뿐이고, 이 함수는 testdb를 쓴다.
// 가드(testdb/isolation_guard_test.go)가 cmd/studio의 직접 접속을 막는다.
func e2eIsolatedPool(t *testing.T) (*pgxpool.Pool, string) {
	t.Helper()
	return testdb.NewIsolatedWithName(t)
}

// 지시 99 D-85: 여기 있던 e2ePool(개발 스키마에 직접 붙던 풀 만들기)을 지웠다.
// 풀을 여는 코드는 e2eIsolatedPool 하나뿐이고 그건 testdb를 쓴다.
// 접속 문자열을 읽는 코드도 함께 사라졌다 — 개발 스키마 접속은 testdb에만 남는다.

// e2eSession은 테스트용 세션 토큰을 만들어 반환한다.
//
// 서버가 실제로 쓰는 저장소 메서드로 세션 행을 만든다 (authstore.Store.CreateSession —
// Login이 내부적으로 부르는 것과 같은 호출). 그래서 미들웨어는 정상 경로를 그대로
// 태우고, 우회 코드가 필요 없다. 만든 세션 행은 정리한다(테스트가 만든 행).
// 계정 행(app_user)은 건드리지 않는다 — 지우지도, 비밀번호를 바꾸지도 않는다.
func e2eSession(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()

	store := authstore.New(pool)
	token, err := authstore.GenerateSessionToken()
	if err != nil {
		t.Fatalf("세션 토큰 생성 실패: %v", err)
	}
	if _, err := store.CreateSession(context.Background(), token, time.Hour); err != nil {
		t.Fatalf("테스트 세션 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_ = store.DeleteSession(context.Background(), token)
	})

	// 미들웨어가 실제로 통과시키는지 조립 전에 확인해 둔다 —
	// 뒤 단계의 401은 '흐름 결함'이고, 여기 실패는 '세션 준비 결함'이라 구별해야 한다.
	if got := store.ValidateToken(context.Background(), token); got == "" {
		t.Fatal("테스트 세션 검증 실패 — 미들웨어가 통과시키지 못함")
	}
	return token
}

// ── 호출 기록 (지시 66 H1) ────────────────────────────────────────────────

// e2eCall은 클라이언트가 부른 호출 한 건의 기록이다.
// 패턴은 요청 경로를 그대로 담고, 계약 테스트가 openapi 경로와 매칭한다.
type e2eCall struct {
	Method string
	Path   string
	Status int
	Body   []byte
	// ReqBody는 요청 본문이다 (지시 108 D-94 — 2xx 요청의 본문 검증용).
	// 요청 본문이 없으면 nil.
	ReqBody []byte
}

// 호출 기록 모음 — 흐름 테스트 전체가 공유한다 (정렬은 테스트가 한다).
type e2eCallLog struct {
	calls []e2eCall
}

// e2eEnv에 기록을 붙인다.
func (e *e2eEnv) callLog() *e2eCallLog {
	if e.calls == nil {
		e.calls = &e2eCallLog{}
	}
	return e.calls
}

// record는 호출 한 건을 기록한다 (2xx만 아니라 전부 — 비 2xx는 계약 검사가 걸러낸다).
func (l *e2eCallLog) record(method, path string, status int, body []byte) {
	l.calls = append(l.calls, e2eCall{Method: method, Path: path, Status: status, Body: body})
}

// recordWithBody는 요청 본문까지 기록한다 (지시 108 D-94 — 2xx 요청 본문 검증용).
func (l *e2eCallLog) recordWithBody(method, path string, status int, reqBody, body []byte) {
	l.calls = append(l.calls, e2eCall{Method: method, Path: path, Status: status, Body: body, ReqBody: reqBody})
}

// ── HTTP 호출 헬퍼 ──────────────────────────────────────────────────────────

// e2eResp는 응답 상태와 본문, 그리고 헤더 일부를 담는다.
//
// 헤더를 담는 이유 (지시 100 D-86): 로그인 잠금은 Retry-After 헤더로 언제
// 다시 보내면 되는지 알려준다. 예전에는 상태와 본문만 봐서 그 헤더를
// 검사할 수가 없었다 — 헤더가 사라져도 아무도 모른다.
// 모든 헤더가 아니라 필요한 것만 남긴다(전부를 담으면 응답마다 커진다).
type e2eResp struct {
	Status  int
	Body    []byte
	Headers []string // 남길 헤더 이름 (예: "Retry-After")
	values  http.Header
}

// Header는 남긴 헤더 중 값 하나를 돌려준다. 없으면 빈 문자열.
func (r e2eResp) Header(name string) string {
	if r.values == nil {
		return ""
	}
	return r.values.Get(name)
}

// keepHeaders는 응답에서 남길 헤더 이름 목록이다.
//
// 전체를 남기지 않는 이유: 응답마다 헤더 사본을 들고 있으면 흐름이 길어질 때
// 메모리가 늘고, 남는 헤더가 많으면 단언 대상이 흐려진다. 지금 필요한 것은
// 로그인 잠금의 Retry-After 한 개다 — 새 헤더 검사가 생기면 여기 이름을 더한다.
var keepHeaders = []string{"Retry-After"}

// JSON은 본문을 map으로 풀었다. 풀지 못하면 실패한다(단언 대상이 깨졌다는 뜻).
func (r e2eResp) JSON(t *testing.T) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(r.Body, &out); err != nil {
		t.Fatalf("응답 본문을 JSON으로 풀 수 없음: %v (본문: %s)", err, truncate(string(r.Body), 400))
	}
	return out
}

// Arr는 키의 배열 값을 map 슬라이스로 돌려준다.
func (r e2eResp) Arr(t *testing.T, key string) []map[string]any {
	t.Helper()
	raw, ok := r.JSON(t)[key]
	if !ok {
		t.Fatalf("응답에 %q 칸이 없음 (본문: %s)", key, truncate(string(r.Body), 400))
	}
	list, ok := raw.([]any)
	if !ok {
		t.Fatalf("%q 칸이 배열이 아님: %v", key, raw)
	}
	out := make([]map[string]any, 0, len(list))
	for _, item := range list {
		m, ok := item.(map[string]any)
		if !ok {
			t.Fatalf("%q 항목이 객체가 아님: %v", key, item)
		}
		out = append(out, m)
	}
	return out
}

// e2eClient는 세션 쿠키를 실은 요청을 보낸다.
type e2eClient struct {
	t       *testing.T
	handler http.Handler
	token   string
	// calls — 호출 기록 (지시 66 H1). nil이면 기록하지 않는다.
	calls *e2eCallLog
}

// do는 본문을 보내고 응답을 받는다. body가 빈 문자열이면 본문을 보내지 않는다.
func (c e2eClient) do(method, path, body string) e2eResp {
	c.t.Helper()

	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rdr)
	// 지시 62 D-48: 호스트 가드가 있으므로 기본 Host(example.com)가 아니라
	// 허용 목록에 있는 127.0.0.1을 넣는다 (기존 단언은 바꾸지 않는다).
	req.Host = "127.0.0.1"
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	// 지정한 헤더만 사본에 남긴다 (전체를 들고 있지 않으려고).
	kept := http.Header{}
	for _, name := range keepHeaders {
		if v := rec.Header().Get(name); v != "" {
			kept.Set(name, v)
		}
	}
	resp := e2eResp{
		Status:  rec.Code,
		Body:    rec.Body.Bytes(),
		Headers: keepHeaders,
		values:  kept,
	}
	if c.calls != nil {
		// 지시 108 D-94: 요청 본문도 함께 기록한다 (2xx 요청 본문 검증용).
		c.calls.recordWithBody(method, path, rec.Code, []byte(body), resp.Body)
	}
	return resp
}

// get은 본문 없는 조회다.
func (c e2eClient) get(path string) e2eResp { return c.do(http.MethodGet, path, "") }

// post는 JSON 본문 전송이다.
func (c e2eClient) post(path string, body map[string]any) e2eResp {
	c.t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		c.t.Fatalf("요청 본문 직렬화 실패: %v", err)
	}
	return c.do(http.MethodPost, path, string(data))
}

// postBody는 임의 본문을 그대로 보낸다 (삭제 확인 등 비표준 메서드 본문용).
func (c e2eClient) postBody(method, path, body string) e2eResp {
	return c.do(method, path, body)
}

// doWithContentType는 본문을 지정한 Content-Type으로 보낸다 (지시 108).
// 부정 입력 훑기가 '잘못된 Content-Type'을 만들 때 쓴다 — 예: JSON 본문인데
// Content-Type을 multipart/form-data로 속이는 요청.
func (c e2eClient) doWithContentType(method, path, body, contentType string) e2eResp {
	c.t.Helper()

	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Host = "127.0.0.1"
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	resp := e2eResp{Status: rec.Code, Body: rec.Body.Bytes()}
	if c.calls != nil {
		c.calls.record(method, path, rec.Code, resp.Body)
	}
	return resp
}

// uploadEmpty는 파일 파트가 없는 multipart 요청을 보낸다 (지시 108).
// 부정 입력 훑기가 '본문 없는 multipart'를 만들 때 쓴다 — 바디는 multipart
// 경계만 있고 파일 필드가 없어 핸들러는 '파일이 필요합니다' 400을 낸다.
func (c e2eClient) uploadEmpty(path string) e2eResp {
	c.t.Helper()

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	if err := w.Close(); err != nil {
		c.t.Fatalf("멀티파트 닫기 실패: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, path, &buf)
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	resp := e2eResp{Status: rec.Code, Body: rec.Body.Bytes()}
	if c.calls != nil {
		c.calls.record(http.MethodPost, path, rec.Code, resp.Body)
	}
	return resp
}

// del은 DELETE 요청이다.
func (c e2eClient) del(path string) e2eResp { return c.do(http.MethodDelete, path, "") }

// delBody는 본문을 싣는 DELETE다 — 완전 삭제 2단계 확인이 본문을 쓴다.
func (c e2eClient) delBody(method, path, body string) e2eResp {
	return c.do(method, path, body)
}

// upload는 멀티파트 문서 업로드다 (필드 'files').
func (c e2eClient) upload(path string, files map[string]string) e2eResp {
	c.t.Helper()

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for name, content := range files {
		part, err := w.CreateFormFile("files", name)
		if err != nil {
			c.t.Fatalf("멀티파트 파트 생성 실패: %v", err)
		}
		if _, err := part.Write([]byte(content)); err != nil {
			c.t.Fatalf("멀티파트 쓰기 실패: %v", err)
		}
	}
	if err := w.Close(); err != nil {
		c.t.Fatalf("멀티파트 닫기 실패: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, path, &buf)
	// 지시 62 D-48: 호스트 가드 — 허용 목록에 있는 Host를 넣는다.
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	resp := e2eResp{Status: rec.Code, Body: rec.Body.Bytes()}
	if c.calls != nil {
		c.calls.record(http.MethodPost, path, rec.Code, resp.Body)
	}
	return resp
}

// ── 단언 헬퍼 ───────────────────────────────────────────────────────────────

// wantStatus는 기대 상태 코드가 아니면 실패한다 — 본문 일부도 실어 어디에서 어긋났는지 보여준다.
func (r e2eResp) wantStatus(t *testing.T, want int, when string) {
	t.Helper()
	if r.Status != want {
		t.Fatalf("%s: 상태 코드 = %d, 기대 %d (본문: %s)", when, r.Status, want, truncate(string(r.Body), 500))
	}
}

// wantStr은 객체의 문자열 칸 값이 기대와 같은지 본다.
func (r e2eResp) wantStr(t *testing.T, obj map[string]any, key, want, when string) {
	t.Helper()
	got, ok := obj[key]
	if !ok {
		t.Fatalf("%s: 응답에 %q 칸이 없음 (본문: %s)", when, key, truncate(string(r.Body), 500))
	}
	s, ok := got.(string)
	if !ok {
		t.Fatalf("%s: %q 칸이 문자열이 아님: %v", when, key, got)
	}
	if s != want {
		t.Fatalf("%s: %s = %q, 기대 %q", when, key, s, want)
	}
}

// num은 객체의 숫자 칸을 float64로 돌려준다.
func num(t *testing.T, obj map[string]any, key string) float64 {
	t.Helper()
	got, ok := obj[key]
	if !ok {
		t.Fatalf("응답에 %q 칸이 없음", key)
	}
	f, ok := got.(float64)
	if !ok {
		t.Fatalf("%q 칸이 숫자가 아님: %v", key, got)
	}
	return f
}

// str은 객체의 문자열 칸을 돌려준다.
func str(t *testing.T, obj map[string]any, key string) string {
	t.Helper()
	got, ok := obj[key]
	if !ok {
		t.Fatalf("응답에 %q 칸이 없음 (본문: %v)", key, obj)
	}
	s, ok := got.(string)
	if !ok {
		t.Fatalf("%q 칸이 문자열이 아님: %v", key, got)
	}
	return s
}

// truncate는 오류 메시지에 싣기 위해 본문을 잘른다.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// ── 데이터 정리 ─────────────────────────────────────────────────────────────

// e2eCreateBucket은 HTTP로 버킷을 만들고 정리를 등록한다.
// 흐름의 첫 단계를 실제 HTTP로 태워야 '조립이 맞다'는 결론이 성립한다.
// 정리는 부모 테스트에 등록한다 — 하위 단계가 끝나버리면 다음 단계가 읽을 자료가 없다.
func (e *e2eEnv) e2eCreateBucket(t *testing.T, name string, sortOrder int) string {
	t.Helper()

	res := e.client.post("/api/v1/buckets/", map[string]any{
		"name":       name,
		"ingestMode": "manual",
		"sortOrder":  sortOrder,
	})
	res.wantStatus(t, http.StatusCreated, "버킷 생성")

	id := str(t, res.JSON(t), "id")
	if id == "" {
		t.Fatalf("버킷 생성 응답에 id가 없음: %s", truncate(string(res.Body), 300))
	}

	e.parent.Cleanup(func() { e.cleanupBucket(id) })
	return id
}

// e2eCreateTag는 태그를 만들고 정리를 등록한다 (e2eCreateBucket과 같은 이유).
func (e *e2eEnv) e2eCreateTag(t *testing.T, name string) string {
	t.Helper()

	res := e.client.post("/api/v1/tags/", map[string]any{"name": name})
	res.wantStatus(t, http.StatusCreated, "태그 생성")

	id := str(t, res.JSON(t), "id")
	if id == "" {
		t.Fatalf("태그 생성 응답에 id가 없음: %s", truncate(string(res.Body), 300))
	}

	e.parent.Cleanup(func() {
		_ = e.client.del("/api/v1/tags/" + id)
	})
	return id
}

// cleanupBucket은 버킷과 그 파생 행을 지운다 — 테스트가 만든 행만.
func (e *e2eEnv) cleanupBucket(bucketID string) {
	c := context.Background()
	_, _ = e.pool.Exec(c, "DELETE FROM review_item WHERE bucket_id = $1", bucketID)
	_, _ = e.pool.Exec(c, "DELETE FROM ingest_job WHERE bucket_id = $1", bucketID)
	_, _ = e.pool.Exec(c, "DELETE FROM bucket_store WHERE bucket_id = $1", bucketID)
	_, _ = e.pool.Exec(c, "DELETE FROM notification WHERE target_params ->> 'bucketId' = $1", bucketID)
	_, _ = e.pool.Exec(c, "DELETE FROM migration WHERE target_bucket = $1", bucketID)
	// 태그 부여는 gid를 가리켜 버킷과 별개 표다 — 이 버킷 노드의 부여만 지운다.
	_, _ = e.pool.Exec(c,
		"DELETE FROM tag_assignment WHERE target_gid LIKE '%:'||$1||':%'", bucketID)
	_, _ = e.pool.Exec(c, "DELETE FROM bucket WHERE id = $1", bucketID)
	// 스토어 파일은 임시 폴더 안이라 폴더 정리로 지워지지만,
	// 버킷 행만 남아 있으면 다음 실행의 목록 조회에 섞이므로 파일도 지운다.
	_ = os.Remove(filepath.Join(e.paths.StoresDir, bucketID+".rl"))
}

// e2eDetGID는 결정적 gid를 만든다 (지시 60 D-46) — 워커의 make_etl_gid와
// 같은 결과를 내야 한다: SHA-256('{워크스페이스}\n{버킷}\n{source_id}')의
// 앞 16바이트를 첫 바이트 상위 2비트 클리어 후 크로포드 Base32 26자로.
// 서버 코드에 같은 계산이 없어(테스트 전용) 하네스 안에만 둔다.
func e2eDetGID(wsID, bucketID, nodeType, sourceID string) string {
	digest := sha256.Sum256([]byte(wsID + "\n" + bucketID + "\n" + sourceID))
	raw := make([]byte, 16)
	copy(raw, digest[:16])
	raw[0] &= 0x3F

	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	var value uint
	for _, b := range raw {
		value = value<<8 | uint(b)
	}
	value <<= 2 // 130비트
	out := make([]byte, 26)
	for i := 0; i < 26; i++ {
		out[i] = alphabet[(value>>(130-5*(i+1)))&31]
	}
	return wsID + ":" + bucketID + ":" + nodeType + "-" + string(out)
}

// e2eDocGID는 문서·노트 추출 노드의 결정적 gid를 만든다 (지시 60 D-46) —
// 워커의 make_doc_gid와 같은 규칙: source_id는
// '{kind}\n{원본 식별자}\n{유형}\n{정규화한 라벨}'. 원본 식별자는 노트는
// source_ref 그대로, 문서는 파일명(잡 ID 제외). 라벨은 NFC·공백 압축·casefold.
var nfc = norm.NFC

func e2eDocGID(wsID, bucketID, kind, sourceRef, nodeType, label string) string {
	original := sourceRef
	if kind == "document" {
		original = filepath.Base(sourceRef)
	}
	normalized := strings.ToLower(strings.Join(strings.Fields(label), " "))
	// 유니코드 NFC — 워커(unicodedata.normalize)와 같은 정규화.
	normalized, _, _ = transform.String(nfc, normalized)
	return e2eDetGID(wsID, bucketID, nodeType, kind+"\n"+original+"\n"+nodeType+"\n"+normalized)
}

// waitFor는 조건이 참이 될 때까지 0.5초 간격으로 기다린다 (최대 limit).
func waitFor(t *testing.T, limit time.Duration, cond func() bool) bool {
	t.Helper()

	deadline := time.Now().Add(limit)
	for {
		if cond() {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(500 * time.Millisecond)
	}
}

// ── 가짜 워커 실행기 (흐름 A 전용) ───────────────────────────────────────────

// mdPreviewRunner는 워커 대신 미리보기 JSON을 써 넣는 가짜 실행기다 (지시 53 T2).
//
// 실제 워커(python3 -m studio_ingest run)의 자리마다 이 실행기가 선다:
// 잡의 source_ref를 읽어 업로드된 .md 원본을 열고, 원본에 실제로 있는 문장을
// 발췌로 싣는 노드 3개(EXTRACTED·INFERRED·AMBIGUOUS)의 미리보기를 저장하고
// 상태를 preview_ready로 바꾼다.
//
// 발췌를 원본에서 가져오므로 뒤 단계의 '원문 맥락이 원본과 일치' 단언이
// 성립한다 — 가짜지만 검증 가능한 흐름을 만든다.
// LLM은 부르지 않는다(지시: LLM 호출 금지) — 추출은 원본 문장 분할로 대신한다.
type mdPreviewRunner struct {
	pool       *pgxpool.Pool
	uploadsDir string
	// notesDir — 조립의 노트 루트. 노트 잡(kind=note)의 원본을 여기서 읽는다
	// (지시 59 Z3: 흐름 C). 비어 있으면 노트 잡도 업로드 폴더에서 찾는다 (기존 동작).
	notesDir string
}

// Start는 잡 1건의 미리보기를 만든다 (실제 실행기와 같이 즉시 반환하지 않고
// 여기서 끝낸다 — 테스트는 업로드 응답 뒤에 미리보기 단계를 명시적으로 부른다).
func (r mdPreviewRunner) Start(jobID string) {
	ctx := context.Background()

	var sourceRef, kind string
	if err := r.pool.QueryRow(ctx,
		"SELECT source_ref, kind FROM ingest_job WHERE id = $1", jobID).
		Scan(&sourceRef, &kind); err != nil {
		return
	}

	text := r.readSource(sourceRef, kind)
	nodes := buildPreviewNodes(r.pool, ctx, jobID, sourceRef, text)

	preview, err := json.Marshal(map[string]any{"nodes": nodes})
	if err != nil {
		return
	}
	_, _ = r.pool.Exec(ctx,
		"UPDATE ingest_job SET preview = $1::jsonb, state = 'preview_ready'::job_state WHERE id = $2",
		string(preview), jobID)
}

// readSource는 업로드 루트 기준 상대 경로에서 원본을 읽는다.
// 워커의 읽기 규칙과 같은 방향(절대 경로 거부)을 따른다 — 테스트는 임시 폴더만 쓴다.
// 노트 잡(kind=note)은 조립의 노트 루트에서 읽는다 (지시 59 Z3 — 실제 워커도
// NOTES_ROOT와 조립 노트 루트를 같은 폴더로 본다). 문서 잡 동작은 그대로다.
func (r mdPreviewRunner) readSource(sourceRef, kind string) string {
	if sourceRef == "" || filepath.IsAbs(sourceRef) {
		return ""
	}
	root := r.uploadsDir
	if kind == "note" && r.notesDir != "" {
		root = r.notesDir
	}
	data, err := os.ReadFile(filepath.Join(root, sourceRef))
	if err != nil {
		return ""
	}
	return string(data)
}

// e2ePreviewNode는 가짜 실행기가 쓰는 미리보기 노드다.
type e2ePreviewNode struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	Excerpt       string  `json:"excerpt"`
}

// 문장 단위 분할 — 마침표·물음표·느낌표 뒤에서 나눈다 (한글·영문 모두).
var sentenceRe = regexp.MustCompile(`[^。！？\.\!\?\n]+[。！？\.\!\?]?`)

// buildPreviewNodes는 원본 문장에서 노드 3개를 만든다.
// 유형은 Decision·Concept·Concept, 발췌는 원본 문장 그대로, 신뢰도는
// EXTRACTED 0.9 / INFERRED 0.6 / AMBIGUOUS 0.3 (검수 큐 대상은 AMBIGUOUS 하나).
//
// 라벨은 업로드 파일명과 발췌 문장에서 따온다 — 검색은 n.name(라벨)에서
// 찾으므로 버킷마다 서로 다른 검색어로 자기 노드만 집어 확인할 수 있게 해서다.
// 라벨에 발췌를 싣는 이유: 결정적 gid(지시 60 D-46)의 근거가 '{유형}\n{정규화한
// 라벨}'이라, 같은 원본·같은 발췌는 언제나 같은 gid가 된다(재인덱스 중복 방지).
func buildPreviewNodes(pool *pgxpool.Pool, ctx context.Context, jobID, sourceRef, text string) []e2ePreviewNode {
	var wsID, bucketID string
	if err := pool.QueryRow(ctx,
		"SELECT b.workspace_id, b.id FROM bucket b JOIN ingest_job j ON j.bucket_id = b.id WHERE j.id = $1",
		jobID).Scan(&wsID, &bucketID); err != nil {
		return nil
	}

	sentences := make([]string, 0, 4)
	for _, m := range sentenceRe.FindAllString(text, -1) {
		s := strings.TrimSpace(m)
		if s != "" {
			sentences = append(sentences, s)
		}
	}
	if len(sentences) == 0 {
		sentences = append(sentences, "원본에 문장이 없음")
	}

	// 노드 3개 — 둘째 문장부터 발췌를 쓴다.
	// 첫 문장을 건너뛰는 이유: 원문 맥락(지시 44 D-37)은 발췌 앞·뒤 문장을 원본에서
	// 찾아야 하는데 첫 문장은 앞 문장이 없어서 확인이 안 된다.
	pick := func(i int) string { return sentences[(i+1)%len(sentences)] }

	// 검색어 겸 접두 — 확장자를 벗긴 파일명.
	stem := strings.TrimSuffix(filepath.Base(sourceRef), filepath.Ext(sourceRef))
	if stem == "" {
		stem = "원본"
	}

	// 지시 60 D-46: 결정적 gid — 노트 잡은 원본 식별자가 source_ref 그대로,
	// 문서는 파일명(잡 ID 제외). 라벨에 발췌를 싣므로 문장이 같으면 gid도 같다.
	kind := "document"
	if strings.HasPrefix(sourceRef, bucketID+"/") {
		kind = "note"
	}

	mk := func(idx int, kindLabel, typ, tag string, conf float64) e2ePreviewNode {
		// 라벨은 파일명(stem)과 발췌만으로 만든다 — 유형 접두를 싣지 않는 이유:
		// 같은 문장이 유형이 다른 노드 자리로 밀려와도 라벨(따라서 gid)이
		// 같아야 MERGE가 중복을 막는다 (지시 60 D-46).
		label := stem + " " + pick(idx)
		_ = kindLabel
		return e2ePreviewNode{
			GID:           e2eDocGID(wsID, bucketID, kind, sourceRef, typ, label),
			Label:         label,
			Type:          typ,
			ConfidenceTag: tag,
			Confidence:    conf,
			// Source는 실제 워커와 같이 source_ref 그대로(업로드 루트 기준 상대 경로)다.
			// 원문 맥락 조회(지시 44 D-37)가 이 값으로 {업로드 루트}/{jobId}/{파일명}을 찾기 때문에,
			// 파일명만 넣으면 "원본 파일을 찾을 수 없음"이 된다 (실제 워커도 상대 경로를 넣는다).
			Source:  sourceRef,
			Excerpt: pick(idx),
		}
	}

	return []e2ePreviewNode{
		mk(0, "결정", "Decision", "EXTRACTED", 0.9),
		mk(1, "개념", "Concept", "INFERRED", 0.6),
		mk(2, "모호", "Concept", "AMBIGUOUS", 0.3),
	}
}

// pagingBody는 목록 쪽 나누기 응답의 이 부분만 읽는다.
type pagingBody struct {
	Items      []map[string]any `json:"items"`
	NextCursor *string          `json:"nextCursor"`
	HasMore    bool             `json:"hasMore"`
}

// getAllItems는 목록 응답을 끝까지 읽어 한 배열로 합친다 (지시 97 D-83).
//
// 목록 연산에 쪽 나누기가 붙어 기본 50으로 잘린다. 예전에는 전부 나왔으므로
// "목록에 있는가"를 보던 검사가 한 쪽만 읽고 실패했다 — 기대를 바꾸는 대신
// 전부 읽는다. 쪽 수 상한은 두어 서버 고장에서 멈추지 않게 한다.
// 목록을 읽는 쪽만 요구한다 — 격리 스키마 환경과 일반 환경이 둘 다 쓴다.
type listGetter interface{ get(path string) e2eResp }

func getAllItems(t *testing.T, client listGetter, path string) []map[string]any {
	t.Helper()

	out := []map[string]any{}
	cursor := ""
	for round := 0; round < 1000; round++ {
		url := path
		if cursor != "" {
			sep := "?"
			if strings.Contains(path, "?") {
				sep = "&"
			}
			url = path + sep + "cursor=" + cursor
		}
		res := client.get(url)
		res.wantStatus(t, http.StatusOK, "목록 쪽")
		var body pagingBody
		if err := json.Unmarshal(res.Body, &body); err != nil {
			t.Fatalf("목록 응답을 읽지 못했다: %v", err)
		}
		out = append(out, body.Items...)
		if !body.HasMore {
			return out
		}
		if body.NextCursor == nil {
			t.Fatalf("더 있다고 하면서 커서가 없다: %s", path)
		}
		cursor = *body.NextCursor
	}
	t.Fatalf("목록 쪽 수 상한에 닿았다: %s", path)
	return nil
}

// postWithHeader는 멱등 키 헤더를 붙인 JSON 전송이다 (지시 98 D-84).
//
// 기존 post는 헤더를 붙일 수 없다 — 멱등 검사는 헤더가 있는 요청과 없는
// 요청을 가른단에서 시작하므로 그 둘을 같은 클라이언트로 보낼 수 있어야 한다.
func (c e2eClient) postWithHeader(path, headerName, headerValue string, body map[string]any) e2eResp {
	c.t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		c.t.Fatalf("요청 본문 직렬화 실패: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(string(data)))
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", "application/json")
	if headerValue != "" {
		req.Header.Set(headerName, headerValue)
	}
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	resp := e2eResp{Status: rec.Code, Body: rec.Body.Bytes()}
	if c.calls != nil {
		// 지시 108 D-94: 요청 본문도 함께 기록한다 (2xx 요청 본문 검증용).
		c.calls.recordWithBody(http.MethodPost, path, rec.Code, []byte(data), resp.Body)
	}
	return resp
}

// postMultipartWithHeader는 멱등 키 헤더를 붙인 파일 업로드다 (지시 98 D-84).
//
// 문서 업로드는 멀티파트라 JSON 본문 경로로 보낼 수 없다. 파일 내용과 이름은
// 호출자가 넘긴다 — 업로드 검증(확장자·크기)은 핸들러가 하고 여기는 요청만 만든다.
func (c e2eClient) postMultipartWithHeader(
	path, headerName, headerValue, fieldName, fileName, fileBody string,
) e2eResp {
	c.t.Helper()

	var buf strings.Builder
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile(fieldName, fileName)
	if err != nil {
		c.t.Fatalf("업로드 파트 만들기 실패: %v", err)
	}
	if _, err := part.Write([]byte(fileBody)); err != nil {
		c.t.Fatalf("업로드 본문 쓰기 실패: %v", err)
	}
	if err := mw.Close(); err != nil {
		c.t.Fatalf("멀티파트 닫기 실패: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(buf.String()))
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if headerValue != "" {
		req.Header.Set(headerName, headerValue)
	}
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.token})

	rec := httptest.NewRecorder()
	c.handler.ServeHTTP(rec, req)
	resp := e2eResp{Status: rec.Code, Body: rec.Body.Bytes()}
	if c.calls != nil {
		c.calls.record(http.MethodPost, path, rec.Code, resp.Body)
	}
	return resp
}
