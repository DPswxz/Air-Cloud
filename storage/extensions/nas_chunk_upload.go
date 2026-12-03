package httpd

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-chi/render"
	"github.com/rs/xid"

	"github.com/drakkan/sftpgo/v2/internal/common"
	"github.com/drakkan/sftpgo/v2/internal/dataprovider"
	"github.com/drakkan/sftpgo/v2/internal/jwt"
	"github.com/drakkan/sftpgo/v2/internal/util"
	"github.com/drakkan/sftpgo/v2/internal/vfs"
)

const (
	chunkUploadMaxBytes = 1 << 20
	chunkUploadLifetime = 10 * time.Minute
)

type chunkUploadKey struct {
	username, login, id string
}

type chunkUpload struct {
	sync.Mutex
	key                      chunkUploadKey
	name                     string
	size, offset, lastOffset int64
	lastHash                 [sha256.Size]byte
	original                 os.FileInfo
	resolved                 string
	writer                   *httpdFile
	conn                     *Connection
	complete                 bool
	terminal                 atomic.Bool
	timer                    *time.Timer
	deadline                 time.Time
}

var chunkUploads = struct {
	sync.Mutex
	items map[chunkUploadKey]*chunkUpload
}{items: make(map[chunkUploadKey]*chunkUpload)}

func findChunkUpload(key chunkUploadKey, name string, size int64, start bool) (s *chunkUpload, created bool, status int) {
	chunkUploads.Lock()
	defer chunkUploads.Unlock()
	if s = chunkUploads.items[key]; s != nil {
		return s, false, http.StatusOK
	}
	if !start {
		return nil, false, http.StatusNotFound
	}
	var active, userActive, userEntries int
	for k, upload := range chunkUploads.items {
		if k.username == key.username {
			userEntries++
		}
		if !upload.terminal.Load() {
			active++
			if k.username == key.username {
				userActive++
				if upload.name == name {
					return nil, false, http.StatusConflict
				}
			}
		}
	}
	if active >= 64 || userActive >= 8 || userEntries >= 1024 || len(chunkUploads.items) >= 4096 {
		return nil, false, http.StatusTooManyRequests
	}
	s = &chunkUpload{key: key, name: name, size: size, lastOffset: -1}
	// Publish locked, so a concurrent replay waits until the initial writer exists.
	s.Lock()
	chunkUploads.items[key] = s
	return s, true, http.StatusOK
}

func (s *chunkUpload) touch() {
	s.deadline = time.Now().Add(chunkUploadLifetime)
	if s.timer == nil {
		s.timer = time.AfterFunc(chunkUploadLifetime, s.expire)
	} else {
		s.timer.Reset(chunkUploadLifetime)
	}
}

func (s *chunkUpload) expire() {
	s.Lock()
	defer s.Unlock()
	if s.timer == nil {
		return
	}
	if remaining := time.Until(s.deadline); remaining > 0 {
		// A body finished while a previously scheduled callback waited for the lock.
		return
	}
	s.discard(common.ErrTransferAborted)
}

// Called with the session lock held. An aborted native atomic writer removes its
// private partial file and records transfer accounting through the ordinary close path.
func (s *chunkUpload) discard(cause error) {
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	if s.writer != nil {
		s.writer.AbortUnpublishedUpload(cause)
		_ = s.writer.Close()
		s.writer = nil
	}
	if s.conn != nil {
		common.Connections.Remove(s.conn.GetID())
		s.conn = nil
	}
	s.terminal.Store(true)
	chunkUploads.Lock()
	if chunkUploads.items[s.key] == s {
		delete(chunkUploads.items, s.key)
	}
	chunkUploads.Unlock()
}

func chunkUploadError(w http.ResponseWriter, r *http.Request, status int, err error) {
	sendAPIResponse(w, r, err, http.StatusText(status), status)
}

