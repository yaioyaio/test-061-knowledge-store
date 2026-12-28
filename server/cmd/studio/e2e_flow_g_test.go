// 흐름 G — 전역 상태를 바꾸는 연산의 격리 스키마 실행 검증 (지시 87 D-73).
//
// 왜 격리 스키마인가: 기존 통합 테스트는 개발 DB(e2ePool)를 공유하므로 알림 전체
// 삭제·설정 덮어쓰기·계정 생성은 개발 데이터를 건드린다. 그래서 그동안 부르지
// 않았다. 이 파일은 무작위 이름의 스키마를 만들어 마이그레이션을 그대로 적용하고
// 그 풀로 서버를 조립한다 — 개발 스키마(public)에는 쓰지 않는다.
//
// 부르는 연산 (전역 상태 변경):
//
//	G-1 POST /auth/setup            빈 스키마에서 201, 같은 요청 409
//	G-2 POST /auth/login            그 계정으로 200 → 세션으로 이하 호출
//	G-3 PUT /settings               200, GET 재조회, 잘못된 본문 4xx
//	G-4 알림 직접 심기 후 POST /notifications/read-all, DELETE /notifications/purge
//	G-5 POST /settings/llm-backend/test  설정 주소를 httptest 가짜 서버로 → 200
//	G-6 DELETE /buckets/{id}/purge  아카이브 후 확인 절차 422, 확인 후 204
//
// 부르지 않는 것: POST /backups/{id}/restore, DELETE /backups/{id} — 복원은
// 스키마가 아니라 파일·DB 전체를 다룰 수 있다 (지시 87 (다)).
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
)

// ── 격리 스키마 하네스 (지시 87 (가)) ────────────────────────────────────────

// isoEnv는 격리 스키마 위 조립 환경이다.
type isoEnv struct {
	pool    *pgxpool.Pool
	schema  string // e2e_iso_ + 12자
	handler http.Handler
	paths   AppPaths
	root    string
	calls   *e2eCallLog
	client  e2eClient
	// token은 로그인이 만든 세션 토큰이다.
	token string
}

