package notehandler

// 지시 57 X1 — 제목 추출 순수 함수 단위 테스트.
// 규칙 근거: API 명세 §4.11 (본문 첫 줄이 '# 제목'), 결정 D-43.

import (
	"strings"
	"testing"
)

// TestNoteTitle은 제목 계산 규칙을 검증한다.
func TestNoteTitle(t *testing.T) {
	t.Run("1단계 제목이 있으면 그 글자를 쓴다", func(t *testing.T) {
		body := "# 아키텍처 결정록\n\n본문 내용\n"
		if got := noteTitle(body, "note-x"); got != "아키텍처 결정록" {
			t.Errorf("제목 = %q, 기대 '아키텍처 결정록'", got)
		}
	})

	t.Run("제목 앞뒤 공백은 제거한다", func(t *testing.T) {
		body := "#    여백 있는 제목   \n본문\n"
		if got := noteTitle(body, "note-x"); got != "여백 있는 제목" {
			t.Errorf("제목 = %q, 기대 '여백 있는 제목'", got)
		}
	})

	t.Run("## 만 있으면 첫 비어 있지 않은 줄을 쓴다", func(t *testing.T) {
		// 2단계는 1단계 제목이 아니다 — 첫 줄 규칙으로 내려간다.
		body := "## 소제목\n\n본문\n"
		if got := noteTitle(body, "note-x"); got != "## 소제목" {
			t.Errorf("제목 = %q, 기대 '## 소제목' (첫 줄)", got)
		}
	})

	t.Run("빈 줄을 건너뛴다", func(t *testing.T) {
		body := "\n\n   \n첫째 줄\n둘째 줄\n"
		if got := noteTitle(body, "note-x"); got != "첫째 줄" {
			t.Errorf("제목 = %q, 기대 '첫째 줄'", got)
		}
	})

	t.Run("코드 펜스 안의 # 는 건너뛴다", func(t *testing.T) {
		// 노트에 예시 마크다운을 적는 일이 잦다 — 펜스 안은 제목이 아니다.
		body := "```markdown\n# 예시 제목\n```\n\n# 진짜 제목\n"
		if got := noteTitle(body, "note-x"); got != "진짜 제목" {
			t.Errorf("제목 = %q, 기대 '진짜 제목'", got)
		}
	})

	t.Run("물결 부호 펜스도 건너뛴다", func(t *testing.T) {
		body := "~~~\n# 예시\n~~~\n# 진짜\n"
		if got := noteTitle(body, "note-x"); got != "진짜" {
			t.Errorf("제목 = %q, 기대 '진짜'", got)
		}
	})

	t.Run("펜스가 닫히면 다시 본다", func(t *testing.T) {
		body := "```\n# 가짜\n```\n# 진짜\n"
		if got := noteTitle(body, "note-x"); got != "진짜" {
			t.Errorf("제목 = %q, 기대 '진짜'", got)
		}
	})

	t.Run("빈 본문은 노트 ID", func(t *testing.T) {
		if got := noteTitle("", "note-abc"); got != "note-abc" {
			t.Errorf("빈 본문 제목 = %q, 기대 노트 ID", got)
		}
	})

	t.Run("공백만 있는 본문도 노트 ID", func(t *testing.T) {
		if got := noteTitle("   \n\t\n", "note-abc"); got != "note-abc" {
			t.Errorf("공백 본문 제목 = %q, 기대 노트 ID", got)
		}
	})

	t.Run("80룬으로 자른다", func(t *testing.T) {
		long := "# " + strings.Repeat("가", 200) + "\n"
		got := noteTitle(long, "note-x")
		if n := len([]rune(got)); n != 80 {
			t.Errorf("제목 길이 = %d룬, 기대 80룬", n)
		}
		if strings.Contains(got, "가가가") == false {
			t.Errorf("잘린 앞부분이 본문이 아님: %q", got)
		}
	})

	t.Run("한글 제목이 그대로 남는다", func(t *testing.T) {
		body := "# 게이트 설계 노트\n"
		if got := noteTitle(body, "note-x"); got != "게이트 설계 노트" {
			t.Errorf("제목 = %q, 기대 '게이트 설계 노트'", got)
		}
	})

	t.Run("제어 문자를 제거한다", func(t *testing.T) {
		// 응답에 실리는 글자라 제어 문자를 남기지 않는다.
		body := "# 제목\x00\u0007\n본문\n"
		got := noteTitle(body, "note-x")
		if strings.ContainsRune(got, 0) || strings.ContainsRune(got, 7) {
			t.Errorf("제목에 제어 문자가 남음: %q", got)
		}
		if got != "제목" {
			t.Errorf("제목 = %q, 기대 '제목'", got)
		}
	})

	t.Run("줄바꿈·탭은 공백으로 바꾼다", func(t *testing.T) {
		body := "# 줄1\n줄2\n본문\n"
		got := noteTitle(body, "note-x")
		if strings.Contains(got, "\n") {
			t.Errorf("제목에 줄바꿈이 남음: %q", got)
		}
	})
}

// TestEnsureHeading은 본문 앞 제목 줄 채우기를 검증한다 (결정 D-43 (2)).
func TestEnsureHeading(t *testing.T) {
	t.Run("1단계 제목이 있으면 그대로 둔다", func(t *testing.T) {
		body := "# 기존 제목\n본문\n"
		got := ensureHeading(body, "요청 제목")
		if got != body {
			t.Errorf("본문이 바뀜: %q", got)
		}
	})

	t.Run("빈 본문은 제목 한 줄로 시작한다", func(t *testing.T) {
		got := ensureHeading("", "새 노트")
		if got != "# 새 노트\n" {
			t.Errorf("빈 본문 결과 = %q, 기대 '# 새 노트\\n'", got)
		}
	})

	t.Run("제목 줄이 없으면 맨 앞에 붙인다", func(t *testing.T) {
		got := ensureHeading("첫째 줄\n둘째 줄\n", "제목")
		if !strings.HasPrefix(got, "# 제목\n") {
			t.Errorf("앞부분 = %q, 기대 '# 제목\\n'으로 시작", got)
		}
		if !strings.Contains(got, "첫째 줄") {
			t.Errorf("원본 내용이 사라짐: %q", got)
		}
	})

	t.Run("붙인 뒤 다시 계산하면 같은 제목이 나온다", func(t *testing.T) {
		// 생성 응답의 제목과 다음 조회의 제목이 일치해야 한다.
		body := ensureHeading("첫째 줄\n", "제목")
		if got := noteTitle(body, "note-x"); got != "제목" {
			t.Errorf("재계산 제목 = %q, 기대 '제목'", got)
		}
	})

	t.Run("빈 본문 채운 뒤 재계산도 같다", func(t *testing.T) {
		body := ensureHeading("", "새 노트")
		if got := noteTitle(body, "note-x"); got != "새 노트" {
			t.Errorf("재계산 제목 = %q, 기대 '새 노트'", got)
		}
	})
}

// TestRelNotePath는 응답 경로 형식을 검증한다 (결정 D-43 (5)).
func TestRelNotePath(t *testing.T) {
	got := relNotePath("bkt-1", "note-abc")
	if got != "bkt-1/note-abc.md" {
		t.Errorf("경로 = %q, 기대 'bkt-1/note-abc.md'", got)
	}
	// 절대 경로가 아니다 — 루트 구분자로 시작하지 않는다.
	if strings.HasPrefix(got, "/") {
		t.Errorf("절대 경로 형태: %q", got)
	}
}
