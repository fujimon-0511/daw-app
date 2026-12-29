package middleware

import (
	"time"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// echo の Context に入れるときの名前
const (
	contextKeyUserID    = "middleware.user_id"
	contextKeySessionID = "middleware.session_id"
)

// AccessVerifier は、アクセストークンの署名と期限を確かめる部品（infrastructure/auth の JWT）。
type AccessVerifier interface {
	Verify(token string, now time.Time) (port.AccessClaims, error)
}

// Authenticate は、アクセストークンの Cookie を確かめ、正しければログイン中のユーザーを Context に入れる（13 の 4.3 の 8 番）。
// ここでは止めない（ログインが要らない API もあるため）。止めるのは RequireLogin。
// 一般のレート制限（7 番）でユーザーごとに数えられるよう、レート制限より前に置く。
func Authenticate(v AccessVerifier, tokenFrom func(*echo.Context) string, now func() time.Time) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			if token := tokenFrom(c); token != "" {
				if claims, err := v.Verify(token, now()); err == nil {
					c.Set(contextKeyUserID, claims.UserID)
					c.Set(contextKeySessionID, claims.SessionID)
				}
			}
			return next(c)
		}
	}
}

// RequireLogin は、ログインが要る API で、ログインしていなければ 401 UNAUTHENTICATED を返す（画面は自動で更新してやり直す）。
func RequireLogin() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			if UserID(c) == "" {
				return apperror.Unauthenticated(apperror.CodeUnauthenticated)
			}
			return next(c)
		}
	}
}

// UserID は、ログイン中のユーザーID（ログインしていなければ ""）。
func UserID(c *echo.Context) string {
	id, _ := c.Get(contextKeyUserID).(string)
	return id
}

// SessionID は、ログイン中の端末の番号（JWT の sid。ログインしていなければ ""）。
func SessionID(c *echo.Context) string {
	id, _ := c.Get(contextKeySessionID).(string)
	return id
}
