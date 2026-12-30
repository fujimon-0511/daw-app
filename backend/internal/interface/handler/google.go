package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// ログイン画面へ ?error= で渡してよいコード（14 の 5.4）。これ以外は GOOGLE_AUTH_FAILED にまとめる
var googleErrorCodes = []string{
	user.CodeGoogleAuthFailed, user.CodeGoogleEmailNotVerified, user.CodeEmailUsesPassword, apperror.CodeRateLimited,
}

// StartGoogle は A-05：Google の画面へ移す。画面の移動なので、失敗も JSON ではなく /login?error= で返す（14 の 5.4）。
func (h *Auth) StartGoogle(c *echo.Context) error {
	next := c.QueryParam("next")
	start, err := h.svc.StartGoogle(c.Request().Context(), next)
	if err != nil {
		return h.googleFailed(c, err, auth.SafeNext(next))
	}
	h.cookies.SetOAuth(c, start.StateCookie)
	return c.Redirect(http.StatusFound, start.RedirectURL)
}

// GoogleCallback は A-06：Google から戻ってきた人をログインさせ、戻り先か S-13 へ移す（14 の 5章）。
func (h *Auth) GoogleCallback(c *echo.Context) error {
	ctx := c.Request().Context()
	res, err := h.svc.CompleteGoogle(ctx, auth.GoogleCallbackInput{
		Code:        c.QueryParam("code"),
		State:       c.QueryParam("state"),
		Error:       c.QueryParam("error"),
		StateCookie: h.cookies.OAuth(c),
		ClientIP:    middleware.RateLimitIP(middleware.ClientIP(c)),
	})
	// 途中の情報は 1 回だけ使う（14 の 5.2）
	h.cookies.ClearOAuth(c)
	if err != nil {
		next := auth.DefaultNext
		if res != nil {
			next = res.Next
		}
		return h.googleFailed(c, err, next)
	}
	// ほかの人でログイン中だったら、そのログインは終える（A-07 と同じ。消し残しは期限で使えなくなる）
	_ = h.svc.Logout(ctx, h.cookies.AccessToken(c))
	h.cookies.SetSession(c, res.Session)
	if !res.TermsAgreed {
		return c.Redirect(http.StatusFound, withNext("/terms/agree", url.Values{}, res.Next))
	}
	return c.Redirect(http.StatusFound, res.Next)
}

func (h *Auth) googleFailed(c *echo.Context, err error, next string) error {
	code := user.CodeGoogleAuthFailed
	var ae *apperror.Error
	if errors.As(err, &ae) {
		if slices.Contains(googleErrorCodes, ae.Code) {
			code = ae.Code
		}
	} else {
		// DB の不調など。画面の移動なので 500 の JSON は出さず、ログに残す
		c.Logger().Error("google login error",
			slog.String("request_id", c.Response().Header().Get(echo.HeaderXRequestID)), slog.String("error", err.Error()))
	}
	return c.Redirect(http.StatusFound, withNext("/login", url.Values{"error": {code}}, next))
}

func withNext(path string, q url.Values, next string) string {
	if next != auth.DefaultNext {
		q.Set("next", next)
	}
	if len(q) == 0 {
		return path
	}
	return path + "?" + q.Encode()
}
