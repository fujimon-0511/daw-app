package config

import (
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fakeEnv(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

// テスト用の接続先（本物のパスワードではない）
const testDatabaseURL = "postgres://app:pass@localhost:5432/daw?sslmode=disable"

// DATABASE_URL のほかに何も入れないときは手元用の値になる
func TestLoad_Defaults(t *testing.T) {
	cfg, err := Load(fakeEnv(map[string]string{"DATABASE_URL": testDatabaseURL}))

	require.NoError(t, err)
	assert.Equal(t, EnvLocal, cfg.AppEnv)
	assert.Equal(t, "8080", cfg.Port)
	assert.Equal(t, slog.LevelInfo, cfg.LogLevel)
	assert.Equal(t, testDatabaseURL, cfg.DatabaseURL)
}

// DATABASE_URL が無いと起動できない（どの環境変数かがわかるエラー）
func TestLoad_MissingDatabaseURL(t *testing.T) {
	_, err := Load(fakeEnv(nil))

	require.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_URL")
}

func TestLoad_Values(t *testing.T) {
	cfg, err := Load(fakeEnv(map[string]string{
		"APP_ENV":      "production",
		"PORT":         "9000",
		"LOG_LEVEL":    "debug",
		"DATABASE_URL": testDatabaseURL,
	}))

	require.NoError(t, err)
	assert.Equal(t, EnvProduction, cfg.AppEnv)
	assert.Equal(t, "9000", cfg.Port)
	assert.Equal(t, slog.LevelDebug, cfg.LogLevel)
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
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// DATABASE_URL は正しい値を入れておき、調べたい値だけをおかしくする
			env := map[string]string{"DATABASE_URL": testDatabaseURL}
			for k, v := range tt.env {
				env[k] = v
			}
			_, err := Load(fakeEnv(env))

			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.want)
		})
	}
}
