// Package notehandler는 노트 엔드포인트를 구현한다.
// 규격: API 명세 §4.11 — 노트 목록·본문 조회·저장·생성·재색인.
// 원본 원칙(P1): 노트는 마크다운 원본, 그래프는 파생물. 원본은 파일 시스템에 보관.
package notehandler

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

const maxBodyBytes = 1024 * 1024 // 1MiB (D6)

// Handler는 노트 요청을 처리한다.
type Handler struct {
	pool     *pgxpool.Pool
	log      *logging.Logger
	notesDir string // 마크다운 원본 루트 (예: ws-local/notes)
	runner   JobRunner
}

// JobRunner는 워커 실행 인터페이스다 (지시 59 D-45) — ingesthandler.JobRunner와
// 같은 메서드 집합을 쓴다. 구현체: ingestrunner.ExecRunner.
type JobRunner interface {
	Start(jobID string)
}

// SetRunner는 워커 실행기를 설정한다 (지시 59 D-45) — 문서 업로드와 같은 방식.
// 실행기가 없으면 재색인 잡은 queued 로 남는다 (기존 동작).
func (h *Handler) SetRunner(r JobRunner) {
	h.runner = r
}

// New는 노트 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger, notesDir string) *Handler {
	return &Handler{pool: pool, log: log, notesDir: notesDir}
}

type noteListItem struct {
	ID        string `json:"id"`
	BucketID  string `json:"bucketId"`
	Title     string `json:"title"`
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	UpdatedAt string `json:"updatedAt"`
}

type noteDetail struct {
	ID        string `json:"id"`
	BucketID  string `json:"bucketId"`
	Title     string `json:"title"`
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	Body      string `json:"body"`
	UpdatedAt string `json:"updatedAt"`
}

// noteMeta는 파일 시스템 노트의 식별 정보를 담는다.
// 노트 ID는 파일명에서 파생: 노트 파일은 {slug}.md 형식으로 저장하고,
// ID는 slug의 해시 접두로 결정적 생성한다.
type noteMeta struct {
	id       string
	bucketID string
	title    string
	path     string
	size     int64
	updated  time.Time
}

// 노트 목록의 정렬 열은 (버킷ID, 노트ID)이고 두 값 모두 NULL이 아니다.
//
// 노트는 테이블이 없다(결정 D-43 — 원본 마크다운이 기준) 따라서 커서에 담는
// 키도 파일의 이름이다. 버킷 폴더 이름과 파일 이름은 os.ReadDir이 이름순으로
// 주므로 예전의 순서(버킷 폴더순 → 폴더 내 파일순)와 같다. 순서를 바꾼 적이
// 없고, 파일 이름은 버킷 안에서 고유하다.
var noteKeys = []pagination.Key{
	{Column: "bucket_id"},
	{Column: "id"},
}

// List는 노트 목록을 반환한다 (GET /notes — 화면 04).
// q는 파일명·본문 첫 줄 검색 (마크다운 원본 스캔).
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 (가)). 기존 키(items, count)는
// 그대로 두고 nextCursor·hasMore을 덧붙인다. 목록을 파일에서 읽으므로 SQL이
// 아니라 메모리에서 자른다 — 도우미의 After로 커서 이후만 남긴다.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	bucket := r.URL.Query().Get("bucketId")

	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, noteKeys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	notes, err := h.scanNotes()
	if err != nil {
		h.log.Error("노트 스캔 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	items := []noteListItem{}
	for _, n := range notes {
		if bucket != "" && n.bucketID != bucket {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(n.title), q) &&
			!strings.Contains(strings.ToLower(filepath.Base(n.path)), q) {
			continue
		}
		// 커서 이후의 행만 남긴다 (키셋). 정렬 순서와 같은 방향이어야 한다.
		if !page.After([]string{n.bucketID, n.id}) {
			continue
		}
		items = append(items, noteListItem{
			ID:        n.id,
			BucketID:  n.bucketID,
			Title:     n.title,
			Path:      n.path,
			SizeBytes: n.size,
			UpdatedAt: apitime.Format(n.updated),
		})
	}

	// 버킷 폴더 이름순 → 각 버킷 내 파일 이름순. 정렬 코드가 없어 순서에
	// 의존했던 예전 동작을 명시한다 — 커서 비교가 이 순서와 같아야 한다.
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].BucketID != items[j].BucketID {
			return items[i].BucketID < items[j].BucketID
		}
		return items[i].ID < items[j].ID
	})

	hasMore := len(items) > limit

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행으로 만든다.
	next := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		next = pagination.CursorOf(noteKeys,
			[]string{last.BucketID, last.ID}, []bool{false, false})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      items,
		"count":      len(items),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	})
}

