package middleware_test

import (
	"errors"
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

// fakeVerifier は "good" だけを正しいトークンとみなす偽物。
type fakeVerifier struct{}

func (fakeVerifier) Verify(token string, _ time.Time) (port.AccessClaims, error) {
	if token == "good" {
		return port.AccessClaims{UserID: "user-1", SessionID: "family-1"}, nil
	}
	return port.AccessClaims{}, errors.New("bad")
}

func runAuth(t *testing.T, token string, require bool) (reached bool, userID string, err error) {
	t.Helper()
	e := echo.New()
	c := e.NewContext(httptest.NewRequest(http.MethodGet, "/api/v1/me", nil), httptest.NewRecorder())
	h := func(c *echo.Context) error {
		reached = true
		userID = middleware.UserID(c)
		return nil
	}
	if require {
		h = middleware.RequireLogin()(h)
	}
	err = middleware.Authenticate(fakeVerifier{}, func(*echo.Context) string { return token }, time.Now)(h)(c)
	return reached, userID, err
}

// 正しいアクセストークンなら、ログイン中のユーザーを後ろの処理に渡す
func TestAuthenticate_Valid(t *testing.T) {
	reached, userID, err := runAuth(t, "good", true)

	require.NoError(t, err)
	assert.True(t, reached)
	assert.Equal(t, "user-1", userID)
}

// ログインが要る API で、トークンが無い・期限切れ・おかしいときは 401 UNAUTHENTICATED（画面は自動で更新する）
func TestRequireLogin_Rejects(t *testing.T) {
	for _, token := range []string{"", "expired-or-bad"} {
		reached, _, err := runAuth(t, token, true)

		assert.False(t, reached)
		appErr, ok := apperror.As(err)
		require.True(t, ok)
		assert.Equal(t, apperror.KindUnauthenticated, appErr.Kind)
		assert.Equal(t, apperror.CodeUnauthenticated, appErr.Code)
	}
}

// ログインが要らない API では、トークンがおかしくても止めない（ログインしていない扱い）
func TestAuthenticate_OptionalWithoutRequire(t *testing.T) {
	reached, userID, err := runAuth(t, "bad", false)

	require.NoError(t, err)
	assert.True(t, reached)
	assert.Empty(t, userID)
}
