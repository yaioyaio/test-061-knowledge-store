// Package main은 지식 스튜디오 API 서버 엔트리포인트다.
// 규격: 기술 스택 v0.4 — Go + Chi (확정 T-5)
// 라우트: API 명세 §4 (78종) + §5 인증 (5종) = 83종
package main

import (
	"strings"
	"testing"
)

func TestBuildAddr(t *testing.T) {
	tests := []struct {
		name    string
		portEnv string
		want    string
	}{
		{
			name:    "기본 포트",
			portEnv: "",
			want:    "127.0.0.1:8080",
		},
		{
			name:    "사용자 지정 포트",
			portEnv: "3000",
			want:    "127.0.0.1:3000",
		},
		{
			name:    "잘못된 형식 포트 (환경변수 값은 그대로 사용)",
			portEnv: "invalid",
			want:    "127.0.0.1:invalid",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := buildAddr(tt.portEnv)
			if got != tt.want {
				t.Errorf("buildAddr(%q) = %q, want %q", tt.portEnv, got, tt.want)
			}

			// 보안 검증: 항상 127.0.0.1로 시작
			if !strings.HasPrefix(got, "127.0.0.1:") {
				t.Errorf("buildAddr(%q) = %q, 127.0.0.1 접두사가 아님 (보안 위반)", tt.portEnv, got)
			}
		})
	}
}
