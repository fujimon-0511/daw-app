// Package config は環境変数を読み込む（16 の 4.1）。
// 使う Issue ごとに足していく（今は起動・DB・合言葉・画面の URL・メール送信など）。
package config

import (
	"fmt"
	"log/slog"
	"net/mail"
	"net/url"
	"slices"
	"strconv"
	"strings"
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

// 手元の規約の版の初期値。画面の frontend/src/features/legal/terms.ts の version と同じにする
const localTermsVersion = "1.0"

// 手元のメールの送り先（docker compose の Mailpit。16 の 10章）と送り主
const (
	localSMTPHost      = "localhost"
	localSMTPPort      = 1025
	localMailFrom      = "作曲支援アプリ <noreply@localhost.example>"
	productionSMTPPort = 587 // 本番（Gmail の SMTP、STARTTLS。14 の 9.1）
)

// 規約の版の長さの上限（03 の 4.1 の terms_version は varchar(20)）
const maxTermsVersionLength = 20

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
	// RL_*：レート制限の上限（13 の 7.1・7.2）
	RateLimits RateLimits
	// JWT_SIGNING_KEY：アクセストークンの署名の鍵（秘密。32 バイト以上。14 の 3.1）
	JWTSigningKey []byte
	// TERMS_VERSION：今の利用規約の版（03 の 4.1）。手元の初期値は 1.0
	TermsVersion string
	// ADMIN_EMAILS：管理者のメールアドレス（カンマ区切り。小文字にそろえて持つ。14 の 8.3）
	AdminEmails []string
	// MAX_SONGS_PER_USER：1 人の曲数の上限（初期値 50。03 の 7章）
	MaxSongsPerUser int
	// SMTP_*・MAIL_FROM：メール送信（14 の 9.1）
	SMTP SMTP
	// GOOGLE_*：Google ログイン（14 の 5章）。手元では入れなくてもよい（Google ログインが使えないだけ）
	Google Google
	// COOKIE_SIGNING_SECRET：Google ログインの途中の Cookie の署名の鍵（秘密。32 バイト以上。14 の 3.2）
	CookieSigningSecret []byte
}

// Google は Google ログインの設定。
type Google struct {
	ClientID     string // GOOGLE_CLIENT_ID
	ClientSecret string // GOOGLE_CLIENT_SECRET（秘密。ログやエラーに出さない）
	// GOOGLE_ISSUER：偽の Google でテストするときだけ入れる（手元・CI だけ。空なら本物の Google）
	Issuer string
}

// Enabled は、Google ログインを使えるか。
func (g Google) Enabled() bool { return g.ClientID != "" }

// SMTP はメール送信の設定（14 の 9.1・11章、16 の 4.1）。
type SMTP struct {
	Host     string // SMTP_HOST：本番は smtp.gmail.com、手元は Mailpit
	Port     int    // SMTP_PORT：本番は 587、手元は 1025
	Username string // SMTP_USERNAME：アプリ専用 Gmail のアドレス（手元は空）
	Password string // SMTP_PASSWORD：Gmail のアプリパスワード（秘密。ログやエラーに出さない）
	From     string // MAIL_FROM：送り主（例：作曲支援アプリ <app@example.com>）
	// RequireTLS：本番は true（暗号化できないサーバーへは送らない）
	RequireTLS bool
}

