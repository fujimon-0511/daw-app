package handler

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/openapi"
)

// Reauth は A-11：パスワードで本人確認をやり直し、10 分有効の印の Cookie を付ける（14 の 7章）。
func (h *Auth) Reauth(c *echo.Context) error {
	var req openapi.ReauthRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	r, err := h.svc.Reauthenticate(c.Request().Context(), middleware.UserID(c), req.Password)
	if err != nil {
		return err
	}
	h.cookies.SetReauth(c, r.Cookie)
	return c.NoContent(http.StatusNoContent)
}

// DeleteMe は A-16：退会する（14 の 7章、03 の 4.8）。Cookie もすべて消す。
func (h *Auth) DeleteMe(c *echo.Context) error {
	if err := h.svc.DeleteAccount(c.Request().Context(), middleware.UserID(c), h.cookies.Reauth(c)); err != nil {
		return err
	}
	h.cookies.ClearSession(c)
	h.cookies.ClearOAuth(c)
	return c.NoContent(http.StatusNoContent)
}
