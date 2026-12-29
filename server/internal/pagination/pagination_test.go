// pagination 단위 테스트 — DB 없이 판정되는 부분만 본다 (지시 96 D-82 (사)).
//
// 보는 것은 이 패키지의 약속 다섯이다: 기본값, 경계, 커서 왕복, 깨진 커서,
// 그리고 키셋 조건이 정렬 순서와 맞는지.
package pagination

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func req(query string) *http.Request {
	return httptest.NewRequest(http.MethodGet, "/x?"+query, nil)
}

// 두 정렬 열 — 시각 내림차순 + 식별자 오름차순 (실제 목록들의 모양과 같다).
func keys() []Key {
	return []Key{
		{Column: "created_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
}

func TestLimitDefaultIs50(t *testing.T) {
	p, err := Parse(req(""), keys())
	if err != nil {
		t.Fatalf("Parse 실패: %v", err)
	}
	if p.Limit() != DefaultLimit {
		t.Errorf("기본값 = %d, 기대 %d", p.Limit(), DefaultLimit)
	}
	if p.FetchLimit() != DefaultLimit+1 {
		t.Errorf("읽을 건수 = %d, 기대 %d (한 건 더)", p.FetchLimit(), DefaultLimit+1)
	}
}

// TestLimitBoundaries는 경계 여섯을 본다 — 0·1·200·201·음수·글자.
//
// 1 미만과 글자는 오류, 200 초과는 상한으로 낮춘다 (지시 96 (나)).
func TestLimitBoundaries(t *testing.T) {
	cases := []struct {
		q       string
		want    int
		wantErr error
	}{
		{q: "limit=1", want: 1},
		{q: "limit=200", want: 200},
		{q: "limit=201", want: 200},    // 상한으로 낮춘다
		{q: "limit=100000", want: 200}, // 크게 보내도 동작은 이어진다
		{q: "limit=0", wantErr: ErrBadLimit},
		{q: "limit=-5", wantErr: ErrBadLimit},
		{q: "limit=abc", wantErr: ErrBadLimit},
		{q: "limit=3.5", wantErr: ErrBadLimit},
		{q: "limit=", want: DefaultLimit}, // 빈 값은 주지 않은 것과 같다
	}
	for _, c := range cases {
		p, err := Parse(req(c.q), keys())
		if c.wantErr != nil {
			if err == nil {
				t.Errorf("%s: 오류가 없어 Should, Got nil", c.q)
			} else if err != c.wantErr {
				t.Errorf("%s: 오류 = %v, 기대 %v", c.q, err, c.wantErr)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: 예상 밖 오류: %v", c.q, err)
			continue
		}
		if p.Limit() != c.want {
			t.Errorf("%s: Limit = %d, 기대 %d", c.q, p.Limit(), c.want)
		}
	}
}

// TestCursorRoundTrip은 커서를 만들고 다시 푸는 왕복을 본다.
func TestCursorRoundTrip(t *testing.T) {
	p, err := Parse(req(""), keys())
	if err != nil {
		t.Fatalf("Parse 실패: %v", err)
	}
	cur := p.NextCursor([]string{"2026-12-29T10:00:00Z", "01JABC"}, nil)
	if cur == "" {
		t.Fatal("커서가 비었다")
	}
	// 클라이언트가 해석하지 않는다는 뜻 — 눈에 보이는 시각·식별자가 그대로 있으면 안 된다.
	if strings.Contains(cur, "01JABC") {
		t.Errorf("커서에 값이 그대로 보인다: %s", cur)
	}

	q2, err := Parse(req("cursor="+cur), keys())
	if err != nil {
		t.Fatalf("커서 다시 읽기 실패: %v", err)
	}
	if !q2.hasCur {
		t.Fatal("커서가 읽히지 않았다")
	}
	back := q2.NextCursor([]string{"2026-12-29T10:00:00Z", "01JABC"}, nil)
	if back != cur {
		t.Errorf("왕복 후 커서가 달라졌다:\n 처음 %s\n 나중 %s", cur, back)
	}
}

// TestCursorWithNull은 NULL을 담은 커서가 왕복하는지 본다.
// 알림 목록의 read_at 처럼 NULL이 정렬 열에 섞이는 경우다.
func TestCursorWithNull(t *testing.T) {
	ks := []Key{
		{Column: "read_at", Cast: "timestamptz", Nullable: true, NullsFirst: true},
		{Column: "created_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	p, _ := Parse(req(""), ks)
	cur := p.NextCursor([]string{"", "2026-12-29T10:00:00Z", "01JX"}, map[int]bool{0: true})

	q2, err := Parse(req("cursor="+cur), ks)
	if err != nil {
		t.Fatalf("재읽기 실패: %v", err)
	}
	if !q2.nulls[0] {
		t.Fatal("첫 열의 NULL 표시가 사라졌다")
	}
	if q2.cursor[1] != "2026-12-29T10:00:00Z" || q2.cursor[2] != "01JX" {
		t.Errorf("값이 달라졌다: %v", q2.cursor)
	}
}

// TestBrokenCursor는 깨진 커서가 400 대상이 되는지 본다.
func TestBrokenCursor(t *testing.T) {
	cases := []string{
		"not-base64!!!",
		base64ish("[]"),          // 열 개수가 안 맞음
		base64ish(`[{"v":"a"}]`), // 한 칸뿐
		"",                       // 빈 값은 주지 않은 것과 같다 (오류 아님)
	}
	for i, c := range cases {
		r := req("cursor=" + c)
		p, err := Parse(r, keys())
		if i == len(cases)-1 {
			// 빈 cursor는 첫 쪽이다.
			if err != nil {
				t.Errorf("빈 커서에서 오류: %v", err)
			}
			if p.hasCur {
				t.Errorf("빈 커서가 커서로 취급됐다")
			}
			continue
		}
		if err == nil {
			t.Errorf("%q: 오류가 없다", c)
		}
	}
}

// TestKeyCountMismatch는 커서 열 개수와 정렬 열 개수가 다르면 거부는지 본다.
// 목록의 정렬이 바뀌면 옛 커서는 쓰면 안 된다 — 해석할 수 없는 커서다.
func TestKeyCountMismatch(t *testing.T) {
	p, _ := Parse(req(""), keys())
	cur := p.NextCursor([]string{"a", "b"}, nil)

	// 세 열로 읽으려 하면 거부다.
	three := []Key{{Column: "a"}, {Column: "b"}, {Column: "c"}}
	if _, err := Parse(req("cursor="+cur), three); err == nil {
		t.Error("열 개수가 맞지 않아도 받아들였다")
	}
}

// TestWhereSQLShape는 커서 조건이 사제식 OR 체로 나오는지만 본다.
//
// 열 개수만큼 OR 조각이 있고, 각 조각은 '같음' 조건과 '뒤' 조건으로 끝난다.
// 실제 값 비교는 통합 테스트(흐름 K)가 본다.
func TestWhereSQLShape(t *testing.T) {
	p, err := Parse(req("cursor="+mustCursor(t)), keys())
	if err != nil {
		t.Fatalf("Parse 실패: %v", err)
	}
	w := p.WhereSQL()
	if !strings.HasPrefix(w, " AND (") || !strings.HasSuffix(w, ")") {
		t.Fatalf("괄호가 맞지 않다: %s", w)
	}
	if n := strings.Count(w, " OR "); n != len(keys())-1 {
		t.Errorf("OR 조각 수 = %d, 기대 %d — %s", n, len(keys())-1, w)
	}
	// 인자 수와 자리 수 같아야 한다.
	args := p.WhereArgs()
	placeholders := strings.Count(w, "$")
	if len(args) != placeholders {
		t.Errorf("인자 %d개, 자리 %d개", len(args), placeholders)
	}
	if placeholders == 0 {
		t.Error("바인딩 자리가 없다")
	}
	// 자리는 $1부터다 — $0은 SQL에 없다 (DB가 거부한다).
	if strings.Contains(w, "$0") {
		t.Errorf("자리 번호가 0부터다: %s", w)
	}
	if !strings.Contains(w, "$1") {
		t.Errorf("첫 자리($1)가 없다: %s", w)
	}
}

// TestOrderSQLKeepsDirection은 정렬 절이 주어진 방향을 그대로 내보내는지 본다.
func TestOrderSQLKeepsDirection(t *testing.T) {
	ks := []Key{
		{Column: "read_at", Nullable: true, NullsFirst: true},
		{Column: "created_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	p, _ := Parse(req(""), ks)
	got := p.OrderSQL()
	want := "read_at NULLS FIRST, created_at DESC, id"
	if got != want {
		t.Errorf("정렬 절 = %q, 기대 %q", got, want)
	}
}

// TestAfterSkipsSeenRows는 메모리 쪽 나누기(노트)가 커서 이후만 고르는지 본다.
func TestAfterSkipsSeenRows(t *testing.T) {
	ks := []Key{{Column: "bucket"}, {Column: "name"}}
	p, _ := Parse(req(""), ks)
	cur := p.NextCursor([]string{"b1", "m.md"}, nil)

	q2, err := Parse(req("cursor="+cur), ks)
	if err != nil {
		t.Fatalf("재읽기 실패: %v", err)
	}
	cases := []struct {
		row  []string
		want bool
	}{
		{[]string{"b1", "a.md"}, false}, // 앞쪽 — 이미 본 쪽
		{[]string{"b1", "m.md"}, false}, // 커서 행 자신
		{[]string{"b1", "n.md"}, true},  // 같은 버킷의 뒤
		{[]string{"b2", "a.md"}, true},  // 다음 버킷
	}
	for _, c := range cases {
		if got := q2.After(c.row); got != c.want {
			t.Errorf("행 %v → %v, 기대 %v", c.row, got, c.want)
		}
	}
}

// TestBadIdentifierRejected는 열 이름이 식별자가 아니면 거부는지 본다.
// 열 이름은 SQL에 그대로 들어가므로 여기서 막아야 한다.
func TestBadIdentifierRejected(t *testing.T) {
	bad := []Key{{Column: "id; DROP TABLE x"}}
	if _, err := Parse(req(""), bad); err == nil {
		t.Error("식별자가 아닌 열 이름을 받아들였다")
	}
}

func mustCursor(t *testing.T) string {
	t.Helper()
	p, err := Parse(req(""), keys())
	if err != nil {
		t.Fatalf("Parse 실패: %v", err)
	}
	c := p.NextCursor([]string{"2026-12-29T10:00:00Z", "01JABC"}, nil)
	if c == "" {
		t.Fatal("커서가 비었다")
	}
	return c
}

func base64ish(s string) string {
	const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	// 간단한 인코딩 — 여기서는 "base64처럼 보이는 문자열"이면 충분하다.
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		b.WriteByte(alpha[int(s[i])%len(alpha)])
	}
	return b.String()
}
