package handler

import (
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// Cookie の設定（14 の 3.2）
const (
	cookieMaxAge = 30 * 24 * time.Hour // アクセストークンの Cookie も 30 日残す（ログアウトで sid を読むため）
	// RefreshCookiePath は、更新用トークンの Cookie を送る先（更新の API だけ）
	RefreshCookiePath = "/api/v1/auth/refresh"
)

// Cookies は、ログインの Cookie の名前と付け方。
// 本番は HTTPS だけで使う印（Secure と名前の頭 __Host-・__Secure-）を付け、手元（http://localhost）では外す。
type Cookies struct {
	Secure bool
}

// AccessName はアクセストークンの Cookie の名前。
func (c Cookies) AccessName() string {
	if c.Secure {
		return "__Host-access"
	}
	return "access"
}

// RefreshName は更新用トークンの Cookie の名前。
func (c Cookies) RefreshName() string {
	if c.Secure {
		return "__Secure-refresh"
	}
	return "refresh"
}

func (c Cookies) cookie(name, value, path string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     path,
		MaxAge:   maxAge,
		HttpOnly: true, // 画面の JavaScript から読めないように
		Secure:   c.Secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// SetSession は、ログインした状態の Cookie を 2 つ設定する。
func (c Cookies) SetSession(ctx *echo.Context, s auth.Session) {
	maxAge := int(cookieMaxAge.Seconds())
	ctx.SetCookie(c.cookie(c.AccessName(), s.AccessToken, "/", maxAge))
	ctx.SetCookie(c.cookie(c.RefreshName(), s.RefreshToken, RefreshCookiePath, maxAge))
}

// ClearSession は、ログインの Cookie（2 つと、本人確認の印）を消す（作ったときと同じ Path で）。
func (c Cookies) ClearSession(ctx *echo.Context) {
	ctx.SetCookie(c.cookie(c.AccessName(), "", "/", -1))
	ctx.SetCookie(c.cookie(c.RefreshName(), "", RefreshCookiePath, -1))
	// 本人確認の印も、ログインと一緒に終える（14 の 3.4）
	ctx.SetCookie(c.reauthCookie("", -1))
}

// ReauthName は、本人確認をやり直した印の Cookie の名前（14 の 7章）。
func (c Cookies) ReauthName() string {
	if c.Secure {
		return "__Host-reauth"
	}
	return "reauth"
}

// reauthCookie は、よそのサイトからの移動では送らない（SameSite=Strict。14 の 3.2）。
func (c Cookies) reauthCookie(value string, maxAge int) *http.Cookie {
	ck := c.cookie(c.ReauthName(), value, "/", maxAge)
	ck.SameSite = http.SameSiteStrictMode
	return ck
}

// SetReauth は、本人確認をやり直した印を 10 分だけ覚える。
func (c Cookies) SetReauth(ctx *echo.Context, value string) {
	ctx.SetCookie(c.reauthCookie(value, int(auth.ReauthTTL.Seconds())))
}

// Reauth は、本人確認の印の Cookie の値（無ければ ""）。
func (c Cookies) Reauth(ctx *echo.Context) string {
	return cookieValue(ctx, c.ReauthName())
}

// OAuthName は、Google ログインの途中の情報の Cookie の名前（14 の 5.2）。
func (c Cookies) OAuthName() string {
	if c.Secure {
		return "__Host-oauth"
	}
	return "oauth"
}

// SetOAuth は、Google の画面へ出るときに、途中の情報（署名付き）を 10 分だけ覚える。
// Google から戻ってくる移動でも送られるよう、SameSite は Lax。
func (c Cookies) SetOAuth(ctx *echo.Context, value string) {
	ctx.SetCookie(c.cookie(c.OAuthName(), value, "/", int(auth.GoogleStateTTL.Seconds())))
}

// ClearOAuth は、途中の情報を消す。
func (c Cookies) ClearOAuth(ctx *echo.Context) {
	ctx.SetCookie(c.cookie(c.OAuthName(), "", "/", -1))
}

// OAuth は、途中の情報の Cookie の値（無ければ ""）。
func (c Cookies) OAuth(ctx *echo.Context) string {
	return cookieValue(ctx, c.OAuthName())
}

// AccessToken は、リクエストのアクセストークンの Cookie の値（無ければ ""）。
func (c Cookies) AccessToken(ctx *echo.Context) string {
	return cookieValue(ctx, c.AccessName())
}

// RefreshToken は、リクエストの更新用トークンの Cookie の値（無ければ ""）。
func (c Cookies) RefreshToken(ctx *echo.Context) string {
	return cookieValue(ctx, c.RefreshName())
}

func cookieValue(ctx *echo.Context, name string) string {
	ck, err := ctx.Cookie(name)
	if err != nil {
		return ""
	}
	return ck.Value
}
