// Package pagination — 커서 기반 페이지네이션 공용 도우미 (명세 2.3절).
//
// 명세: "목록 응답은 커서 기반이다. 요청 ?limit=50&cursor={opaque}, 응답
// { items, nextCursor, hasMore }. limit 기본값 50, 최대 200."
//
// 이 패키지가 정하는 것 (지시 96 D-82 (나)(다)):
//   - limit 없으면 50. 정수가 아니거나 1 미만이면 오류(호출자가 400으로 보낸다).
//     200 초과는 200으로 낮춘다 — 명세의 '최대 200'을 상한으로 읽는다.
//   - cursor 는 서버가 준 불투명 문자열이다. 클라이언트는 해석하지 않는다.
//   - 쪽 나누기는 오프셋이 아니라 키셋이다(명세: 오프셋은 대량에서 성능이 깨진다).
//     각 목록의 지금 정렬 순서를 유지하고, 정렬 키가 유일하지 않으므로 호출자가
//     식별자 열을 둘째 키로 넘긴다. 마지막 행의 정렬 키 값을 커서에 담아 다음
//     쪽의 시작 조건으로 쓴다 — 이미 본 행은 다시 나오지 않고 빠지지도 않는다.
//
// 정렬 열 이름은 식별자로 검증한다(영숫자·언더스코어, 63자 이하). 열 이름은
// 열 데이터가 아니라 SQL 문에 그대로 들어간다 — 그 검증이 안전한 대안이다.
// 값은 전부 바인딩 인자로 넘긴다.
//
// 목록이 DB가 아니라 파일에서 오는 경우(노트)에는 메모리 쪽 나누기에 쓰는
// After 를 쓴다 — 같은 커서 규칙을 Go 에서 판정한다.
package pagination

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

const (
	// DefaultLimit은 limit을 주지 않았을 때의 건수다 (명세 2.3절).
	DefaultLimit = 50
	// MaxLimit은 한 쪽의 최대 건수다 (명세 2.3절의 '최대 200').
	MaxLimit = 200
)

var (
	// ErrBadLimit은 limit이 정수가 아니거나 1 미만일 때다.
	ErrBadLimit = errors.New("limit이 정수가 아니거나 1 미만")
	// ErrBadCursor은 cursor를 해석할 수 없거나 열 개수가 맞지 않을 때다.
	ErrBadCursor = errors.New("cursor를 해석할 수 없음")
	// ErrBadKey는 정렬 열 설정이 잘못됐을 때다 — 서버 쪽 프로그래밍 오류다.
	ErrBadKey = errors.New("정렬 열 설정이 잘못됨")
)

// Key는 정렬 한 칸이다. 목록의 지금 정렬 순서를 그대로 기술한다.
type Key struct {
	// Column은 열 이름이다 (SQL에 그대로 들어간다 — 영숫자·언더스코어만).
	Column string
	// Desc가 참이면 내림차순이다.
	Desc bool
	// Cast는 비교할 때 붙일 형변환이다(예: "timestamptz"). 빈 값이면 붙이지 않는다.
	Cast string
	// Nullable이 참이면 이 열에 NULL이 들어갈 수 있다.
	Nullable bool
	// NullsFirst가 참이면 이 열은 NULL을 앞에 세운다 (정렬·커서 모두).
	NullsFirst bool
}

// Page는 요청에서 만든 쪽 나누기 준비물이다.
type Page struct {
	limit  int
	keys   []Key
	cursor []string // 커서에 담은 값들 (열 순서와 같은 순서)
	nulls  []bool   // 각 열의 커서 값이 NULL인지
	hasCur bool
	start  int // 조건의 시작 자리 번호 ($1부터가 기본)
}

// Parse는 요청에서 limit과 cursor를 읽어 쪽 나누기 준비물을 만든다.
//
// 이 패키지가 보는 쿼리는 limit·cursor 둘뿐이다. 목록마다 다른 필터(bucketId
// 등)는 핸들러가 따로 읽는다 — 그 값은 정렬·커서와 무관하다.
func Parse(r *http.Request, keys []Key) (Page, error) {
	for _, k := range keys {
		if !validIdentifier(k.Column) || (k.Cast != "" && !validIdentifier(k.Cast)) {
			return Page{}, ErrBadKey
		}
	}

	q := r.URL.Query()
	p := Page{keys: keys, start: 1}

	limit := DefaultLimit
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			return Page{}, ErrBadLimit
		}
		limit = n
	}
	if limit > MaxLimit {
		// 상한을 넘으면 낮춘다 — 오류로 막지 않는다 (지시 96 D-82 (나)).
		// 클라이언트가 큰 값을 보내도 동작이 이어지고 응답 건수로 상한을 알 수 있다.
		limit = MaxLimit
	}
	p.limit = limit

	if raw := q.Get("cursor"); raw != "" {
		vals, isNull, err := decode(raw)
		if err != nil || len(vals) != len(keys) {
			return Page{}, ErrBadCursor
		}
		p.cursor, p.nulls, p.hasCur = vals, isNull, true
	}
	return p, nil
}

