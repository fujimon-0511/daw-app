package config

import (
	"log/slog"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fakeEnv(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

// テスト用の値（本物のパスワード・合言葉ではない）
const (
	testDatabaseURL = "postgres://app:pass@localhost:5432/daw?sslmode=disable"
	testProxySecret = "test-proxy-secret-0123456789abcdef" // 32 バイト以上
	testJWTKey      = "test-jwt-signing-key-0123456789abcd"
)

// requiredEnv は、起動に必ず要る環境変数だけを入れたもの。
func requiredEnv() map[string]string {
	return map[string]string{
		"DATABASE_URL":        testDatabaseURL,
		"PROXY_SHARED_SECRET": testProxySecret,
		"JWT_SIGNING_KEY":     testJWTKey,
	}
}

// 必須のもののほかに何も入れないときは手元用の値になる
func TestLoad_Defaults(t *testing.T) {
	cfg, err := Load(fakeEnv(requiredEnv()))

	require.NoError(t, err)
	assert.Equal(t, EnvLocal, cfg.AppEnv)
	assert.Equal(t, "8080", cfg.Port)
	assert.Equal(t, slog.LevelInfo, cfg.LogLevel)
	assert.Equal(t, testDatabaseURL, cfg.DatabaseURL)
	assert.Equal(t, []string{testProxySecret}, cfg.ProxySecrets)
	// 手元では Next.js の開発サーバーの URL
	assert.Equal(t, "http://localhost:3000", cfg.AppOrigin)
	assert.Equal(t, []byte(testJWTKey), cfg.JWTSigningKey)
	// 手元の規約の版は、画面（frontend/src/features/legal/terms.ts）の今の版
	assert.Equal(t, "1.0", cfg.TermsVersion)
}

// DATABASE_URL が無いと起動できない（どの環境変数かがわかるエラー）
func TestLoad_MissingDatabaseURL(t *testing.T) {
	env := requiredEnv()
	delete(env, "DATABASE_URL")
	_, err := Load(fakeEnv(env))

	require.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_URL")
}

func TestLoad_Values(t *testing.T) {
	env := requiredEnv()
	env["APP_ENV"] = "production"
	env["PORT"] = "9000"
	env["LOG_LEVEL"] = "debug"
	env["APP_ORIGIN"] = "https://example.vercel.app"
	env["PROXY_SHARED_SECRET_PREVIOUS"] = "old-proxy-secret-0123456789abcdef"
	env["TERMS_VERSION"] = "2.0"
	env["ADMIN_EMAILS"] = " Admin@Example.com , ,second@example.com"
	// 本番はメール送信の設定も要る（#61）
	env["SMTP_HOST"] = "smtp.example.com"
	env["SMTP_USERNAME"] = "app@example.com"
	env["SMTP_PASSWORD"] = "test-app-password"
	env["MAIL_FROM"] = "app@example.com"
	// 本番は Google ログインの設定も要る（#60）
	env["COOKIE_SIGNING_SECRET"] = testCookieSecret
	env["GOOGLE_CLIENT_ID"] = "test-client"
	env["GOOGLE_CLIENT_SECRET"] = "test-client-secret"
	cfg, err := Load(fakeEnv(env))

	require.NoError(t, err)
	assert.Equal(t, EnvProduction, cfg.AppEnv)
	assert.Equal(t, "9000", cfg.Port)
	assert.Equal(t, slog.LevelDebug, cfg.LogLevel)
	assert.Equal(t, "https://example.vercel.app", cfg.AppOrigin)
	// 取り替えの間は、新しい合言葉と古い合言葉の両方を受け付ける（16 の 4.2）
	assert.Equal(t, []string{testProxySecret, "old-proxy-secret-0123456789abcdef"}, cfg.ProxySecrets)
	assert.Equal(t, "2.0", cfg.TermsVersion)
	assert.Equal(t, []string{"admin@example.com", "second@example.com"}, cfg.AdminEmails)
}

func TestLoad_Invalid(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want string
	}{
		{"APP_ENV が決まった値でない", map[string]string{"APP_ENV": "staging"}, "APP_ENV"},
		{"PORT が数でない", map[string]string{"PORT": "abc"}, "PORT"},
		{"PORT が大きすぎる", map[string]string{"PORT": "70000"}, "PORT"},
		{"LOG_LEVEL が決まった値でない", map[string]string{"LOG_LEVEL": "verbose"}, "LOG_LEVEL"},
		{"合言葉が無い", map[string]string{"PROXY_SHARED_SECRET": ""}, "PROXY_SHARED_SECRET"},
		{"本番で合言葉が短すぎる", map[string]string{
			"APP_ENV": "production", "APP_ORIGIN": "https://example.vercel.app", "PROXY_SHARED_SECRET": "short",
		}, "PROXY_SHARED_SECRET"},
		{"本番で古い合言葉が短すぎる", map[string]string{
			"APP_ENV": "production", "APP_ORIGIN": "https://example.vercel.app", "PROXY_SHARED_SECRET_PREVIOUS": "short",
		}, "PROXY_SHARED_SECRET_PREVIOUS"},
		{"本番で APP_ORIGIN が無い", map[string]string{"APP_ENV": "production"}, "APP_ORIGIN"},
		{"本番で APP_ORIGIN が https でない", map[string]string{
			"APP_ENV": "production", "APP_ORIGIN": "http://example.vercel.app",
		}, "APP_ORIGIN"},
		{"APP_ORIGIN にパスが付いている", map[string]string{"APP_ORIGIN": "http://localhost:3000/app"}, "APP_ORIGIN"},
		{"APP_ORIGIN の最後に / が付いている", map[string]string{"APP_ORIGIN": "http://localhost:3000/"}, "APP_ORIGIN"},
		{"JWT の鍵が無い", map[string]string{"JWT_SIGNING_KEY": ""}, "JWT_SIGNING_KEY"},
		{"JWT の鍵が短い", map[string]string{"JWT_SIGNING_KEY": "short"}, "JWT_SIGNING_KEY"},
		{"JWT の鍵が合言葉と同じ", map[string]string{"JWT_SIGNING_KEY": testProxySecret}, "JWT_SIGNING_KEY"},
		{"本番で規約の版が無い", map[string]string{
			"APP_ENV": "production", "APP_ORIGIN": "https://example.vercel.app",
		}, "TERMS_VERSION"},
		{"規約の版が長すぎる", map[string]string{"TERMS_VERSION": "123456789012345678901"}, "TERMS_VERSION"},
		{"APP_ORIGIN が URL でない", map[string]string{"APP_ORIGIN": "localhost"}, "APP_ORIGIN"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// 必須の値は正しい値を入れておき、調べたい値だけをおかしくする
			env := requiredEnv()
			for k, v := range tt.env {
				env[k] = v
			}
			_, err := Load(fakeEnv(env))

			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.want)
		})
	}
}