func (s *chunkUpload) open(user dataprovider.User, r *http.Request) (int, error) {
	protocol := getProtocolFromRequest(r)
	user.ResetFsCache()
	base := common.NewBaseConnection(xid.New().String(), protocol, util.GetHTTPLocalAddress(r), r.RemoteAddr, user)
	// The native transfer outlives this HTTP request. Never retain its body,
	// response controller, cookies or cancellation context.
	info := &http.Request{Method: r.Method, RemoteAddr: r.RemoteAddr, Header: make(http.Header)}
	info.Header.Set("User-Agent", r.UserAgent())
	if addr := r.Context().Value(http.LocalAddrContextKey); addr != nil {
		info = info.WithContext(context.WithValue(context.Background(), http.LocalAddrContextKey, addr))
	}
	conn := &Connection{BaseConnection: base, request: info}
	if err := common.Connections.Add(conn); err != nil {
		return http.StatusTooManyRequests, err
	}
	s.conn = conn
	if !common.Config.IsAtomicUploadEnabled() || common.Config.UploadMode&common.UploadModeAtomicWithResume != 0 {
		return http.StatusNotImplemented, errors.New("atomic chunk uploads unavailable")
	}
	if err := conn.User.CheckFsRoot(conn.ID); err != nil {
		return getMappedStatusCode(err), err
	}
	fs, resolved, err := conn.GetFsAndResolvedPath(s.name)
	if err != nil {
		return getMappedStatusCode(err), err
	}
	if !vfs.IsLocalOsFs(fs) || !fs.IsAtomicUploadSupported() {
		return http.StatusNotImplemented, errors.New("atomic chunk uploads unavailable on this storage")
	}
	if getBoolQueryParam(r, "mkdir_parents") {
		if err := conn.CheckParentDirs(path.Dir(s.name)); err != nil {
			return getMappedStatusCode(err), err
		}
	}
	s.resolved = resolved
	s.original, err = fs.Lstat(resolved)
	if err != nil && !fs.IsNotExist(err) {
		return getMappedStatusCode(err), err
	}
	writer, err := conn.getFileWriter(s.name)
	if err != nil {
		return getMappedStatusCode(err), err
	}
	s.writer = writer.(*httpdFile)
	quota := s.writer.GetTransferQuota()
	if (s.writer.MaxWriteSize > 0 && s.size > s.writer.MaxWriteSize-s.writer.InitialSize) ||
		(quota.AllowedTotalSize > 0 && s.size > quota.AllowedTotalSize) ||
		(quota.AllowedULSize > 0 && s.size > quota.AllowedULSize) {
		return http.StatusRequestEntityTooLarge, common.ErrQuotaExceeded
	}
	s.touch()
	return http.StatusOK, nil
}

func (s *chunkUpload) allowed(user *dataprovider.User) bool {
	dir := path.Dir(s.name)
	ok, _ := user.IsFileAllowed(s.name)
	required := dataprovider.PermUpload
	if s.original != nil && s.original.Mode()&os.ModeSymlink == 0 {
		required = dataprovider.PermOverwrite
	}
	return ok && user.CanAddFilesFromWeb(dir) && user.HasPerm(required, dir) &&
		(user.Filters.MaxUploadFileSize <= 0 || s.size <= user.Filters.MaxUploadFileSize)
}

func (s *chunkUpload) checkDestination(user *dataprovider.User) (int, error) {
	fs, err := user.GetFilesystemForPath(s.name, s.conn.ID)
	if err != nil {
		return getMappedStatusCode(err), err
	}
	if !vfs.IsLocalOsFs(fs) {
		return http.StatusConflict, errors.New("upload destination changed")
	}
	resolved, err := fs.ResolvePath(s.name)
	if err != nil {
		return getMappedStatusCode(err), err
	}
	if resolved != s.resolved {
		return http.StatusConflict, errors.New("upload destination changed")
	}
	info, err := fs.Lstat(resolved)
	if err != nil && !fs.IsNotExist(err) {
		return getMappedStatusCode(err), err
	}
	if s.original == nil && info == nil {
		return http.StatusOK, nil
	}
	if s.original == nil || info == nil || !os.SameFile(info, s.original) ||
		info.Size() != s.original.Size() || !info.ModTime().Equal(s.original.ModTime()) {
		return http.StatusConflict, errors.New("upload destination changed")
	}
	return http.StatusOK, nil
}