// ParseCursorWithLimit은 커서와 건수를 받아 쪽 나누기 준비물을 만든다.
//
// 요청 객체가 없는 쪽(저장 계층처럼 핸들러가 이미 검사를 끝낸 경우)이 쓴다.
// 건수는 여기서 다시 검사하지 않는다 — 핸들러가 400으로 걸러낸 뒤 넘긴 값이다.
// 커서를 해석할 수 없으면 ErrBadCursor다.
//
// 자리는 $1부터 세는다. 목록에 커서 앞에 다른 인자가 있으면 ParseCursorAt을 쓴다.
func ParseCursorWithLimit(cursor string, limit int, keys []Key) (Page, error) {
	return ParseCursorAt(cursor, limit, 1, keys)
}

// ParseCursorAt은 커서와 건수, 그리고 조건의 시작 자리 번호를 받는다.
//
// 목록 쿼리에 커서 조건 앞에 이미 인자가 들어가는 경우가 있다(예: 버킷 필터).
// 그 개수만큼 건너뛴 자리부터 세야 전체 쿼리의 자리와 어긋나지 않는다.
func ParseCursorAt(cursor string, limit, startAt int, keys []Key) (Page, error) {
	for _, k := range keys {
		if !validIdentifier(k.Column) || (k.Cast != "" && !validIdentifier(k.Cast)) {
			return Page{}, ErrBadKey
		}
	}
	if startAt < 1 {
		startAt = 1
	}
	p := Page{limit: limit, keys: keys, start: startAt}
	if limit > MaxLimit {
		p.limit = MaxLimit
	}
	if cursor != "" {
		vals, isNull, err := decode(cursor)
		if err != nil || len(vals) != len(keys) {
			return Page{}, ErrBadCursor
		}
		p.cursor, p.nulls, p.hasCur = vals, isNull, true
	}
	return p, nil
}

// ParseLimit은 요청에서 limit만 검증해 건수를 돌려준다.
//
// 핸들러가 쓰는 형태다 — 정렬 열은 저장 계층이 알므로 커서 해석은 그쪽이 한다.
// 한 곳(이 패키지)에서 같은 규칙을 쓰기 위해 분리했다.
func ParseLimit(r *http.Request) (int, error) {
	raw := r.URL.Query().Get("limit")
	if raw == "" {
		return DefaultLimit, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return 0, ErrBadLimit
	}
	if n > MaxLimit {
		// 상한을 넘으면 낮춘다 — 오류로 막지 않는다 (지시 96 D-82 (나)).
		return MaxLimit, nil
	}
	return n, nil
}

// NilIfEmpty은 빈 문자열이면 JSON null로 보낸다.
//
// 명세는 nextCursor가 "문자열 또는 null"이라 더 없음을 null로 나타낸다.
// 목록 응답을 내보내는 쪽이 같은 값을 쓰도록 한 곳에 모았다.
func NilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// WithStart는 커서 조건의 시작 자리 번호를 바꿔 복사체를 돌려준다.
//
// 목록 쿼리에 커서 조건 앞에 이미 인자가 들어가는 경우가 있다(예: 버킷 필터).
// 그 개수만큼 건너뛴 자리부터 세야 전체 쿼리의 자리와 어긋나지 않는다.
func (p Page) WithStart(startAt int) Page {
	if startAt < 1 {
		startAt = 1
	}
	p.start = startAt
	return p
}

// Limit은 이 쪽의 건수다.
func (p Page) Limit() int { return p.limit }

// CursorValues는 커서에 싣은 값들을 열 순서대로 돌려준다. 커서가 없으면
// nil이다. 메모리 쪽 나누기(파일 스캔·스토어 조회)가 열 값으로 다시 쓰는
// 자리다 — 비교 방향은 열 정의(Desc)가 정하고, 호출자는 정렬 순서대로
// 받이라는 보증을 진다.
func (p Page) CursorValues() []string {
	if !p.hasCur {
		return nil
	}
	out := make([]string, len(p.cursor))
	copy(out, p.cursor)
	return out
}

// FetchLimit은 쪽 크기를 넘었는지 판정할 때 읽는 건수다 — 한 건 더 읽는다.
func (p Page) FetchLimit() int {
	if p.limit+1 > MaxLimit+1 {
		return MaxLimit + 1
	}
	return p.limit + 1
}

