package middleware_test

import (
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

const appOrigin = "https://example.vercel.app"

func runOrigin(method, origin string) (bool, error) {
	e := echo.New()
	req := httptest.NewRequest(method, "/api/v1/auth/login", nil)
	if origin != "" {
		req.Header.Set(echo.HeaderOrigin, origin)
	}
	c := e.NewContext(req, httptest.NewRecorder())
	reached := false
	err := middleware.Origin(appOrigin)(func(c *echo.Context) error {
		reached = true
		return nil
	})(c)
	return reached, err
}

// データを変える呼び出し（POST・PUT・PATCH・DELETE）は、自分のサイトからのものだけ通す（13 の 4.3、00 の 4.2）
func TestOrigin_ChangingMethods(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		t.Run(method+" 自分のサイト", func(t *testing.T) {
			reached, err := runOrigin(method, appOrigin)
			require.NoError(t, err)
			assert.True(t, reached)
		})
		for name, origin := range map[string]string{
			"ほかのサイト":       "https://evil.example.com",
			"Origin が無い":   "",
			"null":         "null",
			"大文字にしたもの":     "HTTPS://EXAMPLE.VERCEL.APP",
			"最後に / を付けたもの": appOrigin + "/",
			"http に変えたもの":  "http://example.vercel.app",
			"後ろに付け足したもの":   appOrigin + ".evil.example.com",
		} {
			t.Run(method+" "+name, func(t *testing.T) {
				reached, err := runOrigin(method, origin)
				assert.False(t, reached)
				appErr, ok := apperror.As(err)
				require.True(t, ok)
				assert.Equal(t, apperror.KindForbidden, appErr.Kind)
				assert.Equal(t, apperror.CodeOriginNotAllowed, appErr.Code)
			})
		}
	}
}

// 読むだけの呼び出し（GET・HEAD）は Origin を見ない（ブラウザが付けないことがあるため）
func TestOrigin_ReadMethods(t *testing.T) {
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		reached, err := runOrigin(method, "https://evil.example.com")
		require.NoError(t, err)
		assert.True(t, reached, method)
	}
}

func runBodyLimit(t *testing.T, path string, size int) error {
	t.Helper()
	e := echo.New()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(strings.Repeat("a", size)))
	c := e.NewContext(req, httptest.NewRecorder())
	return middleware.BodyLimit()(func(c *echo.Context) error {
		buf := make([]byte, 64*1024)
		for {
			_, err := c.Request().Body.Read(buf)
			if err != nil {
				if err.Error() == "EOF" {
					return nil
				}
				return err
			}
		}
	})(c)
}

// 本文の大きさは、曲データの API が 1MB、それ以外は 16KB まで（13 の 4.3）
func TestBodyLimit(t *testing.T) {
	assert.NoError(t, runBodyLimit(t, "/api/v1/auth/login", middleware.BodyLimitDefault))
	assert.Equal(t, http.StatusRequestEntityTooLarge,
		echo.StatusCode(runBodyLimit(t, "/api/v1/auth/login", middleware.BodyLimitDefault+1)))

	assert.NoError(t, runBodyLimit(t, "/api/v1/songs/abc/data", middleware.BodyLimitSong))
	assert.Equal(t, http.StatusRequestEntityTooLarge,
		echo.StatusCode(runBodyLimit(t, "/api/v1/songs/abc/data", middleware.BodyLimitSong+1)))
}
