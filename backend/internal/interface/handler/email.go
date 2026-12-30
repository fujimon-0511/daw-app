package handler

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/openapi"
)

// VerifyEmail は A-07：確認メールのトークンを確かめ、確認済みにしてログインした状態にする（14 の 4.3）。
// ほかの人でログイン中でも確認した人に切り替えるので、今の端末のログイン（更新用トークンの家族）は先に終える。
func (h *Auth) VerifyEmail(c *echo.Context) error {
	var req openapi.EmailTokenRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	ctx := c.Request().Context()
	res, err := h.svc.VerifyEmail(ctx, req.Token)
	if err != nil {
		return err
	}
	// 前のログインが消せなくても、確認とログインは済んでいるので続ける（消し残しは期限で使えなくなる）
	_ = h.svc.Logout(ctx, h.cookies.AccessToken(c))
	h.cookies.SetSession(c, res.Session)
	return c.JSON(http.StatusOK, toAuthUser(res.User))
}

// ResendVerification は A-08：ログイン中の人へ確認メールを送り直す（14 の 4.4）。
func (h *Auth) ResendVerification(c *echo.Context) error {
	already, err := h.svc.ResendVerification(c.Request().Context(), middleware.UserID(c))
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, openapi.ResendVerificationResponse{AlreadyVerified: already})
}

// ForgotPassword は A-09：再設定のメールを送る。登録の有無にかかわらず 202（14 の 6.3）。
func (h *Auth) ForgotPassword(c *echo.Context) error {
	var req openapi.ForgotPasswordRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	if err := h.svc.ForgotPassword(c.Request().Context(), req.Email, middleware.RateLimitIP(middleware.ClientIP(c))); err != nil {
		return err
	}
	return c.NoContent(http.StatusAccepted)
}

// ResetPassword は A-10：新しいパスワードを設定する。すべての端末をログアウトするので、この端末の Cookie も消す（14 の 3.4）。
func (h *Auth) ResetPassword(c *echo.Context) error {
	var req openapi.ResetPasswordRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	if err := h.svc.ResetPassword(c.Request().Context(), req.Token, req.Password); err != nil {
		return err
	}
	h.cookies.ClearSession(c)
	return c.NoContent(http.StatusNoContent)
}
