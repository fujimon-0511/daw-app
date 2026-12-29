// Package config は環境変数を読み込む（16 の 4.1）。
// 使う Issue ごとに足していく（今は起動・DB・合言葉・画面の URL）。
package config

import (
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
)

// 環境の名前（APP_ENV）
const (
	EnvLocal      = "local"
	EnvProduction = "production"
)

// 本番の合言葉の長さの下限（16 の 4.2：32 バイト以上のランダムな値）
const minSecretBytes = 32

// 手元の Next.js の開発サーバーの URL（docker compose と同じ）
const localAppOrigin = "http://localhost:3000"

// Config はアプリの設定。
type Config struct {
	AppEnv   string     // APP_ENV：local / production
	Port     string     // PORT：待ち受けるポート（Cloud Run が自動で入れる。手元は 8080）
	LogLevel slog.Level // LOG_LEVEL：debug / info / warn / error（本番は info）
	// DATABASE_URL：DB の接続先（秘密。パスワードが入るので、ログやエラーに出さない）
	DatabaseURL string
	// PROXY_SHARED_SECRET（と取り替え中だけ PROXY_SHARED_SECRET_PREVIOUS）：Next.js との合言葉（秘密。13 の 4.1、16 の 4.2）。
	// 受け付ける合言葉の一覧で、空の値は入れない
	ProxySecrets []string
	// APP_ORIGIN：画面の URL（例：https://xxx.vercel.app）。Origin の確認やメールのリンクに使う
	AppOrigin string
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
	isProduction := cfg.AppEnv == EnvProduction

	if port, err := strconv.Atoi(cfg.Port); err != nil || port < 1 || port > 65535 {
		return nil, fmt.Errorf("PORT は 1〜65535 の数にしてください")
	}

	if err := cfg.LogLevel.UnmarshalText([]byte(valueOr(getenv("LOG_LEVEL"), "info"))); err != nil {
		return nil, fmt.Errorf("LOG_LEVEL は debug・info・warn・error のどれかにしてください")
	}

	secrets, err := loadProxySecrets(getenv, isProduction)
	if err != nil {
		return nil, err
	}
	cfg.ProxySecrets = secrets

	origin := getenv("APP_ORIGIN")
	if origin == "" && !isProduction {
		origin = localAppOrigin
	}
	if err := validateOrigin(origin, isProduction); err != nil {
		return nil, err
	}
	cfg.AppOrigin = origin

	return cfg, nil
}

// loadProxySecrets は合言葉を読む。今の合言葉は必須、古い合言葉は取り替えの間だけ（ふだんは空）。
func loadProxySecrets(getenv func(string) string, isProduction bool) ([]string, error) {
	current := getenv("PROXY_SHARED_SECRET")
	if current == "" {
		return nil, fmt.Errorf("PROXY_SHARED_SECRET を入れてください（Next.js と同じ値。作り方は 16 の 4.2）")
	}
	if isProduction && len(current) < minSecretBytes {
		return nil, fmt.Errorf("PROXY_SHARED_SECRET は %d バイト以上にしてください（16 の 4.2）", minSecretBytes)
	}
	secrets := []string{current}

	if previous := getenv("PROXY_SHARED_SECRET_PREVIOUS"); previous != "" {
		if isProduction && len(previous) < minSecretBytes {
			return nil, fmt.Errorf("PROXY_SHARED_SECRET_PREVIOUS は %d バイト以上にしてください（16 の 4.2）", minSecretBytes)
		}
		secrets = append(secrets, previous)
	}
	return secrets, nil
}

// validateOrigin は APP_ORIGIN が「scheme://host[:port]」だけの形かを確かめる。
// ブラウザが送る Origin ヘッダーと文字どおりに比べるので、パスや最後の / は付けない。
func validateOrigin(origin string, isProduction bool) error {
	const hint = "APP_ORIGIN は https://xxx.vercel.app のような画面の URL にしてください（パスと最後の / は付けない）"
	if origin == "" {
		return fmt.Errorf("APP_ORIGIN を入れてください（%s）", hint)
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return fmt.Errorf("%s", hint)
	}
	if isProduction && u.Scheme != "https" {
		return fmt.Errorf("本番の APP_ORIGIN は https にしてください")
	}
	return nil
}

func valueOr(v, fallback string) string {
	if v == "" {
		return fallback
	}
	return v
}
