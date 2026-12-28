// 제목 추출 — 노트 원본(마크다운)에서 사람이 읽는 제목을 뽑는다 (지시 57 D-43).
//
// 왜 파일에서 뽑는가: 노트는 원본(P1)이고 DB에 노트 테이블이 없다. 제목을
// 따로 저장할 자리가 없으므로 원본인 본문에서 계산한다 — 목록·조회·생성·저장이
// 같은 규칙을 쓴다.
package notehandler

import (
	"strings"
	"unicode"
)

// 제목 최대 길이 (룬). 본문 첫 줄을 그대로 쓰므로 길면 잘라낸다.
const titleMaxRunes = 80

// 제목을 계산할 때 읽는 앞부분 한도. 본문 한도가 1MiB라 노트 수만큼 통째로
// 읽지 않으려고 앞 64KiB만 본다 (지시 57 D-43 (4)). 제목은 맨 앞에 있으므로
// 64KiB 안에 들어온다.
const titleScanBytes = 64 * 1024

// noteTitle은 본문에서 제목을 뽑는다 (순수 함수 — 지시 57 X1 단위 테스트 대상).
//
// 규칙:
//  1. 본문에서 처음 나오는 ATX 1단계 제목 줄('# '로 시작, 코드 펜스 안은 제외)의 글자.
//  2. 그런 줄이 없으면 본문의 첫 비어 있지 않은 줄 (최대 80룬).
//  3. 본문이 비어 있으면 노트 ID.
//
// 제어 문자는 제거한다 (응답에 싣으므로 정리해서 싣는다).
func noteTitle(body, noteID string) string {
	if strings.TrimSpace(body) == "" {
		return noteID
	}

	title := headingFromATX1(body)
	if title == "" {
		title = firstNonBlankLine(body)
	}
	if title == "" {
		return noteID
	}
	return truncateRunes(stripControl(title), titleMaxRunes)
}

// headingFromATX1은 코드 펜스 밖의 첫 ATX 1단계 제목 줄 글자를 돌려준다.
// 없으면 빈 문자열.
//
// 코드 펜스: ``` 로 여는 줄과 ~~~ 로 여는 줄. 펜스 안의 '# '는 제목이 아니다 —
// 노트에 예시 마크다운을 적는 일이 잦기 때문이다.
func headingFromATX1(body string) string {
	inFence := false
	var fenceMark string

	for _, line := range strings.Split(body, "\n") {
		trimmed := strings.TrimSpace(line)

		// 펜스 경계 확인 (여는 것과 닫는 것을 같은 표식으로 본다).
		if mark := fenceMarkOf(trimmed); mark != "" {
			if !inFence {
				inFence = true
				fenceMark = mark
			} else if mark == fenceMark {
				inFence = false
				fenceMark = ""
			}
			continue
		}
		if inFence {
			continue
		}

		// '# 제목' — 해시가 하나이고 그 뒤 공백 또는 줄 끝.
		// '## ' 같은 2단계 이상은 1단계 제목이 아니다.
		if !strings.HasPrefix(trimmed, "#") {
			continue
		}
		if len(trimmed) > 1 && trimmed[1] != ' ' {
			continue
		}
		text := strings.TrimSpace(strings.TrimPrefix(trimmed, "#"))
		if text != "" {
			return text
		}
	}
	return ""
}

// fenceMarkOf는 코드 펜스 여는·닫는 표식을 돌려준다 (```, ~~~). 아니면 빈 문자열.
func fenceMarkOf(trimmedLine string) string {
	if strings.HasPrefix(trimmedLine, "```") {
		return "```"
	}
	if strings.HasPrefix(trimmedLine, "~~~") {
		return "~~~"
	}
	return ""
}

// firstNonBlankLine은 본문의 첫 비어 있지 않은 줄을 돌려준다.
func firstNonBlankLine(body string) string {
	for _, line := range strings.Split(body, "\n") {
		if t := strings.TrimSpace(line); t != "" {
			return t
		}
	}
	return ""
}

// stripControl은 제어 문자를 지운다 (줄바꿈·탭은 공백으로 바꾼다).
func stripControl(s string) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsControl(r) {
			if r == '\n' || r == '\r' || r == '\t' {
				b.WriteRune(' ')
			}
			continue
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

// truncateRunes은 룬 수로 자른다 (바이트가 아니라 글자 수).
func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// relNotePath는 응답에 싣는 노트 경로를 만든다 (지시 57 D-43 (5)).
// 형식: '{bucketId}/{noteId}.md' — 슬래시 구분, 노트 루트 기준 상대 경로.
// 절대 경로와 노트 루트 자체는 응답에 싣지 않는다.
func relNotePath(bucketID, noteID string) string {
	return bucketID + "/" + noteID + ".md"
}

// ensureHeading은 본문 맨 앞에 1단계 제목 줄을 넣어 계산된 제목과 맞춘다.
// 이미 1단계 제목 줄이 있으면 본문 그대로 둔다 (중복 제목 방지).
// 코드는 지시 57 D-43 (2).
func ensureHeading(body, title string) string {
	if headingFromATX1(body) != "" {
		return body
	}
	trimmed := strings.TrimSpace(body)
	if trimmed == "" {
		return "# " + title + "\n"
	}
	return "# " + title + "\n\n" + trimmed + "\n"
}
