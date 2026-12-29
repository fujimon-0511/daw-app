package httperr

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// 回数の制限のときは、Retry-After に待つ秒数（切り上げ、1 秒以上）を入れる（13 の 5.2）
func TestErrorHandler_RetryAfter(t *testing.T) {
	tests := []struct {
		wait time.Duration
		want string
	}{
		{1500 * time.Millisecond, "2"},
		{0, "1"},
		{9*time.Minute + 30*time.Second, "570"},
	}
	for _, tt := range tests {
		e := echo.New()
		rec := httptest.NewRecorder()
		c := e.NewContext(httptest.NewRequest(http.MethodGet, "/", nil), rec)

		NewErrorHandler(slog.New(slog.DiscardHandler))(c, apperror.RateLimitedFor(tt.wait))

		assert.Equal(t, http.StatusTooManyRequests, rec.Code)
		assert.Equal(t, tt.want, rec.Header().Get(echo.HeaderRetryAfter), tt.wait.String())
	}
}

func TestResolve_AppErrorKinds(t *testing.T) {
	tests := []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"入力チェック", apperror.Validation(), http.StatusBadRequest, "VALIDATION_ERROR"},
		{"ログインしていない", apperror.Unauthenticated("UNAUTHENTICATED"), http.StatusUnauthorized, "UNAUTHENTICATED"},
		{"条件を満たしていない", apperror.Forbidden("TERMS_NOT_AGREED"), http.StatusForbidden, "TERMS_NOT_AGREED"},
		{"見つからない（包まれている）", fmt.Errorf("曲の読み込み: %w", apperror.NotFound("SONG_NOT_FOUND")), http.StatusNotFound, "SONG_NOT_FOUND"},
		{"ぶつかった", apperror.Conflict("SONG_CONFLICT"), http.StatusConflict, "SONG_CONFLICT"},
		{"大きすぎる", apperror.TooLarge(), http.StatusRequestEntityTooLarge, "REQUEST_TOO_LARGE"},
		{"回数の制限", apperror.RateLimited(), http.StatusTooManyRequests, "RATE_LIMITED"},
		{"一時的に使えない", apperror.Unavailable("SERVICE_UNAVAILABLE"), http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status, body := Resolve(tt.err)

			assert.Equal(t, tt.status, status)
			assert.Equal(t, tt.code, body.Code)
		})
	}
}

func TestResolve_EchoErrors(t *testing.T) {
	tests := []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"URL が無い", echo.ErrNotFound, http.StatusNotFound, "NOT_FOUND"},
		{"メソッドが違う（404 にそろえる）", echo.ErrMethodNotAllowed, http.StatusNotFound, "NOT_FOUND"},
		{"本文が大きすぎる", echo.ErrStatusRequestEntityTooLarge, http.StatusRequestEntityTooLarge, "REQUEST_TOO_LARGE"},
		{"回数の制限", echo.ErrTooManyRequests, http.StatusTooManyRequests, "RATE_LIMITED"},
		{"形が正しくない", echo.ErrBadRequest, http.StatusBadRequest, "VALIDATION_ERROR"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status, body := Resolve(tt.err)

			assert.Equal(t, tt.status, status)
			assert.Equal(t, tt.code, body.Code)
		})
	}
}

// それ以外のエラーは 500 にし、中身（SQL の文など）は返さない
func TestResolve_UnknownErrorHidesDetail(t *testing.T) {
	status, body := Resolve(errors.New("pq: password authentication failed"))

	assert.Equal(t, http.StatusInternalServerError, status)
	assert.Equal(t, "INTERNAL_ERROR", body.Code)
	assert.NotContains(t, body.Message, "password")
}
