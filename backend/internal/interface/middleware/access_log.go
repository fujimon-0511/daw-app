package middleware

import (
	"log/slog"
	"time"

	"github.com/labstack/echo/v5"
	echomw "github.com/labstack/echo/v5/middleware"

	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
)

// AccessLog は 1 リクエストにつき 1 行のアクセスログを出す（13 の 8.1）。
//
// エラーはここで HTTPErrorHandler に渡して返事を作り、決まった HTTP の番号とエラーコードを
// ログに入れる。URL の中身（クエリなど）はトークンが入ることがあるので出さず、
// ID を入れない形の route（例：/api/v1/songs/:id）を出す。
//
// 後ろのハンドラーが panic しても 1 行出すため、next をここでも復旧（Recover）で包み、
// panic をエラーに変えてから受け取る（一番外側の復旧は、2・3 番目のミドルウェア自身の panic 用）。
func AccessLog(logger *slog.Logger) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		next = echomw.RecoverWithConfig(RecoverConfig())(next)
		return func(c *echo.Context) error {
			start := time.Now()
			err := next(c)

			errorCode := ""
			if err != nil {
				_, body := httperr.Resolve(err)
				errorCode = body.Code
				c.Echo().HTTPErrorHandler(c, err)
			}

			status := 0
			if res, _ := echo.UnwrapResponse(c.Response()); res != nil {
				status = res.Status
			}

			logger.Info("request done",
				slog.String("request_id", c.Response().Header().Get(echo.HeaderXRequestID)),
				slog.String("method", c.Request().Method),
				slog.String("route", c.Path()),
				slog.Int("status", status),
				slog.Int64("latency_ms", time.Since(start).Milliseconds()),
				// user_id はログインの仕組み（S2）ができてから入れる
				slog.String("user_id", ""),
				// 合言葉で確かめた X-Client-IP（無ければつないできた相手の IP。13 の 4.1）
				slog.String("client_ip", ClientIP(c)),
				slog.String("error_code", errorCode),
			)
			// エラーはもう返事にしたので、上へは渡さない
			return nil
		}
	}
}
