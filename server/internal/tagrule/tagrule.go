// Package tagrule은 태그 자동 규칙 표현식을 파싱·평가한다 (지시 28 D-12).
// 문법: '필드=값' 조건을 ' AND ' 로 이은 것. 필드는 3개뿐:
//
//	kind          — 노드 유형, 완전 일치
//	confidenceTag — EXTRACTED|INFERRED|AMBIGUOUS, 완전 일치
//	sourcePrefix  — 노드 source가 이 값으로 시작
//
// 예: 'kind=concept AND confidenceTag=EXTRACTED', 'sourcePrefix=uploads/'
// 대소문자 구분, 값 양끝 공백 제거, 같은 필드 중복·모르는 필드·빈 값·OR·괄호는 오류.
package tagrule

import (
	"errors"
	"fmt"
	"strings"
)

// 오류 정의.
var (
	// ErrEmpty는 빈 표현식일 때.
	ErrEmpty = errors.New("tagrule: 빈 표현식")
	// ErrUnknownField는 모르는 필드일 때.
	ErrUnknownField = errors.New("tagrule: 모르는 필드")
	// ErrMissingValue는 '필드=' 처럼 값이 없을 때.
	ErrMissingValue = errors.New("tagrule: 값 없음")
	// ErrDuplicateField는 같은 필드가 중복될 때.
	ErrDuplicateField = errors.New("tagrule: 중복 필드")
	// ErrNoEquals는 '='가 없는 조건일 때.
	ErrNoEquals = errors.New("tagrule: '=' 없음")
	// ErrInvalidConfidenceTag는 confidenceTag 값이 열거형에 없을 때.
	ErrInvalidConfidenceTag = errors.New("tagrule: 잘못된 confidenceTag")
	// ErrReservedSyntax는 OR·괄호 등 예약 문법일 때.
	ErrReservedSyntax = errors.New("tagrule: 예약 문법 (OR·괄호)")
)

// 허용 필드.
const (
	FieldKind          = "kind"
	FieldConfidenceTag = "confidenceTag"
	FieldSourcePrefix  = "sourcePrefix"
)

// confidenceTag 열거형 (요구사항 239행 필수 속성).
var validConfidenceTags = map[string]bool{
	"EXTRACTED": true,
	"INFERRED":  true,
	"AMBIGUOUS": true,
}

// Rule은 파싱된 규칙이다. 노드 속성과 대조해 매칭 여부를 판단한다.
type Rule struct {
	// 조건부 — nil이면 해당 조건 없음 (모든 노드 통과).
	Kind          *string
	ConfidenceTag *string
	SourcePrefix  *string
}

// Parse는 표현식을 파싱한다 (지시 28 D-12).
// 문법: '필드=값' 조건을 ' AND ' 로 이은 것. 필드는 kind·confidenceTag·sourcePrefix 세 개뿐.
// 대소문자 구분, 값 양끝 공백 제거. 같은 필드 중복·모르는 필드·빈 값·OR·괄호는 오류.
func Parse(expr string) (Rule, error) {
	var rule Rule

	trimmed := strings.TrimSpace(expr)
	if trimmed == "" {
		return rule, ErrEmpty
	}

	// 예약 문법 검사 — OR·괄호는 허용하지 않는다.
	if strings.Contains(trimmed, "(") || strings.Contains(trimmed, ")") {
		return rule, ErrReservedSyntax
	}
	// 대소문자 구분 없이 OR 검사 (표현식은 대소문자 구분이지만 예약어는 관대하게 거부).
	upper := strings.ToUpper(trimmed)
	if strings.Contains(upper, " OR ") || strings.HasPrefix(upper, "OR ") || strings.HasSuffix(upper, " OR") || upper == "OR" {
		return rule, ErrReservedSyntax
	}

	seen := map[string]bool{}
	// ' AND ' 로 분리 — 양끝 공백을 정리한 뒤 split.
	parts := strings.Split(trimmed, " AND ")
	for _, part := range parts {
		cond := strings.TrimSpace(part)
		if cond == "" {
			return rule, ErrEmpty
		}

		// '=' 위치 찾기 — 첫 번째 '=' 기준으로 필드·값 분리.
		eq := strings.Index(cond, "=")
		if eq < 0 {
			return rule, fmt.Errorf("%w: %q", ErrNoEquals, cond)
		}

		field := strings.TrimSpace(cond[:eq])
		value := strings.TrimSpace(cond[eq+1:])

		if value == "" {
			return rule, fmt.Errorf("%w: 필드 %q", ErrMissingValue, field)
		}

		// 필드 검증.
		switch field {
		case FieldKind:
			if seen[field] {
				return rule, fmt.Errorf("%w: 필드 %q", ErrDuplicateField, field)
			}
			seen[field] = true
			v := value
			rule.Kind = &v
		case FieldConfidenceTag:
			if seen[field] {
				return rule, fmt.Errorf("%w: 필드 %q", ErrDuplicateField, field)
			}
			seen[field] = true
			if !validConfidenceTags[value] {
				return rule, fmt.Errorf("%w: %q (허용: EXTRACTED, INFERRED, AMBIGUOUS)", ErrInvalidConfidenceTag, value)
			}
			v := value
			rule.ConfidenceTag = &v
		case FieldSourcePrefix:
			if seen[field] {
				return rule, fmt.Errorf("%w: 필드 %q", ErrDuplicateField, field)
			}
			seen[field] = true
			v := value
			rule.SourcePrefix = &v
		default:
			return rule, fmt.Errorf("%w: %q (허용: kind, confidenceTag, sourcePrefix)", ErrUnknownField, field)
		}
	}

	return rule, nil
}

// Node는 매칭 판단에 필요한 노드 속성이다.
type Node struct {
	Kind          string
	ConfidenceTag string
	Source        string
}

// Match는 노드가 규칙 조건에 맞는지 판단한다 (지시 28 D-14).
// 조건이 없는 필드는 통과(모든 값 허용). 대소문자 구분.
// D-14: AMBIGUOUS 노드는 규칙에 confidenceTag=AMBIGUOUS가 명시된 경우에만 대상이 된다.
func (r Rule) Match(node Node) bool {
	// D-14: 규칙에 confidenceTag 조건이 없으면 AMBIGUOUS 노드는 대상이 아니다.
	if r.ConfidenceTag == nil && node.ConfidenceTag == "AMBIGUOUS" {
		return false
	}

	if r.Kind != nil && *r.Kind != node.Kind {
		return false
	}
	if r.ConfidenceTag != nil && *r.ConfidenceTag != node.ConfidenceTag {
		return false
	}
	if r.SourcePrefix != nil && !strings.HasPrefix(node.Source, *r.SourcePrefix) {
		return false
	}
	return true
}
