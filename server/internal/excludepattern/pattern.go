// Package excludepattern 은 인제스트 제외 패턴의 내장 목록과 맞춤 규칙을
// 한 곳에 모은다 (지시 113 D-99).
//
// 맞추는 규칙 (내장·사용자 패턴 공통):
//   - 글롭: * 와 ? 만 특수 문자로 본다.
//   - 대소문자 구분 없음.
//   - 경로를 / 로 나눈 각 마디에 대해 맞춘다 — 어느 한 마디라도 맞으면 제외.
//   - 패턴에 / 가 들어 있으면 상대 경로 전체에도 맞춰 본다.
//   - 역슬래시(\)는 / 로 바꿔서 본다.
//
// 이 패키지는 문서 업로드 검증(ingesthandler)이 쓴다. 저장소 변환 쪽의 같은
// 규칙은 Python 구현(ingest/studio_ingest/exclude_pattern.py)이 갖는다 —
// 두 구현은 testdata/exclude-patterns.json 사례 표로 서로 묶인다.
package excludepattern

import "strings"

// BuiltinPatterns 는 항상 적용되는 내장 시크릿 패턴 목록이다 (지시 113 D-99 1번).
// 설정으로 끌 수 없다. 사용자 패턴(설정 ingest.excludedPatterns)은 별도다.
var BuiltinPatterns = []string{
	".env",
	".env.*",
	"*.env",
	"*.pem",
	"*.key",
	"*.p12",
	"*.pfx",
	"*.jks",
	"*.keystore",
	"id_rsa*",
	"id_ed25519*",
	"*credential*",
	"*secret*",
}

// Match 는 경로가 패턴 목록 중 하나라도 맞으면 true 를 돌려준다.
// 패턴 목록이 비어 있으면 내장 패턴만 검사한다 (호출자가 내장을 합쳐 넘기므로
// 여기서는 받은 목록 그대로 본다 — 내장 합침은 호출 책임).
//
// 규칙은 패키지 주석과 같다: 글롭(*·?), 대소문자 무시, 마디별 매칭,
// / 든 패턴은 전체 경로에도 매칭, 역슬래시는 / 로 바꿔서 본다.
func Match(path string, patterns []string) bool {
	if path == "" || len(patterns) == 0 {
		return false
	}
	// 역슬래시는 / 로 바꿔서 본다 (지시 113 D-99 3번).
	p := strings.ReplaceAll(path, "\\", "/")
	p = strings.ToLower(p)
	segments := strings.Split(p, "/")

	for _, pattern := range patterns {
		pat := strings.ReplaceAll(pattern, "\\", "/")
		pat = strings.ToLower(pat)
		if pat == "" {
			continue
		}
		// 각 마디에 대해 매칭 — 어느 한 마디라도 맞으면 제외.
		for _, seg := range segments {
			if globMatch(seg, pat) {
				return true
			}
		}
		// 패턴에 / 가 들어 있으면 상대 경로 전체에도 맞춰 본다.
		if strings.Contains(pat, "/") && globMatch(p, pat) {
			return true
		}
	}
	return false
}

// MatchBuiltinAndUser 는 내장 패턴과 사용자 패턴을 합쳐 검사한다.
// 사용자 패턴이 nil 이거나 비어 있어도 내장 패턴은 항상 적용된다.
func MatchBuiltinAndUser(path string, userPatterns []string) bool {
	all := make([]string, 0, len(BuiltinPatterns)+len(userPatterns))
	all = append(all, BuiltinPatterns...)
	all = append(all, userPatterns...)
	return Match(path, all)
}

// globMatch 는 글롭(*·?) 매칭을 돌려준다 — 대소문자는 이미 접어 만든
// 소문자열에 대해 호출한다. * 는 임의 길이(0 포함), ? 는 임의 한 문자.
// 바이트가 아닌 rune 단위로 본다 — 한글 등 멀티바이트 문자를 자르지 않는다.
func globMatch(s, pattern string) bool {
	sr := []rune(s)
	pr := []rune(pattern)

	si, pi := 0, 0
	starSi, starPi := -1, -1
	for si < len(sr) {
		switch {
		case pi < len(pr) && (pr[pi] == '?' || pr[pi] == sr[si]):
			si++
			pi++
		case pi < len(pr) && pr[pi] == '*':
			// * 는 여기서 0개 이상을 뭉칠 수 있다 — 되돌릴 지점 기억.
			starPi = pi
			starSi = si
			pi++
		case starSi >= 0:
			// 불일치 — 마지막 * 에 글자를 하나 더 먹이고 재시도.
			pi = starPi + 1
			starSi++
			si = starSi
		default:
			return false
		}
	}
	// 남은 패턴이 모두 * 인지 확인.
	for pi < len(pr) && pr[pi] == '*' {
		pi++
	}
	return pi == len(pr)
}
