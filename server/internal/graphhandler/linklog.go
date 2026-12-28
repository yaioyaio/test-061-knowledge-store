// 링크 기록 파일 파서 (지시 36 A1).
// 링크 기록 파일(ws-local/links/{버킷ID}.md)의 줄을 읽어 링크 목록으로 환원한다.
// 이 파일이 수동 링크의 상태 원본이다 (명세 §4.4 — 원본 마크다운 기록).
//
// 줄 형식 두 가지를 읽는다:
//
//	구버전: - 링크: {소스} → {대상} ({유형}) — {노트}
//	신버전: - 링크: {소스} → {대상} ({유형}) [{시각}] — {노트}
//
// 신버전은 시각이 추가돼 기계 판독이 쉽다. 구버전도 그대로 읽는다.
// 형식이 깨진 줄은 건너뛰고 건너뛴 줄 수를 센다 (삭제·덮어쓰기 금지 — 덧붙이기만).
// 유형이 생략된 줄은 LINKS_TO 기본값이다.

package graphhandler

import (
	"strings"
	"time"
)

// ParsedLink는 링크 기록 파일에서 읽은 링크 한 건이다.
type ParsedLink struct {
	SourceGID string
	TargetGID string
	LinkType  string // 빈 값이면 LINKS_TO 기본
	Note      string
	CreatedAt string // ISO-8601 — 구버전 줄은 빈 값
}

// LinkParseResult는 링크 기록 파일 파싱 결과다.
type LinkParseResult struct {
	Links   []ParsedLink
	Skipped int // 형식이 깨진 줄 수
	// Total은 파일의 전체 링크 줄 수(깨진 줄 포함 아님)다.
	Total int
}

// parseLinkLog는 링크 기록 파일 내용을 파싱한다.
// 형식이 깨진 줄은 건너뛰고 Skipped에 센다.
func parseLinkLog(content string) LinkParseResult {
	var res LinkParseResult
	for _, line := range strings.Split(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "- 링크: ") {
			continue
		}
		rest := strings.TrimPrefix(trimmed, "- 링크: ")
		parsed, ok := parseLinkLine(rest)
		if !ok {
			res.Skipped++
			continue
		}
		res.Links = append(res.Links, parsed)
	}
	res.Total = len(res.Links)
	return res
}

// parseLinkLine은 "- 링크: " 뒤 내용을 파싱한다.
// 형식: {소스} → {대상} ({유형}) — {노트} 또는 {소스} → {대상} ({유형}) [{시각}] — {노트}.
// 유형은 괄호 안, 시각은 대괄호 안이다. 노트는 " — " 뒤 전체다.
// 파싱 실패(소스·대상·화살표 없음)면 ok=false.
func parseLinkLine(rest string) (ParsedLink, bool) {
	var p ParsedLink

	arrow := strings.Index(rest, " → ")
	if arrow < 0 {
		return p, false
	}
	p.SourceGID = strings.TrimSpace(rest[:arrow])
	rest = rest[arrow+len(" → "):]
	if p.SourceGID == "" {
		return p, false
	}

	// 대상: 유형 괄호가 있으면 괄호 전까지, 없으면 줄 끝까지.
	var afterTarget string
	if paren := strings.Index(rest, " ("); paren >= 0 {
		p.TargetGID = strings.TrimSpace(rest[:paren])
		afterTarget = rest[paren+1:] // "({유형}) ..." 형태
	} else if dash := strings.Index(rest, " — "); dash >= 0 {
		p.TargetGID = strings.TrimSpace(rest[:dash])
		afterTarget = rest[dash:] // " — {노트}"
	} else {
		p.TargetGID = strings.TrimSpace(rest)
		afterTarget = ""
	}
	if p.TargetGID == "" {
		return p, false
	}

	// 유형: "(유형)" 또는 "(유형) [시각]" 또는 "(유형) — 노트".
	if strings.HasPrefix(afterTarget, "(") {
		if close := strings.Index(afterTarget, ")"); close > 0 {
			p.LinkType = strings.TrimSpace(afterTarget[1:close])
			afterTarget = afterTarget[close+1:]
		}
	}

	// 시각: "[시각]" — 신버전만 있다. 공백이 섞일 수 있어 트림 후 찾는다.
	afterTargetTrimmed := strings.TrimSpace(afterTarget)
	if strings.HasPrefix(afterTargetTrimmed, "[") {
		if close := strings.Index(afterTargetTrimmed, "]"); close > 0 {
			p.CreatedAt = afterTargetTrimmed[1:close]
			afterTarget = strings.TrimPrefix(afterTargetTrimmed[close+1:], " ")
		} else {
			afterTarget = afterTargetTrimmed
		}
	} else {
		afterTarget = afterTargetTrimmed
	}

	// 노트: " — " 뒤 전체 (없으면 빈 값).
	afterTarget = strings.TrimSpace(afterTarget)
	if strings.HasPrefix(afterTarget, "—") || strings.HasPrefix(afterTarget, "-") {
		// 이모티콘 없이 대시만 남은 경우 처리 — 노트가 아닌 기호가 아니라면 빈 값.
		note := strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(afterTarget, "—"), "-"))
		if note != "" {
			p.Note = note
		}
	} else if afterTarget != "" {
		p.Note = afterTarget
	}

	// 기본 유형 보정.
	if p.LinkType == "" {
		p.LinkType = "LINKS_TO"
	}
	return p, true
}

// formatLinkLineV2는 신버전 링크 기록 한 줄을 생성한다 — 시각 포함.
// 시각은 생성 시각(ISO-8601, UTC)이며 기계 판독을 쉽게 한다.
func formatLinkLineV2(sourceGID, targetGID, linkType, note, createdAt string) string {
	line := "- 링크: " + sourceGID + " → " + targetGID
	if linkType != "" && linkType != "LINKS_TO" {
		line += " (" + linkType + ")"
	}
	if createdAt != "" {
		line += " [" + createdAt + "]"
	}
	if note != "" {
		line += " — " + note
	}
	return line
}

// linkLineExistsV2는 링크 기록 파일에 같은 (소스, 대상, 유형) 줄이 있는지 확인한다.
// 구버전·신버전 줄을 모두 읽는다 (파서 재사용). 파싱에 실패한 줄은 중복 판정에서
// 제외하지 않는다 — 같은 소스·대상 조합의 깨진 줄이 있으면 중복으로 본다
// (삭제·덮어쓰기 금지이므로 깨진 줄을 근거로 새 줄을 막을 수는 없다).
func linkLineExistsV2(content, sourceGID, targetGID, linkType string) bool {
	wantType := linkType
	if wantType == "" {
		wantType = "LINKS_TO"
	}
	for _, line := range strings.Split(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "- 링크: ") {
			continue
		}
		rest := strings.TrimPrefix(trimmed, "- 링크: ")
		parsed, ok := parseLinkLine(rest)
		if !ok {
			// 깨진 줄 — 소스·대상이 추정 가능하면 중복 후보로 본다.
			if arrow := strings.Index(rest, " → "); arrow >= 0 {
				src := strings.TrimSpace(rest[:arrow])
				tgt := strings.TrimSpace(rest[arrow+len(" → "):])
				if src == sourceGID && strings.HasPrefix(tgt, targetGID) {
					return true
				}
			}
			continue
		}
		if parsed.SourceGID == sourceGID && parsed.TargetGID == targetGID && parsed.LinkType == wantType {
			return true
		}
	}
	return false
}

// nowISO는 현재 시각을 ISO-8601(UTC) 문자열로 반환한다.
func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339)
}