// The final chunk is the commit. Only the most recent chunk may be replayed;
// status resolves older/out-of-order requests without writing bytes twice.
func (s *chunkUpload) chunk(w http.ResponseWriter, r *http.Request, user *dataprovider.User) (int, error) {
	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || offset < 0 || r.ContentLength <= 0 || offset > s.size || r.ContentLength > s.size-offset {
		return http.StatusBadRequest, errors.New("invalid chunk offset or length")
	}
	if r.ContentLength > chunkUploadMaxBytes {
		return http.StatusRequestEntityTooLarge, errors.New("chunk too large")
	}
	if offset != s.lastOffset && (s.complete || offset != s.offset) {
		return http.StatusConflict, errors.New("unexpected chunk offset")
	}
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(2 * time.Minute))
	defer rc.SetReadDeadline(time.Time{})
	reader := http.MaxBytesReader(w, r.Body, r.ContentLength)
	if offset == s.lastOffset {
		digest := sha256.New()
		n, err := io.Copy(digest, reader)
		if err != nil || n != r.ContentLength {
			return http.StatusRequestTimeout, io.ErrUnexpectedEOF
		}
		if !bytes.Equal(digest.Sum(nil), s.lastHash[:]) {
			return http.StatusConflict, errors.New("replayed chunk differs")
		}
		return http.StatusOK, nil
	}
	body, err := io.ReadAll(reader)
	if err != nil || int64(len(body)) != r.ContentLength {
		// No payload from this request reached the writer. A retry can use the same offset.
		return http.StatusRequestTimeout, io.ErrUnexpectedEOF
	}
	hash := sha256.Sum256(body)
	final := r.ContentLength == s.size-offset
	// Keep the native writer's per-write quota, cancellation and rate checks.
	for len(body) > 0 {
		part := body[:min(len(body), 32*1024)]
		n, err := s.writer.Write(part)
		if err == nil && n != len(part) {
			err = io.ErrShortWrite
		}
		if err != nil {
			s.discard(err)
			return getMappedStatusCode(err), err
		}
		body = body[n:]
	}
	if final {
		if status, err := s.checkDestination(user); err != nil {
			s.discard(err)
			return status, err
		}
		err := s.writer.Close()
		s.writer = nil
		if err != nil {
			s.discard(err)
			return getMappedStatusCode(err), err
		}
		setModificationTimeFromHeader(r, s.conn, s.name)
		common.Connections.Remove(s.conn.GetID())
		s.conn = nil
		s.complete = true
		s.terminal.Store(true)
	}
	s.lastOffset, s.lastHash = offset, hash
	s.offset += r.ContentLength
	s.touch()
	return http.StatusOK, nil
}

func chunkUploadHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Air-Upload-Protocol", "1")
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	id, op := q.Get("id"), q.Get("op")
	raw, err := hex.DecodeString(id)
	if err != nil || len(id) != 32 || hex.EncodeToString(raw) != id {
		chunkUploadError(w, r, http.StatusBadRequest, errors.New("invalid upload id"))
		return
	}
	switch op {
	case "start", "chunk", "status", "cancel":
	default:
		chunkUploadError(w, r, http.StatusBadRequest, errors.New("invalid operation"))
		return
	}
	if op != "chunk" && r.ContentLength != 0 {
		chunkUploadError(w, r, http.StatusBadRequest, errors.New("unexpected request body"))
		return
	}
	claims, err := jwt.FromContext(r.Context())
	if err != nil || claims.Username == "" || claims.ID == "" || !claims.Audience.Contains(tokenAudienceWebClient) {
		chunkUploadError(w, r, http.StatusUnauthorized, err)
		return
	}
	user, err := getActiveUser(claims.Username, r)
	if err != nil {
		chunkUploadError(w, r, http.StatusForbidden, err)
		return
	}
	defer user.CloseFs()
	var size int64
	var name string
	if op == "start" {
		size, err = strconv.ParseInt(q.Get("size"), 10, 64)
		name = user.GetCleanedPath(q.Get("path"))
		if err != nil || size <= 0 || q.Get("path") == "" || name == "/" {
			chunkUploadError(w, r, http.StatusBadRequest, errors.New("invalid file path or size"))
			return
		}
		if maxUploadFileSize > 0 && size > maxUploadFileSize || user.Filters.MaxUploadFileSize > 0 && size > user.Filters.MaxUploadFileSize {
			chunkUploadError(w, r, http.StatusRequestEntityTooLarge, common.ErrQuotaExceeded)
			return
		}
		if !user.CanAddFilesFromWeb(path.Dir(name)) {
			chunkUploadError(w, r, http.StatusForbidden, os.ErrPermission)
			return
		}
	}
	key := chunkUploadKey{claims.Username, claims.ID, id}
	s, created, status := findChunkUpload(key, name, size, op == "start")
	if s == nil {
		chunkUploadError(w, r, status, nil)
		return
	}
	if !created {
		s.Lock()
	}
	defer s.Unlock()
	if created {
		if status, err := s.open(user, r); err != nil {
			s.discard(err)
			chunkUploadError(w, r, status, err)
			return
		}
	} else if s.terminal.Load() && !s.complete {
		chunkUploadError(w, r, http.StatusNotFound, nil)
		return
	}
	if op == "start" && (s.size != size || s.name != name) {
		chunkUploadError(w, r, http.StatusConflict, errors.New("upload id already used for another file"))
		return
	}
	if op == "cancel" {
		if !s.complete {
			s.discard(common.ErrTransferAborted)
		}
	} else if !s.complete && !s.allowed(&user) {
		s.discard(os.ErrPermission)
		chunkUploadError(w, r, http.StatusForbidden, os.ErrPermission)
		return
	} else if op == "chunk" {
		if status, err := s.chunk(w, r, &user); err != nil {
			chunkUploadError(w, r, status, err)
			return
		}
	}
	render.JSON(w, r, struct {
		Offset   int64 `json:"offset"`
		Complete bool  `json:"complete"`
	}{s.offset, s.complete})
}