// writeBadRequest는 쪽 나누기 요청 오류를 400(problem)으로 보낸다.
func (h *Handler) writeBadRequest(w http.ResponseWriter, _ *http.Request, cause error) {
	p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
	switch {
	case errors.Is(cause, pagination.ErrBadLimit):
		p.Detail = "limit은 1 이상의 정수여야 합니다."
	case errors.Is(cause, pagination.ErrBadCursor):
		p.Detail = "cursor를 해석할 수 없습니다."
	default:
		p.Detail = "목록 요청을 해석할 수 없습니다."
	}
	problem.Write(w, p)
}

// Get은 노트 본문을 반환한다 (GET /notes/{noteId} — 화면 04).
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	noteID := chi.URLParam(r, "noteId")

	n, err := h.findByID(noteID)
	if err != nil || n == nil {
		problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
		return
	}

	body, err := os.ReadFile(h.absPath(n.path))
	if err != nil {
		h.log.Error("노트 본문 읽기 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(noteDetail{
		ID:        n.id,
		BucketID:  n.bucketID,
		Title:     n.title,
		Path:      n.path,
		SizeBytes: n.size,
		Body:      string(body),
		UpdatedAt: apitime.Format(n.updated),
	})
}

type saveRequest struct {
	Body string `json:"body"`
}

// Save는 노트를 저장한다 (PUT /notes/{noteId} — 마크다운 원본, P1).
func (h *Handler) Save(w http.ResponseWriter, r *http.Request) {
	noteID := chi.URLParam(r, "noteId")

	var req saveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if len(req.Body) > maxBodyBytes {
		p := problem.New(problem.CodeValidationFailed, http.StatusRequestEntityTooLarge)
		p.Detail = "노트 본문은 1MiB를 초과할 수 없습니다 (D6)."
		problem.Write(w, p)
		return
	}

	n, err := h.findByID(noteID)
	if err != nil || n == nil {
		problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
		return
	}

	if err := os.WriteFile(h.absPath(n.path), []byte(req.Body), 0o644); err != nil {
		h.log.Error("노트 저장 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 57 D-43 (3): 저장은 본문을 그대로 쓰고, 제목은 저장된 본문에서
	// 다시 계산한다 — 제목의 원본이 본문이라 저장 뒤 제목이 바뀔 수 있다.
	info, _ := os.Stat(h.absPath(n.path))
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":        n.id,
		"bucketId":  n.bucketID,
		"title":     noteTitle(req.Body, n.id),
		"path":      n.path,
		"saved":     true,
		"sizeBytes": info.Size(),
		"updatedAt": apitime.Format(time.Now()),
	})
}

type createRequest struct {
	BucketID string `json:"bucketId"`
	Title    string `json:"title"`
	Body     string `json:"body"`
}

// slugPattern은 노트 파일명 허용 문자 — 슬러그 형식 검증.
var slugPattern = regexp.MustCompile(`^[a-z0-9가-힣._/-]+$`)

