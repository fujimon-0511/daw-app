// Command api は API サーバーを起動する。各層の部品をここで組み立てる（依存の注入）。
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/config"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/logging"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/router"
)

func main() {
	if err := run(); err != nil {
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		logging.New(os.Stderr, slog.LevelInfo).Error("config error", slog.String("error", err.Error()))
		return err
	}
	logger := logging.New(os.Stdout, cfg.LogLevel)

	// Cloud Run は止めるときに SIGTERM を送る。受け取ったら、処理中のリクエストを終えてから止まる
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	e := router.New(logger)

	logger.Info("server starting", slog.String("app_env", cfg.AppEnv), slog.String("port", cfg.Port))
	sc := echo.StartConfig{
		Address:         ":" + cfg.Port,
		HideBanner:      true,
		HidePort:        true,
		GracefulTimeout: 10 * time.Second,
	}
	if err := sc.Start(ctx, e); err != nil {
		logger.Error("server stopped with error", slog.String("error", err.Error()))
		return err
	}
	logger.Info("server stopped")
	return nil
}

var  ciFailCheck  =  1
