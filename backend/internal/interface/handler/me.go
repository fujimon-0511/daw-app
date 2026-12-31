package handler

import (
	"errors"
	"net/http"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/openapi"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// Refresh は A-03：更新用トークンを取り替える（14 の 3.3）。
// 更新できなければ 401 REFRESH_INVALID と一緒に Cookie を消す。
// サーバーの不調（500 など）では Cookie を消さない（一時的な不調でログアウトさせない）。
func (h *Auth) Refresh(c *echo.Context) error {
	res, err := h.svc.Refresh(c.Request().Context(), h.cookies.RefreshToken(c))
	if err != nil {
		var ae *apperror.Error
		if errors.As(err, &ae) && ae.Code == user.CodeRefreshInvalid {
			h.cookies.ClearSession(c)
		}
		return err
	}
	if res.Refreshed {
		h.cookies.SetSession(c, res.Session)
	}
	return c.JSON(http.StatusOK, openapi.RefreshResponse{Refreshed: res.Refreshed})
}

// GetMe は A-12：自分の情報。
func (h *Auth) GetMe(c *echo.Context) error {
	me, err := h.svc.GetMe(c.Request().Context(), middleware.UserID(c))
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, h.toMe(c, me))
}

// UpdateMe は A-13：表示名を変える。
func (h *Auth) UpdateMe(c *echo.Context) error {
	var req openapi.UpdateMeRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	me, err := h.svc.UpdateDisplayName(c.Request().Context(), middleware.UserID(c), req.DisplayName)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, h.toMe(c, me))
}

func (h *Auth) toMe(c *echo.Context, me *auth.Me) openapi.Me {
	return openapi.Me{
		Id:                  uuid.MustParse(me.User.ID),
		Email:               me.User.Email,
		DisplayName:         me.User.DisplayName,
		LoginMethod:         openapi.MeLoginMethod(me.User.LoginMethod()),
		EmailVerified:       me.User.IsVerified(),
		TermsAgreed:         me.TermsAgreed,
		TermsAgreedBefore:   me.TermsAgreedBefore,
		CurrentTermsVersion: me.CurrentTermsVersion,
		IsAdmin:             me.IsAdmin,
		// 退会の画面（S-12）が、本人確認を飛ばしてよいかの判断に使う（14 の 7章）
		ReauthValidUntil: h.svc.ReauthValidUntil(me.User.ID, h.cookies.Reauth(c)),
	}
}

// AgreeToTerms は A-15：規約の今の版に同意する。
func (h *Auth) AgreeToTerms(c *echo.Context) error {
	var req openapi.TermsAgreementRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	me, err := h.svc.AgreeToTerms(c.Request().Context(), middleware.UserID(c), req.TermsVersion, req.DisplayName)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, h.toMe(c, me))
}