// RateLimits はレート制限の上限の回数。枠の長さは名前のとおりで、変えられない（13 の 7.1・7.2）。
type RateLimits struct {
	LoginIPPerMin      int // RL_LOGIN_IP_PER_MIN：ログイン・同じ IP から（1 分）
	LoginEmailPer15Min int // RL_LOGIN_EMAIL_PER_15MIN：ログイン・同じメールアドレスへ（15 分）
	RegisterIPPerHour  int // RL_REGISTER_IP_PER_HOUR：新規登録・同じ IP から（1 時間）
	MailPerHour        int // RL_MAIL_PER_HOUR：メール送信・同じメールアドレスへ（1 時間）
	MailIPPerHour      int // RL_MAIL_IP_PER_HOUR：再設定メールの申込み・同じ IP から（1 時間）
	ReauthPer15Min     int // RL_REAUTH_PER_15MIN：本人確認のやり直し・同じユーザー（15 分）
	GeneralPerMin      int // RL_GENERAL_PER_MIN：すべての API（1 分。メモリで数える）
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

	if err := loadRateLimits(getenv, &cfg.RateLimits); err != nil {
		return nil, err
	}

	jwtKey := getenv("JWT_SIGNING_KEY")
	if len(jwtKey) < minSecretBytes {
		return nil, fmt.Errorf("JWT_SIGNING_KEY に %d バイト以上のランダムな値を入れてください（openssl rand -base64 32 など）", minSecretBytes)
	}
	for _, s := range cfg.ProxySecrets {
		if s == jwtKey {
			return nil, fmt.Errorf("JWT_SIGNING_KEY は PROXY_SHARED_SECRET と別の値にしてください")
		}
	}
	cfg.JWTSigningKey = []byte(jwtKey)

	cfg.TermsVersion = getenv("TERMS_VERSION")
	if cfg.TermsVersion == "" && !isProduction {
		cfg.TermsVersion = localTermsVersion
	}
	if cfg.TermsVersion == "" || len(cfg.TermsVersion) > maxTermsVersionLength {
		return nil, fmt.Errorf("TERMS_VERSION に今の利用規約の版（%d 文字まで。画面の terms.ts と同じ値）を入れてください", maxTermsVersionLength)
	}

	maxSongs, err := loadMaxSongs(getenv)
	if err != nil {
		return nil, err
	}
	cfg.MaxSongsPerUser = maxSongs

	smtpCfg, err := loadSMTP(getenv, isProduction)
	if err != nil {
		return nil, err
	}
	cfg.SMTP = smtpCfg

	if err := loadGoogle(getenv, isProduction, cfg); err != nil {
		return nil, err
	}

	for _, e := range strings.Split(getenv("ADMIN_EMAILS"), ",") {
		if e = strings.ToLower(strings.TrimSpace(e)); e != "" {
			cfg.AdminEmails = append(cfg.AdminEmails, e)
		}
	}

	return cfg, nil
}

// maxRateLimit は RL_* の上限（大きすぎる値で、数え方の計算がおかしくならないように）。
const maxRateLimit = 100_000

