// Package handler は HTTP のハンドラー。リクエストを受けて usecase を呼び、結果を JSON で返す。
package handler

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// DB の確認を待つ時間。これを過ぎたら「つながらない」とみなす
const healthDBTimeout = 2 * time.Second

// HealthResponse は GET /api/v1/health の返事。
type HealthResponse struct {
	Status string `json:"status"`
}

// Health は A-35：動いているか、DB までつながるかを返す（11 の 3章）。
// つながらないときは 503 SERVICE_UNAVAILABLE（理由はログにだけ出し、返事には入れない）。
func Health(db port.HealthChecker) echo.HandlerFunc {
	return func(c *echo.Context) error {
		ctx, cancel := context.WithTimeout(c.Request().Context(), healthDBTimeout)
		defer cancel()
		if err := db.Ping(ctx); err != nil {
			// apperror（503 になる）と、ログ用の理由の両方をつなぐ
			unavailable := &apperror.Error{
				Code:    apperror.CodeServiceUnavailable,
				Kind:    apperror.KindUnavailable,
				Message: "DB につながりません",
			}
			return fmt.Errorf("health の DB 確認: %w: %w", unavailable, err)
		}
		return c.JSON(http.StatusOK, HealthResponse{Status: "ok"})
	}
}
