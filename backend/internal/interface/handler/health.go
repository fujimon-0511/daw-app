// Package handler は HTTP のハンドラー。リクエストを受けて usecase を呼び、結果を JSON で返す。
package handler

import (
	"net/http"

	"github.com/labstack/echo/v5"
)

// HealthResponse は GET /api/v1/health の返事。
type HealthResponse struct {
	Status string `json:"status"`
}

// Health は動いているかを返す仮の版。DB につながるかの確認は S2 で足す。
func Health(c *echo.Context) error {
	return c.JSON(http.StatusOK, HealthResponse{Status: "ok"})
}
