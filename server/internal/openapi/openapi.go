// Package openapi는 OpenAPI 문서를 정적 임베드하고 서빙한다.
// 규격: API 명세 §6 — "Go API 서버가 단일 소스로 수동 작성·서빙"
// 원본: server/openapi/openapi.json (API 명세 v0.7에서 생성)
// 접근: 인증 세션 필요 (보안 가이드 §4.3 — 무인증 노출 금지)
package openapi

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed openapi.json
var specFS embed.FS

// Handler는 /api/v1/openapi.json 요청을 처리한다.
// 인증 미들웨어 뒤에 마운트해야 한다 (§6.2).
func Handler(w http.ResponseWriter, r *http.Request) {
	data, err := fs.ReadFile(specFS, "openapi.json")
	if err != nil {
		http.Error(w, `{"type":"about:blank","title":"Internal Server Error","status":500}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(data)
}

// SpecJSON은 원본 OpenAPI JSON 바이트를 반환한다.
// 계약 테스트(스냅샷 대조)에서 사용한다.
func SpecJSON() ([]byte, error) {
	return fs.ReadFile(specFS, "openapi.json")
}
