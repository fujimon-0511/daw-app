package router

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/ratelimit"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
)

// fakeDB は DB の代わり（port.HealthChecker の偽物）。err を入れると「つながらない」ふりをする。
type fakeDB struct{ err error }

func (f *fakeDB) Ping(ctx context.Context) error { return f.err }

func newTestServer(t *testing.T) (*echo.Echo, *bytes.Buffer) {
	t.Helper()
	return newTestServerWithDB(t, &fakeDB{})
}

func newTestServerWithDB(t *testing.T, db *fakeDB) (*echo.Echo, *bytes.Buffer) {
	t.Helper()
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewJSONHandler(logs, nil))
	return New(logger, Deps{DB: db, AccessVerifier: testJWT, GeneralLimiter: ratelimit.NewMemory(1000, time.Now), ProxySecrets: []string{testProxySecret}, AppOrigin: testAppOrigin}), logs
}

// テスト用の合言葉と画面の URL（本物ではない）
const (
	testProxySecret = "router-test-secret-0123456789abcd"
	testAppOrigin   = "http://localhost:3000"
)

// serve は Next.js から転送されたのと同じ形（合言葉付き）でリクエストを送る。
func serve(e *echo.Echo, method, path string, header http.Header) *httptest.ResponseRecorder {
	h := http.Header{middleware.HeaderProxySecret: {testProxySecret}}
	for k, v := range header {
		h[k] = v
	}
	return serveRaw(e, method, path, h)
}

// serveRaw は、ヘッダーを足さずにそのまま送る（合言葉が無い呼び出しを試す）。
func serveRaw(e *echo.Echo, method, path string, header http.Header) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	for k, values := range header {
		for _, v := range values {
			req.Header.Add(k, v) // 名前の大文字・小文字を Go の決まりの形にそろえて入れる
		}
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func TestHealth_ReturnsOK(t *testing.T) {
	e, logs := newTestServer(t)

	rec := serve(e, http.MethodGet, "/api/v1/health", nil)

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"status":"ok"}`, rec.Body.String())
	// リクエストID が作られ、返事のヘッダーに付く
	assert.Len(t, rec.Header().Get(echo.HeaderXRequestID), 36)
	// アクセスログが 1 行出る
	var line map[string]any
	require.NoError(t, json.Unmarshal(logs.Bytes(), &line))
	assert.Equal(t, "request done", line["msg"])
	assert.Equal(t, "/api/v1/health", line["route"])
	assert.EqualValues(t, http.StatusOK, line["status"])
}

// A-35 は DB を見ない（Cloud Run の probe 用。#103）。DB が止まっていても 200 を返す
func TestHealth_DBDown_StillReturnsOK(t *testing.T) {
	e, _ := newTestServerWithDB(t, &fakeDB{err: errors.New("dial tcp: connection refused")})

	rec := serve(e, http.MethodGet, "/api/v1/health", nil)

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"status":"ok"}`, rec.Body.String())
}

