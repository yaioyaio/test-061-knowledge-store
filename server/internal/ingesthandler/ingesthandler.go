// Package ingesthandler는 인제스트 엔드포인트를 구현한다.
// 규격: API 명세 §4.5 — 버킷별 잡 상태 목록, 잡 조회, 잡 취소.
// 잡 실행은 Python 워커가 담당 (확정 T-6) — 여기서는 상태 조회/취소만.
// 문서 업로드는 멀티파트로 받고 (v0.10), 파일은 서버가 정한 업로드 루트 아래에만 저장한다.
package ingesthandler

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// 업로드 제한 상수 — API 명세 §4.5 (v0.10), 보안 가이드 §4.5.
const (
	// MaxUploadFileSize는 파일당 최대 크기 (10MB).
	MaxUploadFileSize = 10 << 20
	// MaxUploadRequestSize는 요청당 최대 크기 (파일 20개 × 10MB + 멀티파트 오버헤드 여유).
	MaxUploadRequestSize = 210 << 20
	// MaxUploadFileCount는 요청당 최대 파일 개수.
	MaxUploadFileCount = 20
)

// allowedExtensions는 허용 확장자 화이트리스트 — API 명세 §4.5.
var allowedExtensions = map[string]bool{
	".md":       true,
	".markdown": true,
	".txt":      true,
}

// Handler는 인제스트 요청을 처리한다.
type Handler struct {
	pool       *pgxpool.Pool
	log        *logging.Logger
	uploadRoot string // 업로드 루트 — 서버 실행 폴더 기준 'uploads/' (워커와 동일 값, API 명세 §4.5)
}

// New는 인제스트 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{pool: pool, log: log, uploadRoot: DefaultUploadRoot()}
}

// DefaultUploadRoot는 업로드 루트 기본값을 반환한다 — 서버 실행 폴더 기준 'uploads/'.
// 워커(Python)도 같은 값을 쓴다 (지시 10: 한 곳에서 정의).
func DefaultUploadRoot() string {
	return filepath.Join(".", "uploads")
}

