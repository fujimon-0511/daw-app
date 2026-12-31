// Command api は API サーバーを起動する。各層の部品をここで組み立てる（依存の注入）。
package main

import (
	"context"
	"crypto/rand"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/labstack/echo/v5"

	authinfra "github.com/fujimon-0511/daw-app/backend/internal/infrastructure/auth"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/config"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/logging"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/mail"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/ratelimit"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/router"
	authuc "github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
	songuc "github.com/fujimon-0511/daw-app/backend/internal/usecase/song"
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

	// 手元では起動のたびにマイグレーションを流す（16 の 10章）。本番はデプロイの前に Actions から流す（16 の 6.1）
	if cfg.AppEnv == config.EnvLocal {
		if err := persistence.MigrateUp(cfg.DatabaseURL); err != nil {
			logger.Error("migration failed", slog.String("error", err.Error()))
			return err
		}
		logger.Info("migration done")
	}

	db, err := persistence.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("db open failed", slog.String("error", err.Error()))
		return err
	}
	defer func() { _ = db.Close() }()

	mailer, err := mail.NewSMTP(mail.Config{
		Host:       cfg.SMTP.Host,
		Port:       cfg.SMTP.Port,
		Username:   cfg.SMTP.Username,
		Password:   cfg.SMTP.Password,
		From:       cfg.SMTP.From,
		RequireTLS: cfg.SMTP.RequireTLS,
	})
	if err != nil {
		logger.Error("mail config error", slog.String("error", err.Error()))
		return err
	}

	jwt := authinfra.NewJWT(cfg.JWTSigningKey, authuc.AccessTokenTTL)
	// Google ログイン（設定が無い手元では nil のまま。始めようとするとログイン画面へ戻す）
	var google port.GoogleProvider
	if cfg.Google.Enabled() {
		issuer := cfg.Google.Issuer
		if issuer == "" {
			issuer = authinfra.GoogleIssuer
		}
		google = authinfra.NewGoogle(authinfra.GoogleConfig{
			Issuer:       issuer,
			ClientID:     cfg.Google.ClientID,
			ClientSecret: cfg.Google.ClientSecret,
			RedirectURL:  cfg.AppOrigin + "/api/v1/auth/google/callback",
		})
	}
	// 手元で COOKIE_SIGNING_SECRET が無いときは、起動のたびに作る（本番は必須なので、ここは通らない）
	cookieKey := cfg.CookieSigningSecret
	if len(cookieKey) == 0 {
		cookieKey = make([]byte, 32)
		if _, err := rand.Read(cookieKey); err != nil {
			logger.Error("cookie key error", slog.String("error", err.Error()))
			return err
		}
	}
	authSvc := authuc.NewService(authuc.Deps{
		Users:       persistence.NewUserRepository(db),
		Tokens:      persistence.NewRefreshTokenRepository(db),
		EmailTokens: persistence.NewEmailTokenRepository(db),
		Mailer:      mailer,
		Tx:          persistence.NewTransactor(db),
		Hasher:      authinfra.NewBcrypt(authinfra.DefaultBcryptCost),
		Issuer:      jwt,
		Limiter:     ratelimit.NewDB(db.Gorm(), time.Now).WithLogger(logger),
		Google:      google,
		States:      authinfra.NewCookieSealer(cookieKey, "oauth"),
		Reauth:      authinfra.NewCookieSealer(cookieKey, "reauth"),
		Logger:      logger,
	}, authuc.Config{
		TermsVersion: cfg.TermsVersion,
		AdminEmails:  cfg.AdminEmails,
		AppOrigin:    cfg.AppOrigin,
		Limits: authuc.Limits{
			LoginIPPerMin:      cfg.RateLimits.LoginIPPerMin,
			LoginEmailPer15Min: cfg.RateLimits.LoginEmailPer15Min,
			RegisterIPPerHour:  cfg.RateLimits.RegisterIPPerHour,
			MailPerHour:        cfg.RateLimits.MailPerHour,
			MailIPPerHour:      cfg.RateLimits.MailIPPerHour,
			ReauthPer15Min:     cfg.RateLimits.ReauthPer15Min,
		},
	})

	songSvc := songuc.NewService(songuc.Deps{
		Users: persistence.NewUserRepository(db),
		Songs: persistence.NewSongRepository(db),
		Tx:    persistence.NewTransactor(db),
	}, songuc.Config{TermsVersion: cfg.TermsVersion, MaxSongsPerUser: cfg.MaxSongsPerUser})

	e := router.New(logger, router.Deps{
		DB:             db,
		Auth:           authSvc,
		Songs:          songSvc,
		AccessVerifier: jwt,
		CookieSecure:   cfg.AppEnv == config.EnvProduction,
		GeneralLimiter: ratelimit.NewMemory(cfg.RateLimits.GeneralPerMin, time.Now),
		ProxySecrets:   cfg.ProxySecrets,
		AppOrigin:      cfg.AppOrigin,
	})

	logger.Info("server starting", slog.String("app_env", cfg.AppEnv), slog.String("port", cfg.Port))
	sc := echo.StartConfig{
		Address:         ":" + cfg.Port,
		HideBanner:      true,
		HidePort:        true,
		GracefulTimeout: 10 * time.Second,
	}
	err = sc.Start(ctx, e)
	// 裏で送っているメール（A-09）を送り終えてから止まる（長くても 15 秒）
	authSvc.Wait()
	if err != nil {
		logger.Error("server stopped with error", slog.String("error", err.Error()))
		return err
	}
	logger.Info("server stopped")
	return nil
}