// loadRateLimits はレート制限の上限を読む。入れなければ 13 の 7.1・7.2 の初期値。
func loadRateLimits(getenv func(string) string, rl *RateLimits) error {
	items := []struct {
		name     string
		dst      *int
		fallback int
	}{
		{"RL_LOGIN_IP_PER_MIN", &rl.LoginIPPerMin, 10},
		{"RL_LOGIN_EMAIL_PER_15MIN", &rl.LoginEmailPer15Min, 5},
		{"RL_REGISTER_IP_PER_HOUR", &rl.RegisterIPPerHour, 5},
		{"RL_MAIL_PER_HOUR", &rl.MailPerHour, 3},
		{"RL_MAIL_IP_PER_HOUR", &rl.MailIPPerHour, 10},
		{"RL_REAUTH_PER_15MIN", &rl.ReauthPer15Min, 5},
		{"RL_GENERAL_PER_MIN", &rl.GeneralPerMin, 120},
	}
	for _, it := range items {
		v := getenv(it.name)
		if v == "" {
			*it.dst = it.fallback
			continue
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxRateLimit {
			return fmt.Errorf("%s は 1〜%d の数にしてください", it.name, maxRateLimit)
		}
		*it.dst = n
	}
	return nil
}

// maxSongsLimit は MAX_SONGS_PER_USER の最大（DB の容量を超える設定にしないため）。
const (
	defaultMaxSongs = 50
	maxSongsLimit   = 10_000
)

func loadMaxSongs(getenv func(string) string) (int, error) {
	v := getenv("MAX_SONGS_PER_USER")
	if v == "" {
		return defaultMaxSongs, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 1 || n > maxSongsLimit {
		return 0, fmt.Errorf("MAX_SONGS_PER_USER は 1〜%d の数にしてください", maxSongsLimit)
	}
	return n, nil
}

// loadGoogle は Google ログインの設定を読む。本番は必須。手元は ID と秘密の値の両方が空なら使わない。
func loadGoogle(getenv func(string) string, isProduction bool, cfg *Config) error {
	g := Google{ClientID: getenv("GOOGLE_CLIENT_ID"), ClientSecret: getenv("GOOGLE_CLIENT_SECRET"), Issuer: getenv("GOOGLE_ISSUER")}
	secret := getenv("COOKIE_SIGNING_SECRET")
	if isProduction && g.Issuer != "" {
		return fmt.Errorf("本番では GOOGLE_ISSUER を入れないでください（テスト用）")
	}
	if !isProduction && g.ClientID == "" && g.ClientSecret == "" {
		return nil
	}
	if g.ClientID == "" {
		return fmt.Errorf("GOOGLE_CLIENT_ID を入れてください（Google ログイン。14 の 5.5）")
	}
	if g.ClientSecret == "" {
		return fmt.Errorf("GOOGLE_CLIENT_SECRET を入れてください（Google ログイン。14 の 5.5）")
	}
	if len(secret) < minSecretBytes {
		return fmt.Errorf("COOKIE_SIGNING_SECRET に %d バイト以上のランダムな値を入れてください（openssl rand -base64 32 など）", minSecretBytes)
	}
	if secret == string(cfg.JWTSigningKey) || slices.Contains(cfg.ProxySecrets, secret) {
		return fmt.Errorf("COOKIE_SIGNING_SECRET は JWT_SIGNING_KEY・PROXY_SHARED_SECRET と別の値にしてください")
	}
	cfg.Google = g
	cfg.CookieSigningSecret = []byte(secret)
	return nil
}

// loadSMTP はメール送信の設定を読む。本番は SMTP_HOST・SMTP_USERNAME・SMTP_PASSWORD・MAIL_FROM が必須。
// 手元は何も入れなければ Mailpit（localhost:1025）へ、ログインも暗号化もなしで送る。
func loadSMTP(getenv func(string) string, isProduction bool) (SMTP, error) {
	c := SMTP{
		Host:       getenv("SMTP_HOST"),
		Username:   getenv("SMTP_USERNAME"),
		Password:   getenv("SMTP_PASSWORD"),
		From:       getenv("MAIL_FROM"),
		RequireTLS: isProduction,
	}
	if isProduction {
		for _, it := range []struct{ name, value string }{
			{"SMTP_HOST", c.Host}, {"SMTP_USERNAME", c.Username}, {"SMTP_PASSWORD", c.Password}, {"MAIL_FROM", c.From},
		} {
			if it.value == "" {
				return SMTP{}, fmt.Errorf("本番では %s を入れてください（メール送信。14 の 9.1）", it.name)
			}
		}
	}
	c.Host = valueOr(c.Host, localSMTPHost)
	c.From = valueOr(c.From, localMailFrom)

	c.Port = localSMTPPort
	if isProduction {
		c.Port = productionSMTPPort
	}
	if v := getenv("SMTP_PORT"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 65535 {
			return SMTP{}, fmt.Errorf("SMTP_PORT は 1〜65535 の数にしてください")
		}
		c.Port = n
	}
	if _, err := mail.ParseAddress(c.From); err != nil {
		return SMTP{}, fmt.Errorf("MAIL_FROM は「名前 <アドレス>」かアドレスだけの形にしてください")
	}
	return c, nil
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
