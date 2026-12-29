package router

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/ratelimit"
	songuc "github.com/fujimon-0511/daw-app/backend/internal/usecase/song"
)

const (
	testUserID = "0193f6a2-0000-7000-8000-000000000001"
	testSongID = "0193f6a2-0000-7000-8000-0000000000aa"
)

// fakeSongs は曲の usecase の偽物。受け取った値を覚え、決めた結果を返す。
type fakeSongs struct {
	calls  []string
	userID string
	id     string
	title  string
	data   string
	rev    int
	meta   songuc.MetaInput
	err    error
}

func testSong() *song.Song {
	at := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	return &song.Song{ID: testSongID, UserID: testUserID, Title: "曲", Description: "説明", Data: []byte(`{"tempo":120}`), Revision: 3, CreatedAt: at, UpdatedAt: at}
}

func (f *fakeSongs) List(_ context.Context, userID string) (*songuc.ListResult, error) {
	f.calls, f.userID = append(f.calls, "list"), userID
	s := testSong()
	s.Data = nil
	return &songuc.ListResult{Songs: []*song.Song{s}, MaxSongs: 50}, f.err
}

func (f *fakeSongs) Create(_ context.Context, userID, title string, data []byte) (*song.Song, error) {
	f.calls, f.userID, f.title, f.data = append(f.calls, "create"), userID, title, string(data)
	return testSong(), f.err
}

func (f *fakeSongs) Get(_ context.Context, userID, id string) (*song.Song, error) {
	f.calls, f.userID, f.id = append(f.calls, "get"), userID, id
	return testSong(), f.err
}

func (f *fakeSongs) SaveData(_ context.Context, userID, id string, data []byte, rev int) (*songuc.SaveResult, error) {
	f.calls, f.userID, f.id, f.data, f.rev = append(f.calls, "save"), userID, id, string(data), rev
	return &songuc.SaveResult{Revision: rev + 1, UpdatedAt: testSong().UpdatedAt}, f.err
}

func (f *fakeSongs) UpdateMeta(_ context.Context, userID, id string, in songuc.MetaInput) (*song.Song, error) {
	f.calls, f.userID, f.id, f.meta = append(f.calls, "meta"), userID, id, in
	return testSong(), f.err
}

func (f *fakeSongs) Delete(_ context.Context, userID, id string) error {
	f.calls, f.userID, f.id = append(f.calls, "delete"), userID, id
	return f.err
}

func newSongServer(svc *fakeSongs) *echo.Echo {
	e := New(slog.New(slog.DiscardHandler), Deps{
		DB:             &fakeDB{},
		GeneralLimiter: ratelimit.NewMemory(1000, time.Now),
		Songs:          svc,
		CookieSecure:   true,
		AccessVerifier: testJWT,
		ProxySecrets:   []string{testProxySecret},
		AppOrigin:      testAppOrigin,
	})
	return e
}

func TestSongs_RequireLogin(t *testing.T) {
	svc := &fakeSongs{}
	s := newSongServer(svc)
	for _, c := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/songs", ""},
		{http.MethodPost, "/api/v1/songs", `{"title":"曲","data":{}}`},
		{http.MethodGet, "/api/v1/songs/" + testSongID, ""},
		{http.MethodPut, "/api/v1/songs/" + testSongID + "/data", `{"data":{},"revision":1}`},
		{http.MethodPatch, "/api/v1/songs/" + testSongID, `{"title":"x"}`},
		{http.MethodDelete, "/api/v1/songs/" + testSongID, ""},
	} {
		rec := request(s, c.method, c.path, c.body)
		assert.Equal(t, http.StatusUnauthorized, rec.Code, c.method+" "+c.path)
		assert.Equal(t, "UNAUTHENTICATED", errorCode(t, rec))
	}
	assert.Empty(t, svc.calls, "ログインしていなければ usecase まで届かない")
}

func TestSongs_ListAndGet(t *testing.T) {
	svc := &fakeSongs{}
	s := newSongServer(svc)
	cookie := accessCookie(t, time.Now())

	rec := request(s, http.MethodGet, "/api/v1/songs", "", cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"maxSongs":50,"songs":[{"id":"`+testSongID+`","title":"曲","description":"説明","isPublic":false,"publishedAt":null,
		"revision":3,"createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z"}]}`, rec.Body.String())
	assert.Equal(t, testUserID, svc.userID, "持ち主はアクセストークンから決める")

	rec = request(s, http.MethodGet, "/api/v1/songs/"+testSongID, "", cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"id":"`+testSongID+`","title":"曲","description":"説明","isPublic":false,"publishedAt":null,"revision":3,
		"data":{"tempo":120},"createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z"}`, rec.Body.String())
	assert.Equal(t, testSongID, svc.id)
}