// レート制限の上限は、何も入れなければ 13 の 7.1・7.2 の初期値。入れればその値
func TestLoad_RateLimits(t *testing.T) {
	cfg, err := Load(fakeEnv(requiredEnv()))
	require.NoError(t, err)
	assert.Equal(t, RateLimits{
		LoginIPPerMin:      10,
		LoginEmailPer15Min: 5,
		RegisterIPPerHour:  5,
		MailPerHour:        3,
		MailIPPerHour:      10,
		ReauthPer15Min:     5,
		GeneralPerMin:      120,
	}, cfg.RateLimits)

	env := requiredEnv()
	env["RL_LOGIN_IP_PER_MIN"] = "20"
	env["RL_GENERAL_PER_MIN"] = "300"
	cfg, err = Load(fakeEnv(env))
	require.NoError(t, err)
	assert.Equal(t, 20, cfg.RateLimits.LoginIPPerMin)
	assert.Equal(t, 300, cfg.RateLimits.GeneralPerMin)

	for _, bad := range []string{"0", "-1", "abc", "100001"} {
		env := requiredEnv()
		env["RL_MAIL_PER_HOUR"] = bad
		_, err := Load(fakeEnv(env))
		require.Error(t, err, bad)
		assert.Contains(t, err.Error(), "RL_MAIL_PER_HOUR")
	}
}

// エラーの文に合言葉の値そのものを入れない（ログに出るため。13 の 8.1）
func TestLoad_ErrorDoesNotContainSecret(t *testing.T) {
	env := requiredEnv()
	env["APP_ENV"] = "production"
	env["APP_ORIGIN"] = "https://example.vercel.app"
	env["PROXY_SHARED_SECRET"] = "short-secret-value"
	_, err := Load(fakeEnv(env))

	require.Error(t, err)
	assert.False(t, strings.Contains(err.Error(), "short-secret-value"))
}

// 曲数の上限は、入れなければ 50（03 の 7章）。入れればその値
func TestLoad_MaxSongsPerUser(t *testing.T) {
	cfg, err := Load(fakeEnv(requiredEnv()))
	require.NoError(t, err)
	assert.Equal(t, 50, cfg.MaxSongsPerUser)

	env := requiredEnv()
	env["MAX_SONGS_PER_USER"] = "10"
	cfg, err = Load(fakeEnv(env))
	require.NoError(t, err)
	assert.Equal(t, 10, cfg.MaxSongsPerUser)

	for _, bad := range []string{"0", "-1", "abc", "10001"} {
		env := requiredEnv()
		env["MAX_SONGS_PER_USER"] = bad
		_, err := Load(fakeEnv(env))
		require.Error(t, err, bad)
		assert.Contains(t, err.Error(), "MAX_SONGS_PER_USER")
	}
}