// Create는 새 노트를 생성한다 (POST /notes — 화면 04).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if len(req.Body) > maxBodyBytes {
		p := problem.New(problem.CodeValidationFailed, http.StatusRequestEntityTooLarge)
		p.Detail = "노트 본문은 1MiB를 초과할 수 없습니다 (D6)."
		problem.Write(w, p)
		return
	}

	// 버킷 존재 확인
	var bucketName string
	err := h.pool.QueryRow(r.Context(),
		"SELECT name FROM bucket WHERE id = $1 AND state = 'active'", req.BucketID).
		Scan(&bucketName)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 노트 ID — 스키마 제약은 없으나 일관성을 위해 note- + 크록포드 26자
	noteID, err := newNoteID()
	if err != nil {
		h.log.Error("노트 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 파일 경로 — {notesDir}/{버킷ID}/{노트ID}.md
	bucketDir := filepath.Join(h.notesDir, req.BucketID)
	if err := os.MkdirAll(bucketDir, 0o755); err != nil {
		h.log.Error("노트 디렉토리 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	filePath := filepath.Join(bucketDir, noteID+".md")

	// 지시 57 D-43 (2): 본문 맨 앞에 1단계 제목 줄을 맞춰 쓴다.
	// 제목의 원본이 본문이므로 파일 내용과 응답 제목이 어긋나면 안 된다.
	body := ensureHeading(req.Body, req.Title)

	if err := os.WriteFile(filePath, []byte(body), 0o644); err != nil {
		h.log.Error("노트 파일 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 57 D-43 (5): 응답 경로는 노트 루트 기준 상대 경로다 — 서버 절대
	// 경로를 싣지 않는다 (NOTES_ROOT 가 절대 경로가 될 수 있어 노출된다).
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":        noteID,
		"bucketId":  req.BucketID,
		"title":     noteTitle(body, noteID),
		"path":      relNotePath(req.BucketID, noteID),
		"sizeBytes": len(body),
	})
}

// Reindex는 노트 재색인 잡을 생성한다 (POST /notes/{noteId}/reindex — 202).
func (h *Handler) Reindex(w http.ResponseWriter, r *http.Request) {
	noteID := chi.URLParam(r, "noteId")

	n, err := h.findByID(noteID)
	if err != nil || n == nil {
		problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
		return
	}

	// 인제스트 잡 생성 (kind=note)
	jobID, err := newJobID()
	if err != nil {
		h.log.Error("잡 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 57 D-43 (5): 잡의 소스 참조도 서버 절대 경로를 싣지 않는다 —
	// 노트 루트 기준 상대 경로다. 워커는 노트 루트와 조인해 읽는다.
	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref)
		 VALUES ($1, $2, 'note', 'queued', $3)`,
		jobID, n.bucketID, n.path)
	if err != nil {
		h.log.Error("재색인 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 59 D-45: 잡 행을 넣은 뒤 곧바로 워커를 시작한다 — 문서 업로드
	// (ingesthandler)와 같은 방식. 실행기가 없으면 잡은 queued 로 남는다.
	// 아직 끝나지 않은 재색인 잡을 막는 정책은 문서 업로드 쪽에도 없다 — 그대로 새 잡을 만든다.
	if h.runner != nil {
		h.runner.Start(jobID)
	}

	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  jobID,
		"status": "queued",
		"noteId": noteID,
	})
}

// scanNotes는 노트 디렉토리를 스캔해 메타데이터 목록을 반환한다.
func (h *Handler) scanNotes() ([]*noteMeta, error) {
	notes := []*noteMeta{}

	buckets, err := os.ReadDir(h.notesDir)
	if err != nil {
		if os.IsNotExist(err) {
			return notes, nil
		}
		return nil, err
	}

	for _, bd := range buckets {
		if !bd.IsDir() {
			continue
		}
		bucketID := bd.Name()
		files, err := os.ReadDir(filepath.Join(h.notesDir, bucketID))
		if err != nil {
			continue
		}
		for _, f := range files {
			if f.IsDir() || filepath.Ext(f.Name()) != ".md" {
				continue
			}
			fullPath := filepath.Join(h.notesDir, bucketID, f.Name())
			info, err := f.Info()
			if err != nil {
				continue
			}
			// 노트 ID는 파일명 확장자 제거
			noteID := strings.TrimSuffix(f.Name(), ".md")
			// 제목은 원본(본문)에서 계산한다 — DB에 노트 테이블이 없어 따로
			// 저장할 자리가 없고, 노트가 원본이라 본문이 기준이다 (결정 D-43).
			// 앞 64KiB만 읽는다 (본문 1MiB × 노트 수를 통째로 읽지 않으려고).
			title := noteTitle(h.readHead(fullPath, titleScanBytes), noteID)
			notes = append(notes, &noteMeta{
				id:       noteID,
				bucketID: bucketID,
				title:    title,
				path:     relNotePath(bucketID, noteID),
				size:     info.Size(),
				updated:  info.ModTime(),
			})
		}
	}

	return notes, nil
}

// findByID는 노트 ID로 노트를 찾는다.
// 응답용 path는 상대 경로지만 파일을 열 때는 루트를 붙여야 한다 (absPath).
func (h *Handler) findByID(noteID string) (*noteMeta, error) {
	notes, err := h.scanNotes()
	if err != nil {
		return nil, err
	}
	for _, n := range notes {
		if n.id == noteID {
			return n, nil
		}
	}
	return nil, nil
}

// absPath는 응답용 상대 경로('{bucketId}/{noteId}.md')를 실제 파일 경로로 되돌린다.
// 지시 57 D-43 (5): 응답에는 상대 경로만 싣고 파일 접근에만 절대 경로를 쓴다.
func (h *Handler) absPath(rel string) string {
	return filepath.Join(h.notesDir, filepath.FromSlash(rel))
}

// readHead는 파일 앞 n바이트만 읽는다 (지시 57 D-43 (4)).
// 목록에서 노트마다 본문을 통째로 읽지 않으려고 — 제목은 맨 앞에 있다.
// 실패하면 빈 문자열을 돌려준다 (제목 계산은 노트 ID로 fall back 된다).
func (h *Handler) readHead(path string, n int) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer func() { _ = f.Close() }()

	buf := make([]byte, n)
	read, err := f.Read(buf)
	if err != nil && read == 0 {
		return ""
	}
	return string(buf[:read])
}

// newNoteID는 노트 ID를 생성한다 — note- + 크록포드 26자.
func newNoteID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "note-" + string(out), nil
}

// newJobID는 인제스트 잡 ID를 생성한다 — job- + 크록포드 26자.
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

// EnsureDir은 노트 디렉토리가 존재하도록 한다 (기동 시 호출).
func (h *Handler) EnsureDir() error {
	return os.MkdirAll(h.notesDir, 0o755)
}
