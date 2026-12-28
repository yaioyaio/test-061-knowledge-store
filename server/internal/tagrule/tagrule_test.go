// tagrule 파서·평가 표 기반 테스트 (지시 28 D-12).

package tagrule

import (
	"errors"
	"testing"
)

// 정상 표현식 6종 이상.
func TestParseValid(t *testing.T) {
	cases := []struct {
		expr string
		want Rule
	}{
		{
			expr: "kind=concept",
			want: Rule{Kind: strp("concept")},
		},
		{
			expr: "confidenceTag=EXTRACTED",
			want: Rule{ConfidenceTag: strp("EXTRACTED")},
		},
		{
			expr: "sourcePrefix=uploads/",
			want: Rule{SourcePrefix: strp("uploads/")},
		},
		{
			expr: "kind=concept AND confidenceTag=EXTRACTED",
			want: Rule{Kind: strp("concept"), ConfidenceTag: strp("EXTRACTED")},
		},
		{
			expr: "kind=document AND sourcePrefix=docs/",
			want: Rule{Kind: strp("document"), SourcePrefix: strp("docs/")},
		},
		{
			expr: "kind=concept AND confidenceTag=INFERRED AND sourcePrefix=notes/",
			want: Rule{Kind: strp("concept"), ConfidenceTag: strp("INFERRED"), SourcePrefix: strp("notes/")},
		},
		{
			// 값 양끝 공백 제거.
			expr: "  kind = concept  ",
			want: Rule{Kind: strp("concept")},
		},
	}

	for _, tc := range cases {
		t.Run(tc.expr, func(t *testing.T) {
			got, err := Parse(tc.expr)
			if err != nil {
				t.Fatalf("Parse(%q) 오류: %v", tc.expr, err)
			}
			if !ruleEqual(got, tc.want) {
				t.Errorf("Parse(%q) = %+v, 기대 %+v", tc.expr, got, tc.want)
			}
		})
	}
}

// 오류 표현식 8종 이상.
func TestParseErrors(t *testing.T) {
	cases := []struct {
		name string
		expr string
		want error
	}{
		{"빈 문자열", "", ErrEmpty},
		{"공백만", "   ", ErrEmpty},
		{"모르는 필드", "foo=bar", ErrUnknownField},
		{"값 없음", "kind=", ErrMissingValue},
		{"중복 필드", "kind=concept AND kind=document", ErrDuplicateField},
		{"OR 예약 문법", "kind=concept OR kind=document", ErrReservedSyntax},
		{"괄호", "(kind=concept)", ErrReservedSyntax},
		{"'=' 없음", "kind", ErrNoEquals},
		{"잘못된 confidenceTag", "confidenceTag=UNKNOWN", ErrInvalidConfidenceTag},
		{"빈 값 (공백뿐)", "kind=   ", ErrMissingValue},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Parse(tc.expr)
			if err == nil {
				t.Fatalf("Parse(%q)가 오류 없음, 기대 %v", tc.expr, tc.want)
			}
			if !errors.Is(err, tc.want) {
				t.Errorf("오류 = %v, 기대 %v", err, tc.want)
			}
		})
	}
}

// Match 평가 — 조건별 통과·거부, D-14 AMBIGUOUS 규칙.
func TestMatch(t *testing.T) {
	cases := []struct {
		name string
		rule Rule
		node Node
		want bool
	}{
		{"빈 규칙은 AMBIGUOUS 제외", Rule{}, Node{ConfidenceTag: "AMBIGUOUS"}, false},
		{"빈 규칙은 EXTRACTED 통과", Rule{}, Node{ConfidenceTag: "EXTRACTED"}, true},
		{"규칙에 AMBIGUOUS 명시 시 AMBIGUOUS 통과", Rule{ConfidenceTag: strp("AMBIGUOUS")}, Node{ConfidenceTag: "AMBIGUOUS"}, true},
		{"규칙에 EXTRACTED 명시 시 AMBIGUOUS 거부", Rule{ConfidenceTag: strp("EXTRACTED")}, Node{ConfidenceTag: "AMBIGUOUS"}, false},
		{"kind 일치", Rule{Kind: strp("concept")}, Node{Kind: "concept"}, true},
		{"kind 불일치", Rule{Kind: strp("concept")}, Node{Kind: "document"}, false},
		{"대소문자 구분", Rule{Kind: strp("concept")}, Node{Kind: "Concept"}, false},
		{"sourcePrefix 일치", Rule{SourcePrefix: strp("uploads/")}, Node{Source: "uploads/doc.pdf"}, true},
		{"sourcePrefix 불일치", Rule{SourcePrefix: strp("uploads/")}, Node{Source: "notes/doc.pdf"}, false},
		{"복합 조건 모두 일치", Rule{Kind: strp("concept"), ConfidenceTag: strp("EXTRACTED"), SourcePrefix: strp("u/")}, Node{Kind: "concept", ConfidenceTag: "EXTRACTED", Source: "u/x"}, true},
		{"복합 조건 하나 불일치", Rule{Kind: strp("concept"), ConfidenceTag: strp("EXTRACTED")}, Node{Kind: "concept", ConfidenceTag: "INFERRED"}, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.rule.Match(tc.node); got != tc.want {
				t.Errorf("Match = %v, 기대 %v", got, tc.want)
			}
		})
	}
}

func strp(s string) *string { return &s }

func ruleEqual(a, b Rule) bool {
	return eqStr(a.Kind, b.Kind) && eqStr(a.ConfidenceTag, b.ConfidenceTag) && eqStr(a.SourcePrefix, b.SourcePrefix)
}

func eqStr(a, b *string) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}