// isoSetupAndLogin은 격리 스키마에서 계정 생성과 로그인을 하고,
// 이후 호출에 쓸 클라이언트를 토큰으로 교체한다.
// 흐름 G·H·I가 같이 쓰는 공용 도우미다 (지시 89 (나) — 복사해 붙이지 않는다).
//
// 동작: 무작위 비밀번호로 계정 생성(201) → 로그인(200) → 세션 쿠키에서 토큰을 읽어
// env.client.token에 넣는다. 반환값은 비밀번호다 (호출자가 다음 단계에서 재사용할 수 있다).
func isoSetupAndLogin(t *testing.T, env *isoEnv, displayName string) string {
	t.Helper()

	// 무작위 비밀번호 (고정 문자열·출력·로그 금지).
	password := randomPassword(t)

	// 계정 생성 — 빈 스키마에서 최초 1회.
	setup := env.client.post("/api/v1/auth/setup", map[string]any{
		"password":    password,
		"displayName": displayName,
	})
	setup.wantStatus(t, http.StatusCreated, "최초 계정 생성")

	// 로그인 — 세션 쿠키를 읽어 클라이언트에 넣는다.
	// e2eClient.do는 recorder의 쿠키를 버리므로 이 함수만 직접 요청을 보낸다.
	loginBody := `{"password":"` + password + `"}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(loginBody))
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	env.handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("직접 로그인 상태 = %d, 기대 200 (본문: %s)", rec.Code, truncate(rec.Body.String(), 300))
	}
	var token string
	for _, c := range rec.Result().Cookies() {
		if c.Name == session.CookieName {
			token = c.Value
			break
		}
	}
	if token == "" {
		t.Fatal("로그인 응답에 세션 쿠키가 없음")
	}
	env.token = token
	// 이후 호출에 쓸 클라이언트를 토큰으로 교체한다 — 미들웨어는 그대로 탄다.
	env.client.token = token

	return password
}

// e2eIsoSchemaName은 무작위 격리 스키마 이름을 만든다 (e2e_iso_ + 소문자·숫자 12자).
func e2eIsoSchemaName(t *testing.T) string {
	t.Helper()
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
	out := make([]byte, 12)
	for i := range out {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		if err != nil {
			t.Fatalf("무작위 이름 생성 실패: %v", err)
		}
		out[i] = alphabet[n.Int64()]
	}
	return "e2e_iso_" + string(out)
}

// newIsoEnv는 격리 스키마를 만들고 마이그레이션을 적용한 풀로 서버를 조립한다.
//
// 접속 설정은 e2ePool과 같은 값(DATABASE_URL 또는 기본값)을 쓰되, 접속 문자열을
// 조립·출력·로그하지 않는다 — pgxpool.Config의 RuntimeParams로 search_path를
// 지정한다. 스키마 생성 권한이 없으면(CREATE SCHEMA 실패) 그 오류 종류만 보고하고
// 멈춘다 (지시 87 (가) — 권한을 바꾸는 명령은 실행하지 않는다).
//
// 워크스페이스 행은 더 이상 심지 않는다 (지시 88 D-74 — 서버가 시작 때 보장한다.
// 흐름 G는 조립이 만든 행을 쓰고, 그 사실이 (가)의 확인이다).
func newIsoEnv(t *testing.T) *isoEnv {
	t.Helper()

	// 1) 기준 풀 (스키마 생성·정리에 쓴다 — search_path 없음).
	base := e2ePool(t)

	// 2) 무작위 스키마 이름 확인 후 생성.
	schema := e2eIsoSchemaName(t)
	if !strings.HasPrefix(schema, "e2e_iso_") {
		t.Fatalf("스키마 이름 검증 실패: e2e_iso_ 접두사가 없음")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		// 권한 없음 오류만 보고하고 멈춘다 — 다른 오류도 보고하지만 권한 변경을
		// 시도하지 않는다 (지시 87 (가)).
		t.Fatalf("격리 스키마 생성 실패 (권한 확인 필요): %v", err)
	}
	e2eIsoRecord(schema)
	t.Cleanup(func() {
		// 자신이 만든 이름만 지운다 — 접두사 코드로 확인.
		if !strings.HasPrefix(schema, "e2e_iso_") {
			return
		}
		cctx, ccancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer ccancel()
		_, _ = base.Exec(cctx, "DROP SCHEMA "+schema+" CASCADE")
	})

	// 3) search_path가 격리 스키마 하나로 고정된 풀을 만든다.
	//    접속 문자열을 다시 조립하지 않는다 — 기존 문자열을 파싱해 RuntimeParams만 바꾼다.
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}
	cfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		t.Fatalf("접속 설정 파싱 실패: %v", err)
	}
	if cfg.ConnConfig.RuntimeParams == nil {
		cfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	isoPool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatalf("격리 풀 생성 실패: %v", err)
	}
	t.Cleanup(func() { isoPool.Close() })
	pctx, pcancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer pcancel()
	if err := isoPool.Ping(pctx); err != nil {
		t.Fatalf("격리 풀 Ping 실패: %v", err)
	}

	// 4) 마이그레이션 up 파일을 번호 순서로 실행한다 (파일 읽어 그대로 — 새 의존성 없음).
	//    저장소 루트는 이 패키지(server/cmd/studio) 기준 상위 세 단계다.
	migDir := filepath.Join("..", "..", "..", "db", "migrations")
	entries, err := os.ReadDir(migDir)
	if err != nil {
		t.Fatalf("마이그레이션 폴더 읽기 실패: %v", err)
	}
	var ups []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".up.sql") {
			ups = append(ups, e.Name())
		}
	}
	sort.Strings(ups)
	if len(ups) == 0 {
		t.Fatalf("마이그레이션 up 파일이 없음")
	}
	for _, name := range ups {
		data, err := os.ReadFile(filepath.Join(migDir, name))
		if err != nil {
			t.Fatalf("마이그레이션 읽기 실패: %v", err)
		}
		if _, err := isoPool.Exec(context.Background(), string(data)); err != nil {
			t.Fatalf("마이그레이션 실행 실패 (%s): %v", name, err)
		}
	}

	// 5) 워크스페이스 행은 더 이상 심지 않는다 — 지시 88 D-74에서 서버가 시작 때
	//    보장하게 되어(조립 경로) 흐름 G는 조립이 만든 행을 쓴다
	//    (지워서 통과하는지가 (가)의 확인이다). 워크스페이스는 마이그레이션이
	//    시드하지 않는다(저장소 전체에서 db/seeds/001_workspace.sql 한 곳뿐).

	// 6) 임시 폴더로 서버를 조립한다 (실제 작업 폴더 금지).
	paths, root := e2eTempPaths(t)
	app, err := buildApp(AppConfig{
		Pool:    isoPool,
		Log:     logging.New(),
		BaseCtx: context.Background(),
		Paths:   paths,
		// Runner는 nil — 기본 ExecRunner가 들어가지만 흐름 G는 워커를 부르지 않는다.
	})
	if err != nil {
		t.Fatalf("조립 실패: %v", err)
	}
	t.Cleanup(app.Cleanup)

	env := &isoEnv{
		pool:    isoPool,
		schema:  schema,
		handler: app.Handler,
		paths:   paths,
		root:    root,
		calls:   &e2eCallLog{},
	}
	// 클라이언트는 토큰 없이 시작한다 — G-1·G-2가 인증 없이 부르는 연산이라야 한다.
	env.client = e2eClient{t: t, handler: app.Handler, token: "", calls: env.calls}
	return env
}

// ── 격리 확인 테스트 (지시 87 (나)) ─────────────────────────────────────────

// TestE2EIsolatedSchemaHarness는 격리 스키마 하네스 자체가 격리되는지 확인한다.
func TestE2EIsolatedSchemaHarness(t *testing.T) {
	env := newIsoEnv(t)

	t.Run("01 current_schema가 격리 스키마다", func(t *testing.T) {
		var got string
		err := env.pool.QueryRow(context.Background(), "SELECT current_schema()").Scan(&got)
		if err != nil {
			t.Fatalf("current_schema 조회 실패: %v", err)
		}
		if got != env.schema {
			t.Fatalf("current_schema = %q, 기대 %q", got, env.schema)
		}
	})

	t.Run("02 격리 스키마의 테이블 수가 17이다", func(t *testing.T) {
		var n int
		err := env.pool.QueryRow(context.Background(),
			`SELECT count(*) FROM information_schema.tables
			 WHERE table_schema = $1 AND table_type = 'BASE TABLE'`, env.schema).Scan(&n)
		if err != nil {
			t.Fatalf("테이블 수 조회 실패: %v", err)
		}
		if n != 17 {
			t.Fatalf("격리 스키마 테이블 수 = %d, 기대 17", n)
		}
	})

	t.Run("03 개발 스키마(public)의 행 수가 테스트 전후 같음", func(t *testing.T) {
		// 다른 테스트가 동시에 바꿀 수 있는 테이블은 피한다 — setting과 app_user로 잰다.
		// 기준 풀(e2ePool과 같은 접속)로 public 스키마를 직접 센다.
		base := e2ePool(t)
		count := func(table string) int {
			var n int
			err := base.QueryRow(context.Background(),
				"SELECT count(*) FROM public."+table).Scan(&n)
			if err != nil {
				t.Fatalf("public.%s 행 수 조회 실패: %v", table, err)
			}
			return n
		}
		beforeSetting := count("setting")
		beforeUser := count("app_user")

		// 격리 스키마에서 행을 넣고 지운다 — 격리 풀이므로 public에 닿으면 안 된다.
		_, err := env.pool.Exec(context.Background(),
			`INSERT INTO setting (key, value) VALUES ('e2eIsolationProbe', '"x"')`)
		if err != nil {
			t.Fatalf("격리 스키마 행 삽입 실패: %v", err)
		}
		_, err = env.pool.Exec(context.Background(),
			`DELETE FROM setting WHERE key = 'e2eIsolationProbe'`)
		if err != nil {
			t.Fatalf("격리 스키마 행 삭제 실패: %v", err)
		}

		if got := count("setting"); got != beforeSetting {
			t.Errorf("테스트 후 public.setting 행 수 = %d, 테스트 전 %d", got, beforeSetting)
		}
		if got := count("app_user"); got != beforeUser {
			t.Errorf("테스트 후 public.app_user 행 수 = %d, 테스트 전 %d", got, beforeUser)
		}
	})
}

// ── 흐름 G 본문 (지시 87 (다)) ──────────────────────────────────────────────

// e2eIsoCreated는 이 실행에서 만든 격리 스키마 이름 모음이다.
// 종료 시점(모든 테스트가 끝난 뒤)에 잔여가 없는지 확인하는 검사가 쓴다
// (지시 87 관문, 지시 88 (마) ① — 모든 테스트가 끝난 뒤 확인한다).
var e2eIsoCreated struct {
	mu    sync.Mutex
	names []string
}

func e2eIsoRecord(name string) {
	e2eIsoCreated.mu.Lock()
	defer e2eIsoCreated.mu.Unlock()
	e2eIsoCreated.names = append(e2eIsoCreated.names, name)
}

// flowGState는 단계 사이 값을 옮긴다.
type flowGState struct {
	password  string // 테스트가 무작위로 만든 비밀번호 (고정 문자열 아님)
	bucketID  string
	ntfIDs    []string // 직접 심은 알림 ID
	purgedCnt int
}

// randomPassword는 무작위 비밀번호를 만든다 (소스에 고정 문자열로 적지 않는다).
func randomPassword(t *testing.T) string {
	t.Helper()
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		t.Fatalf("무작위 비밀번호 생성 실패: %v", err)
	}
	// 8자 이상이어야 하므로 32자 hex를 쓴다. 출력·로그하지 않는다.
	return hex.EncodeToString(b)
}

// TestE2EFlowGGlobalOps는 전역 상태를 바꾸는 연산을 격리 스키마에서 부른다.
func TestE2EFlowGGlobalOps(t *testing.T) {
	env := newIsoEnv(t)
	st := &flowGState{}

	t.Run("01 최초 계정 생성은 201이고 같은 요청은 409다", func(t *testing.T) {
		st.password = randomPassword(t)
		body := map[string]any{
			"password":    st.password,
			"displayName": "흐름G 테스트",
		}
		res := env.client.post("/api/v1/auth/setup", body)
		res.wantStatus(t, http.StatusCreated, "최초 계정 생성")
		got := res.JSON(t)
		if got["displayName"] != "흐름G 테스트" {
			t.Errorf("응답 displayName = %v, 기대 '흐름G 테스트'", got["displayName"])
		}

		// 같은 요청 한 번 더 — 409.
		res2 := env.client.post("/api/v1/auth/setup", body)
		res2.wantStatus(t, http.StatusConflict, "두 번째 계정 생성")
		b2 := res2.JSON(t)
		if got := num(t, b2, "status"); got != 409 {
			t.Errorf("두 번째 생성 status = %v, 기대 409", got)
		}
	})

	t.Run("02 로그인하면 세션이 생긴다", func(t *testing.T) {
		// 로그인 자체는 계약 검사 대상이다(200 JSON 스키마가 openapi에 있음) —
		// e2eClient로 부르고, 응답 쿠키는 이 단계가 직접 읽는다.
		// e2eClient.do는 recorder의 쿠키를 버리므로, 이 테스트만 같은 요청을
		// 한 번 더 직접 보내 쿠키를 읽는다(로그인은 멱등하지 않지만 세션이
		// 하나 더 늘어나는 것은 격리 스키마 안에서만 일어나 영향이 없다).
		res := env.client.post("/api/v1/auth/login", map[string]any{
			"password": st.password,
		})
		res.wantStatus(t, http.StatusOK, "로그인")

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
			strings.NewReader(`{"password":"`+st.password+`"}`))
		req.Host = "127.0.0.1"
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		env.handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("직접 로그인 상태 = %d, 기대 200", rec.Code)
		}
		var token string
		for _, c := range rec.Result().Cookies() {
			if c.Name == session.CookieName {
				token = c.Value
				break
			}
		}
		if token == "" {
			t.Fatal("로그인 응답에 세션 쿠키가 없음")
		}
		env.token = token
		// 이후 호출에 쓸 클라이언트를 토큰으로 교체한다 — 미들웨어는 그대로 탄다.
		env.client.token = token

		// 토큰으로 인증된 조회가 통과하는지 확인 — 통과하지 못하면 뒤 단계의
		// 401은 '흐름 결함'이고 여기 실패는 '세션 준비 결함'이라 구별해야 한다.
		check := env.client.get("/api/v1/auth/session")
		check.wantStatus(t, http.StatusOK, "로그인 후 세션 조회")
		if authed, ok := check.JSON(t)["authenticated"].(bool); !ok || !authed {
			t.Fatalf("로그인 후 세션 조회 authenticated = %v, 기대 true", check.JSON(t)["authenticated"])
		}
	})

	t.Run("03 설정을 바꾸면 GET으로 확인되고 잘못된 본문은 4xx다", func(t *testing.T) {
		// 올바른 변경 — example.com은 실제 호출 없이 설정만 바꾼다 (G-5에서 httptest로 바꾼다).
		// e2eClient에 put이 없으므로 postBody 같은 방식으로 직접 보낸다.
		settingsBody := `{"llmBackend":{"provider":"openai-compatible","endpoint":"http://example.com/v1","model":"gpt-4"}}`
		res := env.client.postBody(http.MethodPut, "/api/v1/settings/", settingsBody)
		res.wantStatus(t, http.StatusOK, "설정 변경")

		// GET으로 재조회 — 바뀐 값이 싣는지.
		get := env.client.get("/api/v1/settings/")
		get.wantStatus(t, http.StatusOK, "설정 조회")
		body := get.JSON(t)
		// 중첩 객체로 옴 — llmBackend.endpoint 확인.
		llm, ok := body["llmBackend"].(map[string]any)
		if !ok {
			t.Fatalf("설정 응답에 llmBackend 객체가 없음: %s", truncate(string(get.Body), 300))
		}
		if llm["endpoint"] != "http://example.com/v1" {
			t.Errorf("재조회 endpoint = %v, 기대 http://example.com/v1", llm["endpoint"])
		}

		// 잘못된 본문 — 4xx (400 또는 422).
		bad := env.client.postBody(http.MethodPut, "/api/v1/settings/",
			`{"llmBackend":{"provider":"없는-프로바이더"}}`)
		if bad.Status < 400 || bad.Status >= 500 {
			t.Errorf("잘못된 설정 변경 상태 = %d, 기대 4xx (본문: %s)", bad.Status, truncate(string(bad.Body), 300))
		}
	})

	t.Run("04 알림을 심고 전체 읽음·정리를 부른다", func(t *testing.T) {
		// 알림을 격리 스키마에 직접 심는다 — ntfstore의 만료 기준(expires_at <= now())에 맞춰.
		// 읽음·안 읽음·만료 섞어서.
		ntfIDs := []string{}
		insertNtf := func(read bool, expired bool) string {
			// id 형식: ntf- + 26자 (대문자·숫자) — 실제 ULID는 아니지만 CHECK를 통과해야 하므로 형식만 맞춤.
			// 형식: ntf-[0-9A-HJKMNPQRSTVWXYZ]{26}
			const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
			b := make([]byte, 26)
			seed, rerr := rand.Read(b)
			if rerr != nil || seed != 26 {
				t.Fatalf("알림 id 무작위 생성 실패")
			}
			for i := range b {
				b[i] = alphabet[int(b[i])%len(alphabet)]
			}
			id := "ntf-" + string(b)

			created := ""
			createdVal := ""
			expires := "NULL"
			if expired {
				// 만료: expires_at <= now() — 이미 지난 시각.
				// 제약 notification_expiry_after_created: expires_at > created_at 이므로
				// created_at을 함께 과거로 당겨야 제약을 위반하지 않는다.
				expires = "now() - interval '2 day'"
				created = ", created_at"
				createdVal = ", now() - interval '3 day'"
			}
			readAt := "NULL"
			if read {
				readAt = "now()"
			}
			_, err := env.pool.Exec(context.Background(),
				`INSERT INTO notification (id, event_key, level, title, expires_at, read_at`+created+`)
				 VALUES ($1, $2, 'info', $3, `+expires+`, `+readAt+createdVal+`)`,
				id, "e2e-flow-g-"+id, "테스트 알림 "+id)
			if err != nil {
				t.Fatalf("알림 삽입 실패: %v", err)
			}
			return id
		}
		ntfIDs = append(ntfIDs, insertNtf(false, false)) // 안 읽음, 만료 아님
		ntfIDs = append(ntfIDs, insertNtf(true, false))  // 읽음, 만료 아님
		ntfIDs = append(ntfIDs, insertNtf(false, true))  // 안 읽음, 만료 됨
		st.ntfIDs = ntfIDs

		// 전체 읽음 — 200, 건수 = 안 읽은 건. 격리 스키마에는 내가 심은 3건뿐이고
		// 그중 안 읽은 건은 2건(안 읽음·만료 아님 + 안 읽음·만료 됨)이므로 정확히 2다
		// (지시 88 (마) — 정확한 수로 단언).
		readAll := env.client.post("/api/v1/notifications/read-all", nil)
		readAll.wantStatus(t, http.StatusOK, "전체 읽음")
		readBody := readAll.JSON(t)
		marked := num(t, readBody, "markedRead")
		if marked != 2 {
			t.Errorf("전체 읽음 건수 = %v, 기대 2 (내가 심은 안 읽은 건)", marked)
		}

		// 정리 — 200, 건수 = 만료된 건. 격리 스키마에 만료된 건은 1건뿐이다.
		purge := env.client.del("/api/v1/notifications/purge")
		purge.wantStatus(t, http.StatusOK, "알림 정리")
		purgeBody := purge.JSON(t)
		purged := num(t, purgeBody, "purged")
		if purged != 1 {
			t.Errorf("알림 정리 건수 = %v, 기대 1 (내가 심은 만료 건)", purged)
		}
		st.purgedCnt = int(purged)

		// 남은 건수 확인 — 목록 재조회. 격리 스키마에는 내가 심은 3건 중 만료된
		// 1건만 지워졌으므로 남은 건수는 정확히 2다 (지시 88 (마)).
		list := env.client.get("/api/v1/notifications/")
		list.wantStatus(t, http.StatusOK, "알림 목록")
		items := list.Arr(t, "items")
		if len(items) != 2 {
			t.Errorf("정리 후 알림 목록 건수 = %d, 기대 2 (본문: %s)", len(items), truncate(string(list.Body), 300))
		}
	})

	t.Run("05 LLM 백엔드 시험은 가짜 서버 주소를 쓰고 200을 받는다", func(t *testing.T) {
		// httptest 가짜 서버 — 실제로 외부로 나가지 않는다.
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"models":[]}`))
		}))
		t.Cleanup(srv.Close)

		// 설정에 가짜 서버 주소를 넣는다.
		res := env.client.postBody(http.MethodPut, "/api/v1/settings/",
			`{"llmBackend":{"provider":"openai-compatible","endpoint":"`+srv.URL+`"}}`)
		res.wantStatus(t, http.StatusOK, "설정 변경 (가짜 서버)")

		// 연결 시험 — 200, reachable = true.
		test := env.client.post("/api/v1/settings/llm-backend/test", nil)
		test.wantStatus(t, http.StatusOK, "LLM 백엔드 시험")
		body := test.JSON(t)
		if reachable, ok := body["reachable"].(bool); !ok || !reachable {
			t.Errorf("연결 시험 reachable = %v, 기대 true (본문: %s)", body["reachable"], truncate(string(test.Body), 300))
		}
	})

	t.Run("06 버킷을 아카이브하고 완전 삭제한다", func(t *testing.T) {
		// 버킷 생성 — e2eCreateBucket은 부모 테스트에 정리를 등록하므로 여기서 직접 만든다.
		// (부모 정리가 없으므로 이 테스트 안에서 정리한다.)
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름G 삭제 버킷",
			"ingestMode": "manual",
			"sortOrder":  990,
		})
		res.wantStatus(t, http.StatusCreated, "버킷 생성")
		bucketID := str(t, res.JSON(t), "id")
		st.bucketID = bucketID

		// 아카이브 — DELETE /buckets/{id}. 서버는 200 + 본문 {id, status, archivedAt}을
		// 보낸다 (명세 §4.2 표와 openapi가 200 — 204 아님).
		archive := env.client.del("/api/v1/buckets/" + bucketID)
		archive.wantStatus(t, http.StatusOK, "버킷 아카이브")
		archiveBody := archive.JSON(t)
		if got := str(t, archiveBody, "status"); got != "archived" {
			t.Errorf("아카이브 응답 status = %q, 기대 'archived'", got)
		}

		// 완전 삭제 1차 — 422, 확인 문구 규칙(문서에 이미 문서화된 절차).
		preview := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID+"/purge", "")
		preview.wantStatus(t, http.StatusUnprocessableEntity, "완전 삭제 1차 (미리보기)")
		prevBody := preview.JSON(t)
		confirmToken := str(t, prevBody, "confirmToken")
		if confirmToken == "" {
			t.Fatalf("미리보기 응답에 confirmToken이 없음: %s", truncate(string(preview.Body), 300))
		}

		// 완전 삭제 2차 — 확인 토큰 + 버킷 이름.
		exec := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID+"/purge",
			`{"confirmToken":"`+confirmToken+`","bucketName":"흐름G 삭제 버킷"}`)
		exec.wantStatus(t, http.StatusNoContent, "완전 삭제 2차 (실행)")

		// 정리 — 버킷 행은 이미 state='purged'이므로 남지만, 임시 폴더 정리가 파일을 지운다.
		// (버킷 행을 지우는 건 기존 정리를 따르지 않고 이 테스트가 직접 한다.)
		t.Cleanup(func() {
			_, _ = env.pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
			_, _ = env.pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", bucketID)
			_, _ = env.pool.Exec(context.Background(), "DELETE FROM notification WHERE target_params ->> 'bucketId' = $1", bucketID)
		})
	})

	// mergeE2ECalls는 *e2eEnv를 받으므로 isoEnv의 호출 기록을 직접 합친다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

// isoCount는 격리 스키마의 테이블 행 수를 센다 (디버깅·검증용).
func isoCount(t *testing.T, pool *pgxpool.Pool, table string) int {
	t.Helper()
	var n int
	err := pool.QueryRow(context.Background(), "SELECT count(*) FROM "+table).Scan(&n)
	if err != nil {
		t.Fatalf("%s 행 수 조회 실패: %v", table, err)
	}
	return n
}

// isoExec는 격리 스키마에 SQL을 실행한다 (테스트가 직접 행을 심을 때 쓴다).
func isoExec(t *testing.T, pool *pgxpool.Pool, query string, args ...any) {
	t.Helper()
	_, err := pool.Exec(context.Background(), query, args...)
	if err != nil {
		t.Fatalf("격리 스키마 SQL 실행 실패: %v", err)
	}
}

// isoQuery는 격리 스키마에서 정수를 조회한다.
func isoQuery(t *testing.T, pool *pgxpool.Pool, query string, args ...any) int {
	t.Helper()
	var n int
	err := pool.QueryRow(context.Background(), query, args...).Scan(&n)
	if err != nil {
		t.Fatalf("격리 스키마 쿼리 실패: %v", err)
	}
	return n
}
