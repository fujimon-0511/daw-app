package middleware

import (
	"net/http"
	"strings"

	"github.com/labstack/echo/v5"
	echomw "github.com/labstack/echo/v5/middleware"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// Origin は、データを変える呼び出し（POST・PUT・PATCH・DELETE）が自分のサイトから来たかを確かめる（13 の 4.3、00 の 4.2）。
//
// ほかのサイトのページから、ログイン中の人の Cookie を使って勝手に送らせる攻撃（CSRF）を防ぐ。
// ブラウザはこれらのメソッドでは必ず Origin を付けるので、Origin が無い・違うときは 403 ORIGIN_NOT_ALLOWED。
// allowed は APP_ORIGIN（例：https://xxx.vercel.app）で、文字どおりに比べる。
func Origin(allowed string) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			switch c.Request().Method {
			case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
				if c.Request().Header.Get(echo.HeaderOrigin) != allowed {
					return apperror.Forbidden(apperror.CodeOriginNotAllowed)
				}
			}
			return next(c)
		}
	}
}

// 本文の大きさの上限（13 の 4.3）
const (
	BodyLimitDefault = 16 * 1024   // ふつうの API：16KB
	BodyLimitSong    = 1024 * 1024 // 曲データを送る API：1MB
)

// 曲データを送る API の URL の頭（/api/v1/songs/... と、これから作る曲の API）
const songPathPrefix = "/api/v1/songs"

// BodyLimit は本文の大きさを確かめる。超えたら 413 REQUEST_TOO_LARGE（httperr が変える）。
// 曲の API だけ 1MB、それ以外は 16KB。
func BodyLimit() echo.MiddlewareFunc {
	small := echomw.BodyLimit(BodyLimitDefault)
	large := echomw.BodyLimit(BodyLimitSong)
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		smallNext := small(next)
		largeNext := large(next)
		return func(c *echo.Context) error {
			if isSongPath(c.Request().URL.Path) {
				return largeNext(c)
			}
			return smallNext(c)
		}
	}
}

func isSongPath(p string) bool {
	return p == songPathPrefix || strings.HasPrefix(p, songPathPrefix+"/")
}

// SecurityHeaders は、すべての返事に付ける共通のヘッダー（13 の 9章）。
// API の返事はキャッシュさせず、中身の種類をごまかさせない。
func SecurityHeaders() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			h := c.Response().Header()
			h.Set(echo.HeaderCacheControl, "no-store")
			h.Set(echo.HeaderXContentTypeOptions, "nosniff")
			return next(c)
		}
	}
}