func TestSongs_Create(t *testing.T) {
	svc := &fakeSongs{}
	s := newSongServer(svc)
	rec := request(s, http.MethodPost, "/api/v1/songs", `{"title":"はじめての曲","data":{"tempo":120}}`, accessCookie(t, time.Now()))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	assert.Equal(t, "はじめての曲", svc.title)
	assert.JSONEq(t, `{"tempo":120}`, svc.data)
	assert.Equal(t, testUserID, svc.userID)

	// 曲データが無い・JSON が壊れているときは 400
	for _, body := range []string{`{"title":"曲"}`, `{"title":"曲","data":`, ``} {
		rec = request(s, http.MethodPost, "/api/v1/songs", body, accessCookie(t, time.Now()))
		assert.Equal(t, http.StatusBadRequest, rec.Code, body)
	}
}

func TestSongs_SaveData(t *testing.T) {
	svc := &fakeSongs{}
	s := newSongServer(svc)
	cookie := accessCookie(t, time.Now())

	rec := request(s, http.MethodPut, "/api/v1/songs/"+testSongID+"/data", `{"data":{"tempo":99},"revision":3}`, cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"revision":4,"updatedAt":"2026-12-01T10:00:00Z"}`, rec.Body.String(), "曲データは返さない")
	assert.Equal(t, 3, svc.rev)
	assert.JSONEq(t, `{"tempo":99}`, svc.data)

	// 更新番号が無い・0 以下は 400
	for _, body := range []string{`{"data":{}}`, `{"data":{},"revision":0}`, `{"revision":1}`} {
		rec = request(s, http.MethodPut, "/api/v1/songs/"+testSongID+"/data", body, cookie)
		assert.Equal(t, http.StatusBadRequest, rec.Code, body)
	}

	// ぶつかったら 409 と、今の更新番号
	svc.err = &apperror.Error{Code: song.CodeConflict, Kind: apperror.KindConflict, Details: []apperror.Detail{{Field: "revision", Reason: "5"}}}
	rec = request(s, http.MethodPut, "/api/v1/songs/"+testSongID+"/data", `{"data":{},"revision":3}`, cookie)
	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, "SONG_CONFLICT", errorCode(t, rec))
	assert.Contains(t, rec.Body.String(), `"reason":"5"`)
}

func TestSongs_UpdateMetaAndDelete(t *testing.T) {
	svc := &fakeSongs{}
	s := newSongServer(svc)
	cookie := accessCookie(t, time.Now())

	rec := request(s, http.MethodPatch, "/api/v1/songs/"+testSongID, `{"title":"新","isPublic":true}`, cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotNil(t, svc.meta.Title)
	assert.Equal(t, "新", *svc.meta.Title)
	assert.Nil(t, svc.meta.Description, "送っていない項目は変えない")
	require.NotNil(t, svc.meta.IsPublic)
	assert.True(t, *svc.meta.IsPublic)

	rec = request(s, http.MethodDelete, "/api/v1/songs/"+testSongID, "", cookie)
	assert.Equal(t, http.StatusNoContent, rec.Code)
	assert.Equal(t, "delete", svc.calls[len(svc.calls)-1])
}

// 持ち主でない・無い曲は 404 SONG_NOT_FOUND（usecase が返したエラーをそのまま返す）
func TestSongs_NotFoundAndBadID(t *testing.T) {
	svc := &fakeSongs{err: apperror.NotFound(song.CodeNotFound)}
	s := newSongServer(svc)
	cookie := accessCookie(t, time.Now())
	rec := request(s, http.MethodGet, "/api/v1/songs/"+testSongID, "", cookie)
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Equal(t, "SONG_NOT_FOUND", errorCode(t, rec))

	// UUID でない id は、DB に問い合わせず 404
	svc.calls = nil
	for _, id := range []string{"abc", "1", strings.Repeat("a", 100)} {
		rec = request(s, http.MethodDelete, "/api/v1/songs/"+id, "", cookie)
		assert.Equal(t, http.StatusNotFound, rec.Code, id)
		assert.Equal(t, "SONG_NOT_FOUND", errorCode(t, rec))
	}
	assert.Empty(t, svc.calls)
}