// HasMore은 실제 읽은 행 수가 쪽 크기를 넘으면 참이다.
//
// 호출자는 FetchLimit()까지 읽은 뒤 이 함수에 읽은 행 수를 넘긴다.
// 더 없으면 nextCursor 는 nil 로 두고 hasMore 는 거짓으로 보낸다.
func (p Page) HasMore(read int) bool { return read > p.limit }

// OrderSQL은 정렬 절이다 (ORDER BY 키워드는 포함하지 않는다).
func (p Page) OrderSQL() string {
	parts := make([]string, 0, len(p.keys))
	for _, k := range p.keys {
		s := k.Column
		if k.Desc {
			s += " DESC"
		}
		if k.Nullable && k.NullsFirst {
			s += " NULLS FIRST"
		}
		parts = append(parts, s)
	}
	return strings.Join(parts, ", ")
}

// Where는 커서 조건 조각과 그 인자를 함께 돌려준다. 커서가 없으면 ("", nil)이다.
//
// 모양은 정렬 순서와 같은 사제식 OR 체다:
//
//	(첫 열보다 뒤) OR (첫 열과 같고 둘째 열보다 뒤) OR (앞이 같고 셋째보다 뒤) …
//
// 각 조각은 "앞 행과 같음" 조건들 followed by "그 열에서 커서보다 뒤"다.
// 커서 행 자신은 어느 조각도 만족하지 않는다 — 이미 본 쪽의 끝 지점이다.
//
// 조각과 인자를 한 곳에서 만드는 이유는 자리 번호($1, $2, …)와 인자 순서가
// 어긋나면 안 되기 때문이다. 어떤 조각은 인자를 쓰지 않는다(커서가 NULL인
// 정렬 열 — "값이 있는 행이 전부 뒤"로 끝나므로 값이 필요 없다).
func (p Page) Where() (string, []any) {
	if !p.hasCur || len(p.keys) == 0 {
		return "", nil
	}
	var b strings.Builder
	var args []any
	b.WriteString(" AND (")
	n := p.start // 다음 자리 번호 — 목록 쿼리의 커서 앞 인자 수만큼 건너뛴다
	for i := range p.keys {
		if i > 0 {
			b.WriteString(" OR ")
		}
		for j := 0; j < i; j++ {
			n += p.writeEqual(&b, j, n, &args)
			b.WriteString(" AND ")
		}
		n += p.writeAfter(&b, i, n, &args)
	}
	b.WriteString(")")
	return b.String(), args
}

// WhereSQL은 커서 조건 조각만 돌려준다 (인자가 필요 없는 자리 확인용).
func (p Page) WhereSQL() string {
	s, _ := p.Where()
	return s
}

// WhereArgs는 커서 조건 조각의 인자다. 순서가 WhereSQL의 자리와 일치한다.
func (p Page) WhereArgs() []any {
	_, args := p.Where()
	return args
}

// writeEqual은 "앞 행의 이 열과 같음" 조건을 쓰고 쓴 자리 수를 돌려준다.
//
// NULL은 '=' 로 비교되지 않으므로 IS NOT DISTINCT FROM 을 쓴다.
// 이 조건도 커서 값을 필요로 한다 — 앞 열과 같은 행만 남아야 하기 때문이다.
func (p Page) writeEqual(b *strings.Builder, j, argN int, args *[]any) int {
	k := p.keys[j]
	if k.Nullable {
		b.WriteString(k.Column + " IS NOT DISTINCT FROM " + p.placeholder(argN, k.Cast))
	} else {
		b.WriteString(k.Column + " = " + p.placeholder(argN, k.Cast))
	}
	*args = append(*args, p.cursorArg(j))
	return 1
}

// writeAfter는 "이 열에서 커서보다 뒤" 조건을 쓰고 쓴 자리 수를 돌려준다.
//
// 커서 값이 NULL인 열은 값이 필요 없다 — NULL의 위치만으로 갈린다:
//   - NULL을 앞에 세운 열: 값이 있는 행이 전부 뒤다 (IS NOT NULL).
//   - NULL을 뒤에 세운 열: 뒤에 올 행이 없다 (FALSE).
//
// 값이 있는 경우: 오름차순이면 커서보다 큰 행이 뒤고, 내림차순이면 작은 행이 뒤다.
func (p Page) writeAfter(b *strings.Builder, i, argN int, args *[]any) int {
	k := p.keys[i]
	if k.Nullable && p.nulls[i] {
		if k.NullsFirst {
			b.WriteString(k.Column + " IS NOT NULL")
		} else {
			b.WriteString("FALSE")
		}
		return 0
	}
	cmp := ">"
	if k.Desc {
		cmp = "<"
	}
	b.WriteString(k.Column + " " + cmp + " " + p.placeholder(argN, k.Cast))
	*args = append(*args, p.cursorArg(i))
	return 1
}

