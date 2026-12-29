// Package router は、ミドルウェアとハンドラーを Echo に登録する。
package router

import (
	"log/slog"

	"github.com/labstack/echo/v5"
	echomw "github.com/labstack/echo/v5/middleware"

	"github.com/fujimon-0511/daw-app/backend/internal/interface/handler"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// Deps は、ハンドラーが使う部品と設定。cmd/api で本物を、テストでは偽物を入れる。
type Deps struct {
	DB             port.HealthChecker  // health で DB につながるかを確かめる
	GeneralLimiter port.GeneralLimiter // 一般の API のレート制限（メモリ。13 の 7.2）

	Auth         handler.AuthService // 登録・ログイン・ログアウト（usecase/auth）
	CookieSecure bool                // 本番は true（Cookie に Secure と __Host- などを付ける。14 の 3.2）

	ProxySecrets []string // Next.js との合言葉（新旧。13 の 4.1）
	AppOrigin    string   // 画面の URL（Origin の確認に使う）
}

// New は API の Echo を作る。
func New(logger *slog.Logger, deps Deps) *echo.Echo {
	e := echo.New()
	e.Logger = logger
	e.HTTPErrorHandler = httperr.NewErrorHandler(logger)

	// ミドルウェアの順番は 13 の 4.3 のとおり。
	// 8 番目以降（ログイン・利用条件）は、それぞれの Issue で足す。
	e.Use(echomw.RecoverWithConfig(middleware.RecoverConfig())) // 1. 復旧
	e.Use(middleware.RequestID())                               // 2. リクエストID
	e.Use(middleware.SecurityHeaders())                         //    共通のヘッダー（断った返事にも付ける。13 の 9章）
	e.Use(middleware.AccessLog(logger))                         // 3. アクセスログ
	e.Use(middleware.ProxySecret(deps.ProxySecrets, logger))    // 4. 合言葉
	e.Use(middleware.BodyLimit())                               // 5. 本文の大きさ
	e.Use(middleware.Origin(deps.AppOrigin))                    // 6. Origin の確認
	e.Use(middleware.RateLimit(deps.GeneralLimiter, logger))    // 7. 一般のレート制限

	v1 := e.Group("/api/v1")
	v1.GET("/health", handler.Health(deps.DB))

	authH := handler.NewAuth(deps.Auth, handler.Cookies{Secure: deps.CookieSecure})
	v1.POST("/auth/register", authH.Register)
	v1.POST("/auth/login", authH.Login)
	v1.POST("/auth/logout", authH.Logout)

	return e
}
