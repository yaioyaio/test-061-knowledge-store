// 지시 112 D-98 4번 — 상태 코드와 오류 코드의 짝 영구 검사.
//
// 왜 필요한가: 결함 3(지시 112)에서 명세 2.4절 표의 400 코드인
// validation-failed 가 404 와 짝을 지어 12곳에서 나갔다. 표를 읽는
// 사람과 코드가 달랐던 것이다.
//
// 이 검사는 그 재발막이다: 테스트가 아닌 소스에서 problem.New(코드, 상태)
// 호출을 뽑아 아래 표 사원과 대조한다. 짝이 다르면 실패한다.
//
// 표 사원은 명세 §2.4 의 HTTP 표를 그대로 옮긴 것이다 — 명세를 고치면
// 이 사원도 함께 고쳐야 한다 (두 군데가 어긋나면 이 검사가 잡는다).
package problem

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// codeStatusPairs 는 명세 §2.4 표의 '코드 → 허용 상태' 사원이다.
// 한 코드가 여러 상태에 속할 수 있지만, 지시 123 D-109 에서 상태별 일반 코드를
// 나누면서 각 코드는 상태 하나하고만 짝을 짓는다 (validation-failed 는 400,
// conflict 는 409, payload-too-large 는 413, unprocessable 은 422).
// 표 행 추가·변경 시 함께 갱신한다.
var codeStatusPairs = map[string]map[int]bool{
	// 400 잘못된 요청
	"validation-failed": {400: true},
	"invalid-gid":       {400: true},
	// 401 인증 실패
	"session-expired": {401: true},
	// 403 권한 없음
	"host-not-allowed":   {403: true},
	"single-user-locked": {403: true},
	// 404 없음 (지시 112 D-98 3번 — 일반 대상은 not-found)
	"bucket-not-found": {404: true},
	"node-not-found":   {404: true},
	"not-found":        {404: true},
	// 409 충돌
	"store-busy":               {409: true},
	"bucket-not-empty":         {409: true},
	"bucket-archived":          {409: true},
	"migration-in-progress":    {409: true},
	"idempotency-key-conflict": {409: true},
	// 지시 123 D-109 — 상태별 일반 코드. 이름 붙은 코드가 없는 대상에 쓴다.
	"conflict": {409: true},
	// 413 페이로드 초과
	"upload-too-large":  {413: true},
	"payload-too-large": {413: true},
	// 422 의미상 불가
	"physical-integration-forbidden": {422: true},
	"unprocessable":                  {422: true},
	// 429 요청 한도
	"rate-limited": {429: true},
	// 500 서버 오류
	"internal-error": {500: true},
	// 501 구현되지 않음
	"not-implemented": {501: true},
	// 503 의존성 없음
	"store-unavailable":       {503: true},
	"llm-backend-unavailable": {503: true},
}

// TestProblemCodeStatusPairs 는 소스의 문제 짝이 명세 표와 맞는지 검사한다.
func TestProblemCodeStatusPairs(t *testing.T) {
	consts := declaredConstants(t)
	if len(consts) == 0 {
		t.Fatal("오류 코드 상수를 하나도 찾지 못함 — 검사 대상을 잃었다")
	}

	// 서버 루트에서부터 훑는다 — 내부 문제 패키지의 형제인 핸들러들의
	// 호출까지 봐야 짝 검사가 전체를 덮는다 (테스트의 작업 디렉토리는
	// 내부 문제이므로 상위 두 단계가 서버 루트다).
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatalf("server 경로 계산 실패: %v", err)
	}

	// problem.New(상수, 상태) 형태를 찾는다 — 상수 이름과 상태 상수만 본다.
	newCall := regexp.MustCompile(`problem\.New\(problem\.(Code[A-Za-z]+),\s*http\.Status([A-Za-z]+)\)`)

	var violations []string
	err = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			if info.Name() == "node_modules" || info.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		data, rerr := os.ReadFile(path)
		if rerr != nil {
			return rerr
		}
		src := string(data)

		// 호출 단위로 짝을 검사한다.
		for _, line := range strings.Split(src, "\n") {
			trimmed := strings.TrimSpace(line)
			m := newCall.FindStringSubmatch(trimmed)
			if m == nil {
				continue
			}
			codeName, statusName := m[1], m[2]
			codeValue, ok := consts[codeName]
			if !ok {
				violations = append(violations,
					strings.TrimSpace(path)+": 미선언 상수 problem."+codeName)
				continue
			}
			allowed, ok := codeStatusPairs[codeValue]
			if !ok {
				violations = append(violations,
					strings.TrimSpace(path)+": 표에 없는 코드 "+codeValue)
				continue
			}
			// 정규식 캡처는 상태 이름의 접미사만 잡는다('Status' 제외) —
			// 사원은 전체 이름으로 키우므로 접두어를 붙여 조회한다.
			got, ok := statusNames["Status"+statusName]
			if !ok {
				continue // 모르는 상태 상수 이름 — 짝 검사 대상이 아니다.
			}
			if !allowed[got] {
				violations = append(violations,
					strings.TrimSpace(path)+": "+codeValue+" 짝 상태 "+
						httpStatusName(got)+" — 명세 표에 없는 짝")
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("검사 순회 실패: %v", err)
	}

	sort.Strings(violations)
	if len(violations) > 0 {
		t.Errorf("상태 코드와 오류 코드의 짝 어긋남 %d건:", len(violations))
		for _, v := range violations {
			t.Errorf("  %s", v)
		}
		t.Errorf("고치는 법: 명세 §2.4 표에 맞는 짝으로 고치거나, 표를 함께 고친다.")
	}
}

// statusNames 는 상태 상수 이름 → 숫자 사원이다.
var statusNames = map[string]int{
	"StatusBadRequest":            400,
	"StatusUnauthorized":          401,
	"StatusForbidden":             403,
	"StatusNotFound":              404,
	"StatusConflict":              409,
	"StatusRequestEntityTooLarge": 413,
	"StatusUnprocessableEntity":   422,
	"StatusTooManyRequests":       429,
	"StatusInternalServerError":   500,
	"StatusNotImplemented":        501,
	"StatusServiceUnavailable":    503,
}

// httpStatusName 은 실패 메시지용 이름이다.
func httpStatusName(status int) string {
	names := map[int]string{
		400: "400", 401: "401", 403: "403", 404: "404",
		409: "409", 413: "413", 422: "422", 429: "429",
		500: "500", 501: "501", 503: "503",
	}
	if n, ok := names[status]; ok {
		return n
	}
	return "?"
}
