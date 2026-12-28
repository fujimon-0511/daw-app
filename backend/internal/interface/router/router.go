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

// Deps は、ハンドラーが使う部品。cmd/api で本物を、テストでは偽物を入れる。
type Deps struct {
	DB port.HealthChecker // health で DB につながるかを確かめる
}

// New は API の Echo を作る。
func New(logger *slog.Logger, deps Deps) *echo.Echo {
	e := echo.New()
	e.Logger = logger
	e.HTTPErrorHandler = httperr.NewErrorHandler(logger)

	// ミドルウェアの順番は 13 の 4.3 のとおり。
	// 4 番目以降（合言葉・本文の大きさ・Origin・レート制限・ログイン）は、それぞれの Issue で足す。
	e.Use(echomw.RecoverWithConfig(middleware.RecoverConfig())) // 1. 復旧
	e.Use(middleware.RequestID())                               // 2. リクエストID
	e.Use(middleware.AccessLog(logger))                         // 3. アクセスログ

	v1 := e.Group("/api/v1")
	v1.GET("/health", handler.Health(deps.DB))

	return e
}