// A-36 は DB まで確かめる（外部の監視から、たまに呼ぶ。#103）
func TestHealthDB_ReturnsOK(t *testing.T) {
	e, _ := newTestServer(t)

	rec := serve(e, http.MethodGet, "/api/v1/health/db", nil)

	assert.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"status":"ok"}`, rec.Body.String())
}

// DB につながらないときは 503 SERVICE_UNAVAILABLE を返し、理由はログにだけ出す（11 の A-36、13 の 5.3）
func TestHealthDB_DBDown_ReturnsServiceUnavailable(t *testing.T) {
	e, logs := newTestServerWithDB(t, &fakeDB{err: errors.New("dial tcp: connection refused")})

	rec := serve(e, http.MethodGet, "/api/v1/health/db", nil)

	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.NotContains(t, rec.Body.String(), "connection refused")
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeServiceUnavailable, body.Error.Code)
	assert.Contains(t, logs.String(), `"level":"ERROR"`)
	assert.Contains(t, logs.String(), "connection refused")
}

// Next.js から来たリクエストID は、そのまま使う
func TestRequestID_UsesIncomingValue(t *testing.T) {
	e, _ := newTestServer(t)
	id := "0193f6a2-0000-7000-8000-000000000000"

	rec := serve(e, http.MethodGet, "/api/v1/health", http.Header{echo.HeaderXRequestID: {id}})

	assert.Equal(t, id, rec.Header().Get(echo.HeaderXRequestID))
}

// おかしな形のリクエストID は信じずに作り直す
func TestRequestID_ReplacesInvalidValue(t *testing.T) {
	e, _ := newTestServer(t)

	rec := serve(e, http.MethodGet, "/api/v1/health", http.Header{echo.HeaderXRequestID: {"bad id\nwith newline"}})

	got := rec.Header().Get(echo.HeaderXRequestID)
	assert.NotEqual(t, "bad id\nwith newline", got)
	assert.Len(t, got, 36)
}

// 無い URL は 13 の 5.1 の形で 404 NOT_FOUND を返す
func TestUnknownRoute_ReturnsNotFound(t *testing.T) {
	e, _ := newTestServer(t)

	rec := serve(e, http.MethodGet, "/api/v1/nothing", nil)

	assert.Equal(t, http.StatusNotFound, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeNotFound, body.Error.Code)
	assert.Equal(t, rec.Header().Get(echo.HeaderXRequestID), body.Error.RequestID)
}

// ハンドラーが apperror を返すと、種類に合った HTTP の番号とコードになる
func TestAppError_IsConverted(t *testing.T) {
	e, logs := newTestServer(t)
	e.GET("/test/conflict", func(c *echo.Context) error {
		return apperror.Conflict("SONG_CONFLICT")
	})

	rec := serve(e, http.MethodGet, "/test/conflict", nil)

	assert.Equal(t, http.StatusConflict, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, "SONG_CONFLICT", body.Error.Code)
	// 4xx はアクセスログ（INFO）だけで、エラーコードが入る
	var line map[string]any
	require.NoError(t, json.Unmarshal(logs.Bytes(), &line))
	assert.Equal(t, "INFO", line["level"])
	assert.Equal(t, "SONG_CONFLICT", line["error_code"])
	assert.EqualValues(t, http.StatusConflict, line["status"])
}

// 途中で落ちても 500 INTERNAL_ERROR を返し、中身は返さない
func TestPanic_ReturnsInternalError(t *testing.T) {
	e, logs := newTestServer(t)
	e.GET("/test/panic", func(c *echo.Context) error {
		panic("secret detail")
	})

	rec := serve(e, http.MethodGet, "/test/panic", nil)

	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.NotContains(t, rec.Body.String(), "secret detail")
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeInternal, body.Error.Code)
	// 中身はログ（ERROR）にだけ出る
	assert.Contains(t, logs.String(), `"level":"ERROR"`)
	assert.Contains(t, logs.String(), "secret detail")
	// panic したリクエストでもアクセスログが 1 行出る
	var accessLog map[string]any
	for _, raw := range bytes.Split(bytes.TrimSpace(logs.Bytes()), []byte("\n")) {
		var line map[string]any
		require.NoError(t, json.Unmarshal(raw, &line))
		if line["msg"] == "request done" {
			require.Nil(t, accessLog, "アクセスログは 1 行だけ")
			accessLog = line
		}
	}
	require.NotNil(t, accessLog)
	assert.EqualValues(t, http.StatusInternalServerError, accessLog["status"])
	assert.Equal(t, apperror.CodeInternal, accessLog["error_code"])
	assert.Equal(t, rec.Header().Get(echo.HeaderXRequestID), accessLog["request_id"])
}

// 合言葉が無いと、health も含めて 404 を返す（Cloud Run の URL に直接来た人に API があることを教えない。13 の 4.1）
func TestProxySecret_MissingReturnsNotFound(t *testing.T) {
	e, logs := newTestServer(t)

	rec := serveRaw(e, http.MethodGet, "/api/v1/health", nil)

	assert.Equal(t, http.StatusNotFound, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeNotFound, body.Error.Code)
	assert.Contains(t, logs.String(), `"level":"WARN"`)
}

// アクセスログに、Next.js から渡された利用者の IP が入る（13 の 8.1）
func TestAccessLog_ClientIP(t *testing.T) {
	e, logs := newTestServer(t)

	serve(e, http.MethodGet, "/api/v1/health", http.Header{middleware.HeaderClientIP: {"203.0.113.5"}})

	var line map[string]any
	require.NoError(t, json.Unmarshal(logs.Bytes(), &line))
	assert.Equal(t, "203.0.113.5", line["client_ip"])
}

// ほかのサイトからのデータを変える呼び出しは 403 ORIGIN_NOT_ALLOWED
func TestOrigin_RejectsOtherSite(t *testing.T) {
	e, _ := newTestServer(t)
	e.POST("/api/v1/test/echo", func(c *echo.Context) error { return c.NoContent(http.StatusNoContent) })

	rec := serve(e, http.MethodPost, "/api/v1/test/echo", http.Header{echo.HeaderOrigin: {"https://evil.example.com"}})
	assert.Equal(t, http.StatusForbidden, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeOriginNotAllowed, body.Error.Code)

	rec = serve(e, http.MethodPost, "/api/v1/test/echo", http.Header{echo.HeaderOrigin: {testAppOrigin}})
	assert.Equal(t, http.StatusNoContent, rec.Code)
}

// API の返事はキャッシュさせない（13 の 9章）。合言葉で断ったときも同じ
func TestSecurityHeaders(t *testing.T) {
	e, _ := newTestServer(t)

	rec := serve(e, http.MethodGet, "/api/v1/health", nil)
	assert.Equal(t, "no-store", rec.Header().Get(echo.HeaderCacheControl))
	assert.Equal(t, "nosniff", rec.Header().Get(echo.HeaderXContentTypeOptions))

	rec = serveRaw(e, http.MethodGet, "/api/v1/health", nil)
	assert.Equal(t, "no-store", rec.Header().Get(echo.HeaderCacheControl))
}

// 一般のレート制限を超えたら、429 と待つ秒数（Retry-After）を返す（13 の 5.5、#96）
func TestRateLimit_ThroughRouter(t *testing.T) {
	logger := slog.New(slog.DiscardHandler)
	e := New(logger, Deps{
		DB: &fakeDB{}, AccessVerifier: testJWT, GeneralLimiter: ratelimit.NewMemory(1, time.Now),
		ProxySecrets: []string{testProxySecret}, AppOrigin: testAppOrigin,
	})

	assert.Equal(t, http.StatusOK, serve(e, http.MethodGet, "/api/v1/health", nil).Code)
	rec := serve(e, http.MethodGet, "/api/v1/health", nil)

	assert.Equal(t, http.StatusTooManyRequests, rec.Code)
	assert.Contains(t, rec.Body.String(), `"RATE_LIMITED"`)
	seconds, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	require.NoError(t, err)
	assert.Positive(t, seconds)
}

// レート制限の部品を渡し忘れたら、最初のリクエストではなく起動のときに止まる（#96）
func TestNew_RequiresGeneralLimiter(t *testing.T) {
	assert.PanicsWithValue(t, "router: GeneralLimiter がありません（レート制限なしでは動かさない）", func() {
		New(slog.New(slog.DiscardHandler), Deps{DB: &fakeDB{}, AccessVerifier: testJWT})
	})
}

// 本文の長さ（Content-Length）を知らせない送り方でも、上限を超えたら 413（#94）
func TestBodyLimit_UnknownLength(t *testing.T) {
	e, _ := newTestServer(t)
	body := `{"email":"` + strings.Repeat("a", 17*1024) + `","password":"x"}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", io.NopCloser(strings.NewReader(body)))
	req.ContentLength = -1
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", testAppOrigin)
	req.Header.Set("X-Proxy-Secret", testProxySecret)
	rec := httptest.NewRecorder()

	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusRequestEntityTooLarge, rec.Code)
	assert.Contains(t, rec.Body.String(), `"REQUEST_TOO_LARGE"`)
}
