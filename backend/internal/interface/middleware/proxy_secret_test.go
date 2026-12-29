package middleware_test

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
)

// テスト用の合言葉（本物ではない）
const (
	currentSecret  = "current-secret-0123456789abcdefgh"
	previousSecret = "previous-secret-0123456789abcdefg"
)

// runProxySecret は合言葉のミドルウェアだけを通して、ハンドラーまで届いたかと返ったエラーを返す。
func runProxySecret(t *testing.T, secrets []string, header http.Header, remoteAddr string) (reached bool, clientIP, logs string, err error) {
	t.Helper()
	buf := &bytes.Buffer{}
	logger := slog.New(slog.NewJSONHandler(buf, nil))
	e := echo.New()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	for k, values := range header {
		for _, v := range values {
			req.Header.Add(k, v)
		}
	}
	if remoteAddr != "" {
		req.RemoteAddr = remoteAddr
	}
	c := e.NewContext(req, httptest.NewRecorder())
	h := middleware.ProxySecret(secrets, logger)(func(c *echo.Context) error {
		reached = true
		clientIP = middleware.ClientIP(c)
		// 合言葉は後ろの処理に渡さない（うっかりログなどに出さないため）
		assert.Empty(t, c.Request().Header.Get(middleware.HeaderProxySecret))
		return nil
	})
	err = h(c)
	return reached, clientIP, buf.String(), err
}

func assertNotFound(t *testing.T, err error) {
	t.Helper()
	appErr, ok := apperror.As(err)
	require.True(t, ok, "apperror で返す")
	assert.Equal(t, apperror.KindNotFound, appErr.Kind)
	assert.Equal(t, apperror.CodeNotFound, appErr.Code)
}

// 正しい合言葉なら通す
func TestProxySecret_Valid(t *testing.T) {
	reached, _, _, err := runProxySecret(t, []string{currentSecret},
		http.Header{middleware.HeaderProxySecret: {currentSecret}}, "")

	require.NoError(t, err)
	assert.True(t, reached)
}

// 取り替えの間は、古い合言葉も通す（16 の 4.2）
func TestProxySecret_PreviousSecret(t *testing.T) {
	reached, _, _, err := runProxySecret(t, []string{currentSecret, previousSecret},
		http.Header{middleware.HeaderProxySecret: {previousSecret}}, "")

	require.NoError(t, err)
	assert.True(t, reached)
}

// 合言葉が無い・違うときは 404（API があることも教えない。13 の 4.1）。WARN のログを出すが、送られた値は出さない
func TestProxySecret_Rejects(t *testing.T) {
	tests := []struct {
		name   string
		header http.Header
	}{
		{"無い", http.Header{}},
		{"空", http.Header{middleware.HeaderProxySecret: {""}}},
		{"違う", http.Header{middleware.HeaderProxySecret: {"wrong-secret-0123456789abcdefghij"}}},
		{"前の一部だけ", http.Header{middleware.HeaderProxySecret: {currentSecret[:10]}}},
		{"後ろに余分", http.Header{middleware.HeaderProxySecret: {currentSecret + "x"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reached, _, logs, err := runProxySecret(t, []string{currentSecret}, tt.header, "")

			assert.False(t, reached, "ハンドラーまで届かない")
			assertNotFound(t, err)
			assert.Contains(t, logs, `"level":"WARN"`)
			assert.NotContains(t, logs, currentSecret)
			if v := tt.header.Get(middleware.HeaderProxySecret); v != "" {
				assert.NotContains(t, logs, v)
			}
		})
	}
}

// 古い合言葉が空（ふだん）のとき、空の合言葉で通ってしまわない
func TestProxySecret_EmptySecretsNeverMatch(t *testing.T) {
	reached, _, _, err := runProxySecret(t, []string{currentSecret, ""},
		http.Header{middleware.HeaderProxySecret: {""}}, "")

	assert.False(t, reached)
	assertNotFound(t, err)
}

// 合言葉が正しいときだけ X-Client-IP を信じる（13 の 4.1）
func TestProxySecret_ClientIP(t *testing.T) {
	tests := []struct {
		name     string
		clientIP string
		want     string
	}{
		{"IPv4", "203.0.113.5", "203.0.113.5"},
		{"IPv6", "2001:db8::1", "2001:db8::1"},
		{"前後の空白は取る", " 203.0.113.5 ", "203.0.113.5"},
		{"IPv6 のゾーンは外す", "fe80::1%eth0", "fe80::1"},
		{"IPv4 を IPv6 で書いたものは IPv4 にそろえる", "::ffff:203.0.113.5", "203.0.113.5"},
		// おかしな値は信じず、つないできた相手の IP を使う（ログやレート制限の key を汚さない）
		{"IP でない", "not-an-ip\nINJECT", "192.0.2.10"},
		{"無い", "", "192.0.2.10"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			header := http.Header{middleware.HeaderProxySecret: {currentSecret}}
			if tt.clientIP != "" {
				header.Set(middleware.HeaderClientIP, tt.clientIP)
			}
			reached, ip, _, err := runProxySecret(t, []string{currentSecret}, header, "192.0.2.10:54321")

			require.NoError(t, err)
			require.True(t, reached)
			assert.Equal(t, tt.want, ip)
		})
	}
}

// 合言葉を通る前（ログの途中など）では、ClientIP はつないできた相手の IP を返す
func TestClientIP_WithoutProxySecret(t *testing.T) {
	e := echo.New()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "192.0.2.10:54321"
	req.Header.Set(middleware.HeaderClientIP, "203.0.113.5")
	c := e.NewContext(req, httptest.NewRecorder())

	assert.Equal(t, "192.0.2.10", middleware.ClientIP(c))
	assert.False(t, strings.Contains(middleware.ClientIP(c), "203.0.113.5"), "確かめる前の X-Client-IP は信じない")
}