type jobResponse struct {
	ID          string  `json:"id"`
	BucketID    string  `json:"bucketId"`
	Kind        string  `json:"kind"`
	State       string  `json:"state"`
	SourceRef   string  `json:"sourceRef,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
	CreatedAt   string  `json:"createdAt"`
	StartedAt   *string `json:"startedAt,omitempty"`
	FinishedAt  *string `json:"finishedAt,omitempty"`
}

// BucketStatus는 버킷별 인제스트 상태 목록을 반환한다
// (GET /buckets/{bucketId}/ingest/status — 화면 05).
func (h *Handler) BucketStatus(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	limit := 50
	if l := r.URL.Query().Get("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	rows, err := h.pool.Query(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at::text, started_at::text, finished_at::text
		 FROM ingest_job WHERE bucket_id = $1
		 ORDER BY queued_at DESC LIMIT $2`, bucketID, limit)
	if err != nil {
		h.log.Error("인제스트 상태 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []jobResponse{}
	for rows.Next() {
		var j jobResponse
		if err := rows.Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &j.CreatedAt, &j.StartedAt, &j.FinishedAt); err != nil {
			h.log.Error("인제스트 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, j)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

// GetJob은 잡 상태를 반환한다 (GET /ingest/jobs/{jobId}).
func (h *Handler) GetJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var j jobResponse
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at::text, started_at::text, finished_at::text
		 FROM ingest_job WHERE id = $1`, jobID).
		Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &j.CreatedAt, &j.StartedAt, &j.FinishedAt)
	if err != nil {
		// 스펙 §2.4: 잡 없음은 404 — node-not-found 대신 bucket 컨텍스트의 표준 코드 재사용 금지.
		// 새 코드 추가는 API 명세 개정 필요 — 여기서는 기존 코드 중 가장 가까운 것으로 처리하고
		// 명세 §2.4에 job-not-found를 추가한다 (별도 커밋).
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	_ = json.NewEncoder(w).Encode(j)
}

// CancelJob은 잡을 취소한다 (DELETE /ingest/jobs/{jobId}).
// 취소 가능한 상태: queued만 (실행 중 잡은 워커가 중단 지점까지 마친 후 취소됨 —
// 현재 워커는 잡 단위 실행이므로 queued만 허용).
func (h *Handler) CancelJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE id = $1 AND state = 'queued'`, jobID)
	if err != nil {
		h.log.Error("잡 취소 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 잡 없음 또는 취소 불가 상태
		var state string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
		if err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusConflict))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// ── 저장소 연결 · 문서 업로드 · 미리보기/커밋 (스펙 §4.5) ────────────────

type repoRequest struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

// ConnectRepo는 저장소 연결 + 자동 인제스트 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/repos — §5.3).
// 잡 실행은 Python 워커가 담당 (T-6) — 여기서는 잡 적재만.
func (h *Handler) ConnectRepo(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var req repoRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Path == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "저장소 경로(path)가 필요합니다."
		problem.Write(w, p)
		return
	}

	// 버킷 존재 확인
	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	jobID, err := newJobID()
	if err != nil {
		h.log.Error("잡 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
		 VALUES ($1, $2, 'repository', 'queued', $3, now())`,
		jobID, bucketID, req.Path)
	if err != nil {
		h.log.Error("저장소 연결 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  jobID,
		"status": "queued",
		"kind":   "repository",
		"path":   req.Path,
	})
}

type uploadSkip struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

// UploadDocument는 문서 업로드 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/documents — 화면 21, R-ING-1).
// 멀티파트(form 필드 'files', 반복)로 받고 파일당 1개 잡을 생성한다.
// 보안: 업로드 루트 아래에만 저장, 파일명 정리, 확장자 화이트리스트, UTF-8 텍스트 확인
// (API 명세 §4.5 v0.10, 보안 가이드 §4.2 경로 순회·§4.5 악성 파일).
// 시맨틱 추출은 LLM 백엔드 필요 — 워커 소관.
func (h *Handler) UploadDocument(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	// 버킷 존재 확인 — 먼저 수행해 없는 버킷은 404 (업로드 파싱 전에 거부)
	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 전체 요청 크기 제한 — 초과 시 MaxBytesError (413)
	r.Body = http.MaxBytesReader(w, r.Body, MaxUploadRequestSize)

	if err := r.ParseMultipartForm(MaxUploadRequestSize); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			p := problem.New(problem.CodeUploadTooLarge, http.StatusRequestEntityTooLarge)
			p.Detail = "업로드 요청이 너무 큽니다 (파일당 10MB, 요청당 최대 20개)."
			problem.Write(w, p)
			return
		}
		// JSON 본문 등 멀티파트가 아닌 요청 — 400 (JSON {path} 입력은 폐기, API 명세 §4.5)
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "multipart/form-data 본문이 필요합니다 (필드 'files')."
		problem.Write(w, p)
		return
	}

	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "업로드 파일(files)이 필요합니다."
		problem.Write(w, p)
		return
	}
	if len(files) > MaxUploadFileCount {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "요청당 최대 20개 파일까지 업로드할 수 있습니다."
		problem.Write(w, p)
		return
	}

	skipped := []uploadSkip{}
	type savedFile struct {
		jobID   string
		relPath string
	}
	var saved []savedFile
	cleanup := func() {
		for _, s := range saved {
			_ = os.Remove(filepath.Join(h.uploadRoot, s.relPath))
		}
	}

	for _, fh := range files {
		name, safeName, reason := validateUploadFile(fh)
		if reason != "" {
			skipped = append(skipped, uploadSkip{Name: name, Reason: reason})
			continue
		}

		jobID, err := newJobID()
		if err != nil {
			h.log.Error("잡 ID 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}

		// 저장 디렉터리: 업로드 루트/{jobId}/ — 잡별 격리
		dir := filepath.Join(h.uploadRoot, jobID)
		if err := os.MkdirAll(dir, 0o750); err != nil {
			h.log.Error("업로드 디렉터리 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}

		dst := filepath.Join(dir, safeName)
		if err := saveUploadFile(fh, dst); err != nil {
			h.log.Error("업로드 파일 저장 실패", err)
			cleanup()
			if errors.Is(err, errUploadTooLarge) {
				p := problem.New(problem.CodeUploadTooLarge, http.StatusRequestEntityTooLarge)
				p.Detail = "파일 크기가 10MB를 초과합니다."
				problem.Write(w, p)
			} else {
				problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			}
			return
		}
		saved = append(saved, savedFile{jobID: jobID, relPath: filepath.Join(jobID, safeName)})

		// source_ref는 업로드 루트 기준 상대 경로 — 워커가 루트 아래로 정규화해 읽음
		relRef := filepath.Join(jobID, safeName)
		if _, err := h.pool.Exec(r.Context(),
			`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
			 VALUES ($1, $2, 'document', 'queued', $3, now())`,
			jobID, bucketID, relRef); err != nil {
			h.log.Error("문서 업로드 잡 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	if len(saved) == 0 {
		// 전부 배제 — 400 (형식 불가)
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "업로드 가능한 파일이 없습니다 (허용: .md .markdown .txt, 최대 10MB)."
		p.Requirement = "R-ING-1"
		problem.Write(w, p)
		return
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":   saved[0].jobID,
		"status":  "queued",
		"kind":    "document",
		"count":   len(saved),
		"skipped": skipped,
	})
}

// errUploadTooLarge는 파일 크기가 초과할 때 반환되는.sentinel 오류다.
var errUploadTooLarge = errors.New("파일 크기 초과")

// validateUploadFile은 업로드 파트의 파일명을 검증하고 안전한 이름을 돌려준다.
// 반환: (원본 파일명, 안전한 파일명, 배제 사유 ""). 사유가 비어 있지 않으면 배제.
// 보안: 경로 구분자·'..'·제어 문자 거부 또는 안전한 이름으로 치환 (보안 가이드 §4.2 경로 순회).
func validateUploadFile(fh *multipart.FileHeader) (string, string, string) {
	orig := filepath.Base(fh.Filename) // 클라이언트가 경로Injection 시도해도 마지막 성분만
	if orig == "" || orig == "." || orig == ".." {
		return fh.Filename, "", "잘못된 파일명"
	}

	// 확장자 화이트리스트 (대소문자 무시)
	ext := strings.ToLower(path.Ext(orig))
	if !allowedExtensions[ext] {
		return orig, "", "허용하지 않는 형식입니다 (허용: .md .markdown .txt)"
	}

	// 크기 제한 (헤더 기준 — 실제 저장 시 재확인)
	if fh.Size > MaxUploadFileSize {
		return orig, "", "파일 크기가 10MB를 초과합니다"
	}

	// 안전한 이름으로 정리: 경로 구분자·'..'·제어 문자 제거
	safe := sanitizeFilename(orig)
	if safe == "" {
		return orig, "", "파일명을 사용할 수 없습니다"
	}
	return orig, safe, ""
}

// sanitizeFilename은 파일명에서 위험 문자를 제거한다.
// 경로 구분자·'..'·제어 문자·유니코드 공백류는 '_'로 치환하고,
// 남은 문제 문자(개별 '.' 포함 '..')는 제거한다.
func sanitizeFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == '/' || r == '\\' || r == '.':
			b.WriteRune('_')
		case unicode.IsControl(r):
			b.WriteRune('_')
		case unicode.IsSpace(r):
			b.WriteRune('_')
		default:
			b.WriteRune(r)
		}
	}
	out := b.String()
	if out == "" {
		return ""
	}
	return out
}

// saveUploadFile은 업로드 파트를 dst에 저장한다.
// 저장 중 크기 초과·내용 검증 실패 시 errUploadTooLarge 또는 오류를 반환하고 쓴 파일을 지운다.
// 검증: 파일당 10MB 제한(http.MaxBytesReader) + http.DetectContentType로 text/* 여부 확인.
func saveUploadFile(fh *multipart.FileHeader, dst string) error {
	src, err := fh.Open()
	if err != nil {
		return err
	}
	defer src.Close()

	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	defer out.Close()

	// 파일당 10MB 제한 — 초과 시 부분 파일 제거
	limited := io.LimitReader(src, MaxUploadFileSize+1)
	written, err := io.Copy(out, limited)
	if err != nil {
		_ = os.Remove(dst)
		return err
	}
	if written > MaxUploadFileSize {
		_ = os.Remove(dst)
		return errUploadTooLarge
	}

	// 저장 후 검증: 앞 512바이트로 content type 확인 (text/* 또는 재귀적 텍스트)
	if err := validateUTF8Text(dst); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return nil
}

// validateUTF8Text는 파일이 유효한 UTF-8 텍스트인지 확인한다.
// http.DetectContentType으로 text/* 여부 + 전체 UTF-8 디코딩 검사.
func validateUTF8Text(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	ct := http.DetectContentType(data)
	if !strings.HasPrefix(ct, "text/") {
		return errors.New("텍스트 파일이 아닙니다: " + ct)
	}
	// UTF-8 디코딩 검사 — 바이너리 위장 텍스트 거부
	if !utf8.Valid(data) {
		return errors.New("유효한 UTF-8 텍스트가 아닙니다")
	}
	return nil
}

// PreviewJob은 시맨틱 추출 결과 미리보기를 반환한다
// (POST /ingest/jobs/{jobId}/preview — 화면 21).
// 추출 파이프라인은 워커 소관 — 현재는 잡 상태와 미리보기 데이터 반환.
func (h *Handler) PreviewJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var state string
	var preview []byte
	err := h.pool.QueryRow(r.Context(),
		"SELECT state::text, preview FROM ingest_job WHERE id = $1", jobID).
		Scan(&state, &preview)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
		return
	}

	var parsed []map[string]any
	if len(preview) > 0 {
		_ = json.Unmarshal(preview, &parsed)
	}
	if parsed == nil {
		parsed = []map[string]any{}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":   jobID,
		"state":   state,
		"preview": parsed,
		"meta": map[string]any{
			"note": "추출 결과는 워커가 생성 — 미리보기 검수 후 commit으로 적재 (R-ING-1)",
		},
	})
}

// CommitJob은 미리보기를 확정해 적재한다 (POST /ingest/jobs/{jobId}/commit — R-ING-1).
// preview_ready 상태에서만 커밋 가능.
func (h *Handler) CommitJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'committed', finished_at = now()
		 WHERE id = $1 AND state = 'preview_ready'`, jobID)
	if err != nil {
		h.log.Error("잡 커밋 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 잡 없음 또는 미리보기 미준비 상태
		var state string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
		if err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusNotFound))
			return
		}
		p := problem.New(problem.CodeValidationFailed, http.StatusConflict)
		p.Detail = "미리보기 준비(preview_ready) 상태에서만 커밋할 수 있습니다."
		problem.Write(w, p)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// DisconnectRepo는 저장소 연결을 해제한다 (POST /ingest/repositories).
// 연결 해제는 잡 이력을 보존하고 후속 연결만 중단 — 원본 보존 원칙.
func (h *Handler) DisconnectRepo(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BucketID string `json:"bucketId"`
		Path     string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.BucketID == "" || req.Path == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 해당 버킷+경로의 실행 중/대기 잡만 취소 — 이력 보존
	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE bucket_id = $1 AND kind = 'repository' AND source_ref = $2
		   AND state IN ('queued','running')`,
		req.BucketID, req.Path)
	if err != nil {
		h.log.Error("저장소 연결 해제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"disconnected":  true,
		"cancelledJobs": tag.RowsAffected(),
	})
}

// newJobID는 인제스트 잡 ID를 생성한다 — 스키마 제약: job- + 크록포드 26자.
func newJobID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "job-" + string(out), nil
}
