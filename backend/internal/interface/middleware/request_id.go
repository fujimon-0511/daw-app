// Package middleware は、すべての API の前後で行う共通の処理（13 の 4.3）。
package middleware

import (
	"github.com/google/uuid"
	"github.com/labstack/echo/v5"
	echomw "github.com/labstack/echo/v5/middleware"
)

// maxRequestIDLength は、受け取るリクエストID の長さの上限。
// Next.js が付ける UUID（36 文字）より長いものは信じずに作り直す。
const maxRequestIDLength = 64

// RequestID は X-Request-Id を受け取り、無ければ UUID を作る（13 の 8.2）。
// 値は返事のヘッダー X-Request-Id にも付く。
func RequestID() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		inner := echomw.RequestIDWithConfig(echomw.RequestIDConfig{
			Generator: uuid.NewString,
		})(next)
		return func(c *echo.Context) error {
			req := c.Request()
			if !validRequestID(req.Header.Get(echo.HeaderXRequestID)) {
				req.Header.Del(echo.HeaderXRequestID)
			}
			return inner(c)
		}
	}
}

// validRequestID は、ログに入れてよい形か（長すぎず、英数字と - だけ）を確かめる。
func validRequestID(id string) bool {
	if id == "" || len(id) > maxRequestIDLength {
		return false
	}
	for _, r := range id {
		isAlnum := (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')
		if !isAlnum && r != '-' {
			return false
		}
	}
	return true
}
