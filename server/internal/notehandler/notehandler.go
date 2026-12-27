// Package notehandler는 노트 엔드포인트를 구현한다.
// 규격: API 명세 §4.11 — 노트 목록·본문 조회·저장·생성·재색인.
// 원본 원칙(P1): 노트는 마크다운 원본, 그래프는 파생물. 원본은 파일 시스템에 보관.
package notehandler

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

const maxBodyBytes = 1024 * 1024 // 1MiB (D6)

// Handler는 노트 요청을 처리한다.
type Handler struct {
	pool      *pgxpool.Pool
	log       *logging.Logger
	notesDir  string // 마크다운 원본 루트 (예: ws-local/notes)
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

// List는 노트 목록을 반환한다 (GET /notes — 화면 04).
// q는 파일명·본문 첫 줄 검색 (마크다운 원본 스캔).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	bucket := r.URL.Query().Get("bucketId")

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
		items = append(items, noteListItem{
			ID:        n.id,
			BucketID:  n.bucketID,
			Title:     n.title,
			Path:      n.path,
			SizeBytes: n.size,
			UpdatedAt: n.updated.UTC().Format(time.RFC3339),
		})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

// Get은 노트 본문을 반환한다 (GET /notes/{noteId} — 화면 04).
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	noteID := chi.URLParam(r, "noteId")

	n, err := h.findByID(noteID)
	if err != nil || n == nil {
		problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
		return
	}

	body, err := os.ReadFile(n.path)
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
		UpdatedAt: n.updated.UTC().Format(time.RFC3339),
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

	if err := os.WriteFile(n.path, []byte(req.Body), 0o644); err != nil {
		h.log.Error("노트 저장 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	info, _ := os.Stat(n.path)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":        n.id,
		"saved":     true,
		"sizeBytes": info.Size(),
		"updatedAt": time.Now().UTC().Format(time.RFC3339),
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

	if err := os.WriteFile(filePath, []byte(req.Body), 0o644); err != nil {
		h.log.Error("노트 파일 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":        noteID,
		"bucketId":  req.BucketID,
		"title":     req.Title,
		"path":      filePath,
		"sizeBytes": len(req.Body),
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

	_, err = h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref)
		 VALUES ($1, $2, 'note', 'queued', $3)`,
		jobID, n.bucketID, n.path)
	if err != nil {
		h.log.Error("재색인 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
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
			notes = append(notes, &noteMeta{
				id:       noteID,
				bucketID: bucketID,
				title:    noteID,
				path:     fullPath,
				size:     info.Size(),
				updated:  info.ModTime(),
			})
		}
	}

	return notes, nil
}

// findByID는 노트 ID로 노트를 찾는다.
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