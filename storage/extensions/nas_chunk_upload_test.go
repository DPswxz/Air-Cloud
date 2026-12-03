package httpd

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/rs/xid"
	"github.com/sftpgo/sdk"
	"github.com/stretchr/testify/require"

	"github.com/drakkan/sftpgo/v2/internal/common"
	"github.com/drakkan/sftpgo/v2/internal/dataprovider"
)

func TestNASChunkUploadRecovery(t *testing.T) {
	if dataprovider.GetProviderConfig().Driver == "" {
		cfg := dataprovider.Config{
			Driver: dataprovider.MemoryDataProviderName, TrackQuota: 1, BackupsPath: t.TempDir(),
			PasswordHashing: dataprovider.PasswordHashing{Algo: dataprovider.HashingAlgoBcrypt},
		}
		require.NoError(t, dataprovider.Initialize(cfg, t.TempDir(), false))
		t.Cleanup(func() { _ = dataprovider.Close() })
		require.NoError(t, common.Initialize(common.Configuration{}, 0))
	}
	previous := common.Config.UploadMode
	common.Config.UploadMode = common.UploadModeAtomic
	t.Cleanup(func() { common.Config.UploadMode = previous })
	user := dataprovider.User{BaseUser: sdk.BaseUser{
		Username: xid.New().String(), Password: xid.New().String(), HomeDir: t.TempDir(), Status: 1, FirstUpload: 1,
		Permissions: map[string][]string{"/": {dataprovider.PermAny}},
	}}
	require.NoError(t, dataprovider.AddUser(&user, "", "", ""))
	t.Cleanup(func() { _ = dataprovider.DeleteUser(user.Username, "", "", "") })
	const name = "/upload.txt"
	dest := filepath.Join(user.HomeDir, "upload.txt")
	require.NoError(t, os.WriteFile(dest, []byte("old"), 0600))
	require.NoError(t, dataprovider.UpdateUserQuota(&user, 1, 3, true))
	checkUsage := func(size int64) {
		count, used, _, _, err := dataprovider.GetUsedQuota(user.Username)
		require.NoError(t, err)
		require.Equal(t, 1, count)
		require.Equal(t, size, used)
	}
	key := chunkUploadKey{user.Username, "login", "test"}
	open := func() *chunkUpload {
		s, created, status := findChunkUpload(key, name, 6, true)
		require.True(t, created)
		require.Equal(t, http.StatusOK, status)
		defer s.Unlock()
		status, err := s.open(user, httptest.NewRequest("POST", "/file/chunks", nil))
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, status)
		t.Cleanup(func() { s.Lock(); defer s.Unlock(); s.discard(common.ErrTransferAborted) })
		return s
	}
	put := func(s *chunkUpload, offset int, body string, length int64) int {
		r := httptest.NewRequest("POST", "/file/chunks?offset="+strconv.Itoa(offset), strings.NewReader(body))
		r.ContentLength = length
		s.Lock()
		defer s.Unlock()
		code, _ := s.chunk(httptest.NewRecorder(), r, &user)
		return code
	}
	read := func() string {
		b, err := os.ReadFile(dest)
		require.NoError(t, err)
		return string(b)
	}
	s := open()
	_, _, status := findChunkUpload(chunkUploadKey{user.Username, "other-login", "other"}, name, 6, true)
	require.Equal(t, 409, status)
	_, _, status = findChunkUpload(chunkUploadKey{user.Username, "other-login", "test"}, "", 0, false)
	require.Equal(t, 404, status)
	require.Equal(t, 408, put(s, 0, "a", 3))
	require.Zero(t, s.offset)
	require.Equal(t, 200, put(s, 0, "abc", 3))
	require.Equal(t, 200, put(s, 0, "abc", 3))
	require.Equal(t, 409, put(s, 0, "xyz", 3))
	require.Equal(t, 409, put(s, 4, "e", 1))
	require.Equal(t, "old", read())
	require.Equal(t, 200, put(s, 3, "def", 3))
	require.Equal(t, "abcdef", read())
	checkUsage(6)
	require.True(t, s.complete)
	require.Equal(t, 200, put(s, 3, "def", 3))
	require.EqualValues(t, 6, s.offset)
	s.deadline = time.Now().Add(-time.Second)
	s.expire()
	require.Equal(t, "abcdef", read())
	s = open()
	require.Equal(t, 200, put(s, 0, "ABC", 3))
	s.deadline = time.Now().Add(-time.Second)
	s.expire()
	require.Equal(t, "abcdef", read())
	partial, err := filepath.Glob(filepath.Join(user.HomeDir, ".sftpgo-upload.*"))
	require.NoError(t, err)
	require.Empty(t, partial)
	s = open()
	require.Equal(t, 200, put(s, 0, "ghi", 3))
	require.NoError(t, os.WriteFile(dest, []byte("changed elsewhere"), 0600))
	require.NoError(t, dataprovider.UpdateUserQuota(&user, 1, int64(len("changed elsewhere")), true))
	require.Equal(t, 409, put(s, 3, "jkl", 3))
	require.Equal(t, "changed elsewhere", read())
	checkUsage(int64(len("changed elsewhere")))
}
