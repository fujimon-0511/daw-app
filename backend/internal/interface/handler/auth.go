package handler

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/openapi"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// AuthService は、ハンドラーが使う auth の usecase（テストでは偽物を入れる）。
type AuthService interface {
	Register(ctx context.Context, in auth.RegisterInput) (*auth.Result, error)
	Login(ctx context.Context, in auth.LoginInput) (*auth.Result, error)
	Logout(ctx context.Context, accessToken string) error
	Refresh(ctx context.Context, refreshToken string) (*auth.RefreshResult, error)
	GetMe(ctx context.Context, userID string) (*auth.Me, error)
	AgreeToTerms(ctx context.Context, userID, version string, displayName *string) (*auth.Me, error)
	UpdateDisplayName(ctx context.Context, userID, displayName string) (*auth.Me, error)
	// Google ログイン（A-05・A-06）
	StartGoogle(ctx context.Context, next string) (*auth.GoogleStart, error)
	CompleteGoogle(ctx context.Context, in auth.GoogleCallbackInput) (*auth.GoogleResult, error)
	// メール確認・パスワード再設定（A-07〜A-10）
	VerifyEmail(ctx context.Context, token string) (*auth.Result, error)
	ResendVerification(ctx context.Context, userID string) (alreadyVerified bool, err error)
	ForgotPassword(ctx context.Context, email, clientIP string) error
	ResetPassword(ctx context.Context, token, password string) error
	// 本人確認のやり直しと退会（A-11・A-16、#143）
	Reauthenticate(ctx context.Context, userID, password string) (*auth.Reauth, error)
	StartGoogleReauth(ctx context.Context, userID string) (*auth.GoogleStart, error)
	ReauthValidUntil(userID, cookie string) *time.Time
	DeleteAccount(ctx context.Context, userID, reauthCookie string) error
}

// Auth は登録・ログイン・ログアウトのハンドラー（A-01・A-02・A-04）。
type Auth struct {
	svc     AuthService
	cookies Cookies
}

// NewAuth は Auth を作る。
func NewAuth(svc AuthService, cookies Cookies) *Auth {
	return &Auth{svc: svc, cookies: cookies}
}

// Register は A-01：メールで新規登録し、そのままログインした状態にする（201）。
func (h *Auth) Register(c *echo.Context) error {
	var req openapi.RegisterRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	res, err := h.svc.Register(c.Request().Context(), auth.RegisterInput{
		Email:        req.Email,
		Password:     req.Password,
		DisplayName:  req.DisplayName,
		TermsVersion: req.TermsVersion,
		ClientIP:     middleware.RateLimitIP(middleware.ClientIP(c)),
	})
	if err != nil {
		return err
	}
	h.cookies.SetSession(c, res.Session)
	return c.JSON(http.StatusCreated, toAuthUser(res.User))
}

// Login は A-02：メール・パスワードでログインする。
func (h *Auth) Login(c *echo.Context) error {
	var req openapi.LoginRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	res, err := h.svc.Login(c.Request().Context(), auth.LoginInput{
		Email:    req.Email,
		Password: req.Password,
		ClientIP: middleware.RateLimitIP(middleware.ClientIP(c)),
	})
	if err != nil {
		return err
	}
	h.cookies.SetSession(c, res.Session)
	return c.JSON(http.StatusOK, toAuthUser(res.User))
}

// Logout は A-04：この端末の更新用トークンを消し、Cookie を消す（ログインしていなくても 204）。
func (h *Auth) Logout(c *echo.Context) error {
	if err := h.svc.Logout(c.Request().Context(), h.cookies.AccessToken(c)); err != nil {
		return err
	}
	h.cookies.ClearSession(c)
	return c.NoContent(http.StatusNoContent)
}

func toAuthUser(u *user.User) openapi.AuthUser {
	return openapi.AuthUser{
		Id:            uuid.MustParse(u.ID),
		Email:         u.Email,
		DisplayName:   u.DisplayName,
		EmailVerified: u.IsVerified(),
	}
}

// bindJSON は本文の JSON を読む。読めないときは 400 VALIDATION_ERROR。
func bindJSON(c *echo.Context, dst any) error {
	if err := c.Bind(dst); err != nil {
		if echo.StatusCode(err) == http.StatusRequestEntityTooLarge {
			return apperror.TooLarge()
		}
		return apperror.Validation()
	}
	return nil
}