// placeholder는 자리 문자열과 필요한 형변환을 돌려준다.
func (p Page) placeholder(argN int, cast string) string {
	s := "$" + strconv.Itoa(argN)
	if cast != "" {
		s += "::" + cast
	}
	return s
}

// NextCursor는 마지막 행의 정렬 키 값으로 다음 쪽의 커서를 만든다.
//
// 값은 정렬 열 순서와 같은 순서로 받는다. NULL 열은 빈 문자열을 주고
// nullAt에 그 열 번호를 표시한다.
func (p Page) NextCursor(values []string, nullAt map[int]bool) string {
	if len(values) != len(p.keys) {
		return ""
	}
	vals := make([]string, len(values))
	isNull := make([]bool, len(values))
	copy(vals, values)
	for i := range values {
		if nullAt[i] {
			isNull[i] = true
		}
	}
	return encode(vals, isNull)
}

// CursorOf는 행 하나에서 커서 값을 만들어 바로 인코딩한다.
//
// 호출자가 정렬 열 순서대로 값과 NULL 여부를 함께 넘긴다.
func CursorOf(keys []Key, values []string, nulls []bool) string {
	isNull := make([]bool, len(values))
	for i, b := range nulls {
		if i < len(isNull) {
			isNull[i] = b
		}
	}
	if len(values) != len(keys) {
		return ""
	}
	return encode(values, isNull)
}

// After는 행의 키 값들이 커서보다 정렬 순서에서 뒤에 있는지 판정한다.
//
// DB가 아니라 메모리에서 쪽을 나누는 목록(노트 — 파일 스캔)이 쓴다. 커서가
// 없으면 모든 행이 참이다. 값의 순서는 정렬 열 순서와 같아야 하고, 각 열은
// 문자열로 비교한다(파일 이름·식별자처럼 대조 가능한 값).
func (p Page) After(row []string) bool {
	if !p.hasCur {
		return true
	}
	if len(row) != len(p.keys) {
		return false
	}
	for i := range p.keys {
		k := p.keys[i]
		cmp := strings.Compare(row[i], p.cursor[i])
		if p.nulls[i] {
			// 커서가 NULL인 열: NULL 앞(NullsFirst)이면 값이 있는 행이 전부 뒤다.
			if k.NullsFirst {
				return true
			}
			return false
		}
		if cmp == 0 {
			continue // 앞 열과 같으면 다음 열에서 가른다.
		}
		if (k.Desc && cmp < 0) || (!k.Desc && cmp > 0) {
			return true
		}
		return false
	}
	return false // 앞 열까지 전부 같으면 커서 행 자신 — 이미 봤다.
}

func validIdentifier(s string) bool {
	if s == "" || len(s) > 63 {
		return false
	}
	for _, r := range s {
		ok := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || r == '_'
		if !ok {
			return false
		}
	}
	return true
}

// encode는 커서 값을 불투명 문자열로 감싼다 (URL 안전 base64 + JSON).
func encode(vals []string, isNull []bool) string {
	type slot struct {
		V string `json:"v"`
		N bool   `json:"n"`
	}
	arr := make([]slot, len(vals))
	for i := range vals {
		arr[i] = slot{V: vals[i], N: isNull[i]}
	}
	buf, err := json.Marshal(arr)
	if err != nil {
		return ""
	}
	return base64.URLEncoding.EncodeToString(buf)
}

// decode는 커서를 풀어 값과 NULL 여부를 돌려준다.
func decode(raw string) ([]string, []bool, error) {
	buf, err := base64.URLEncoding.DecodeString(raw)
	if err != nil {
		// 패딩 없는 형태도 받아들인다 — 클라이언트가 '-' 를 써도 받는다.
		var err2 error
		buf, err2 = base64.RawURLEncoding.DecodeString(raw)
		if err2 != nil {
			return nil, nil, ErrBadCursor
		}
	}
	type slot struct {
		V string `json:"v"`
		N bool   `json:"n"`
	}
	var arr []slot
	if err := json.Unmarshal(buf, &arr); err != nil {
		return nil, nil, ErrBadCursor
	}
	vals := make([]string, len(arr))
	isNull := make([]bool, len(arr))
	for i := range arr {
		vals[i], isNull[i] = arr[i].V, arr[i].N
	}
	return vals, isNull, nil
}

// cursorArg는 커서 한 칸을 인자로 바꾼다. NULL은 nil 인자다.
func (p Page) cursorArg(j int) any {
	if p.nulls[j] {
		return nil
	}
	return p.cursor[j]
}
