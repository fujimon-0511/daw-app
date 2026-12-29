package middleware_test

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// fakeLimiter は、決まった数だけ通す偽物。受け取った key を覚える。
type fakeLimiter struct {
	left int
	keys []string
}

func (f *fakeLimiter) Hit(key string) port.RateResult {
	f.keys = append(f.keys, key)
	if f.left > 0 {
		f.left--
		return port.RateResult{Allowed: true}
	}
	return port.RateResult{Allowed: false, RetryAfter: 1500 * time.Millisecond}
}

// IPv6 は /64 にそろえて数える（1 つの回線でアドレスを変えながら叩くのを防ぐ）
func TestRateLimitIP(t *testing.T) {
	assert.Equal(t, "203.0.113.5", middleware.RateLimitIP("203.0.113.5"))
	assert.Equal(t, "2001:db8:1:2::/64", middleware.RateLimitIP("2001:db8:1:2:aaaa:bbbb:cccc:dddd"))
	assert.Equal(t, middleware.RateLimitIP("2001:db8:1:2::1"), middleware.RateLimitIP("2001:db8:1:2::ffff"))
	assert.Equal(t, "", middleware.RateLimitIP(""))
}

// 一般の API は、利用者ごとに数え、上限を超えたら 429 RATE_LIMITED と待つ時間を返す（13 の 7.2）
func TestRateLimit(t *testing.T) {
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewJSONHandler(logs, nil))
	limiter := &fakeLimiter{left: 1}
	h := middleware.RateLimit(limiter, logger)(func(c *echo.Context) error { return nil })

	e := echo.New()
	newCtx := func() *echo.Context {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		req.RemoteAddr = "192.0.2.10:1234"
		return e.NewContext(req, httptest.NewRecorder())
	}

	require.NoError(t, h(newCtx()))

	err := h(newCtx())
	appErr, ok := apperror.As(err)
	require.True(t, ok)
	assert.Equal(t, apperror.KindRateLimited, appErr.Kind)
	assert.Equal(t, apperror.CodeRateLimited, appErr.Code)
	assert.Equal(t, 1500*time.Millisecond, appErr.RetryAfter)
	// ログインしていなければ IP で数える
	assert.Equal(t, []string{"ip:192.0.2.10", "ip:192.0.2.10"}, limiter.keys)
	// セキュリティに関わるので WARN（13 の 5.5）
	assert.Contains(t, logs.String(), `"level":"WARN"`)
}
