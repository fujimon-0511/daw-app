// Package config は環境変数を読み込む（16 の 4.1）。
// 今は起動に要るものと DB だけ。合言葉・JWT などは、それを使う Issue で足す。
package config

import (
	"fmt"
	"log/slog"
	"strconv"
)

// 環境の名前（APP_ENV）
const (
	EnvLocal      = "local"
	EnvProduction = "production"
)

// Config はアプリの設定。
type Config struct {
	AppEnv   string     // APP_ENV：local / production
	Port     string     // PORT：待ち受けるポート（Cloud Run が自動で入れる。手元は 8080）
	LogLevel slog.Level // LOG_LEVEL：debug / info / warn / error（本番は info）
	// DATABASE_URL：DB の接続先（秘密。パスワードが入るので、ログやエラーに出さない）
	DatabaseURL string
}

// Load は環境変数から設定を読む。getenv には os.Getenv を渡す（テストでは偽物を渡す）。
// 値がおかしいときは、どの環境変数かがわかるエラーを返す（値そのものはエラーに入れない）。
func Load(getenv func(string) string) (*Config, error) {
	cfg := &Config{
		AppEnv:      valueOr(getenv("APP_ENV"), EnvLocal),
		Port:        valueOr(getenv("PORT"), "8080"),
		DatabaseURL: getenv("DATABASE_URL"),
	}

	if cfg.DatabaseURL == "" {
		return nil, fmt.Errorf("DATABASE_URL を入れてください（手元は docker compose が入れる）")
	}

	if cfg.AppEnv != EnvLocal && cfg.AppEnv != EnvProduction {
		return nil, fmt.Errorf("APP_ENV は %q か %q にしてください", EnvLocal, EnvProduction)
	}

	if port, err := strconv.Atoi(cfg.Port); err != nil || port < 1 || port > 65535 {
		return nil, fmt.Errorf("PORT は 1〜65535 の数にしてください")
	}

	if err := cfg.LogLevel.UnmarshalText([]byte(valueOr(getenv("LOG_LEVEL"), "info"))); err != nil {
		return nil, fmt.Errorf("LOG_LEVEL は debug・info・warn・error のどれかにしてください")
	}

	return cfg, nil
}

func valueOr(v, fallback string) string {
	if v == "" {
		return fallback
	}
	return v
}
