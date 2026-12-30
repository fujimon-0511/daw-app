package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence/testdb"
)

const userID = "0193f6a2-0000-7000-8000-00000000000a"

func openDB(t *testing.T) *persistence.DB {
	t.Helper()
	db := testdb.Open(t, "maintenance")
	testdb.Truncate(t, db, "users", "rate_limits")
	exec(t, db, `INSERT INTO users (id, email, password_hash, display_name) VALUES (?, 'a@example.com', 'x', 'テスト')`, userID)
	return db
}

func exec(t *testing.T, db *persistence.DB, sql string, args ...any) {
	t.Helper()
	require.NoError(t, db.Gorm().Exec(sql, args...).Error)
}

func ids(t *testing.T, db *persistence.DB, sql string) []string {
	t.Helper()
	var got []string
	require.NoError(t, db.Gorm().Raw(sql).Scan(&got).Error)
	return got
}

// 期限の過ぎた行だけが消える（13 の 10章）。期限内なら、使用済みのトークンも残す（14 の 3.3）
func TestCleanup_DeletesOnlyExpired(t *testing.T) {
	db := openDB(t)
	id := func(n string) string { return "0193f6a2-0000-7000-8000-00000000010" + n }
	for _, r := range []struct{ n, expires, used string }{
		{"1", "1 minute", "NULL"}, {"2", "1 minute", "now()"}, {"3", "-1 minute", "NULL"}, {"4", "-1 minute", "now()"},
	} {
		exec(t, db, `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, used_at)
			VALUES (?, ?, repeat(?, 64), ?, now() + ?::interval, `+r.used+`)`, id(r.n), userID, r.n, id(r.n), r.expires)
		exec(t, db, `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, used_at)
			VALUES (?, ?, 'verify_email', repeat(?, 64), now() + ?::interval, `+r.used+`)`, id(r.n), userID, r.n, r.expires)
	}
	exec(t, db, `INSERT INTO rate_limits (key, window_start) VALUES
		('new', now() - interval '23 hours'), ('old', now() - interval '25 hours')`)
	exec(t, db, `INSERT INTO songs (id, user_id, title, data) VALUES (?, ?, '曲', '{}')`, id("5"), userID)

	got, err := cleanup(context.Background(), db)

	require.NoError(t, err)
	assert.Equal(t, cleaned{RefreshTokens: 2, EmailTokens: 2, RateLimits: 1}, got)
	alive := []string{id("1"), id("2")}
	assert.Equal(t, alive, ids(t, db, `SELECT id FROM refresh_tokens ORDER BY id`))
	assert.Equal(t, alive, ids(t, db, `SELECT id FROM email_tokens ORDER BY id`))
	assert.Equal(t, []string{"new"}, ids(t, db, `SELECT key FROM rate_limits`))
	// 人と曲には触らない（確認されていない人も消さない。14 の 4.5）
	assert.Len(t, ids(t, db, `SELECT id FROM users`), 1)
	assert.Len(t, ids(t, db, `SELECT id FROM songs`), 1)
}

// 全体を動かす：大きさをログに出し、境目を超えたかを Actions に渡す
func TestRun_ReportsSize(t *testing.T) {
	openDB(t)
	base := os.Getenv("TEST_DATABASE_URL")
	for limit, over := range map[string]string{"1": "true", "": "false", "100000": "false"} {
		output := filepath.Join(t.TempDir(), "output")
		var log bytes.Buffer

		err := run(context.Background(), env(map[string]string{
			"DATABASE_URL": withDB(t, base, "daw_test_maintenance"), "DB_SIZE_ALERT_MB": limit, "GITHUB_OUTPUT": output,
		}), &log)

		require.NoError(t, err)
		assert.Contains(t, log.String(), "DB の大きさ")
		assert.Contains(t, log.String(), "songs")
		out, err := os.ReadFile(output) //nolint:gosec // テストの中で作った一時ファイル
		require.NoError(t, err)
		assert.Contains(t, string(out), "over="+over+"\n")
		assert.Regexp(t, `size_mb=\d+\n`, string(out))
	}
}

func TestRun_Rejects(t *testing.T) {
	const dsn = "postgres://someone:himitsu@db.example.invalid:1/daw"
	for name, tt := range map[string]struct {
		env  map[string]string
		want string
	}{
		"DATABASE_URL が無い": {nil, "DATABASE_URL"},
		"境目が数字でない":         {map[string]string{"DATABASE_URL": dsn, "DB_SIZE_ALERT_MB": "800MB"}, "DB_SIZE_ALERT_MB"},
		"境目が 0":            {map[string]string{"DATABASE_URL": dsn, "DB_SIZE_ALERT_MB": "0"}, "DB_SIZE_ALERT_MB"},
	} {
		t.Run(name, func(t *testing.T) {
			assert.ErrorContains(t, run(context.Background(), env(tt.env), &bytes.Buffer{}), tt.want)
		})
	}
}

// つながらないときはやり直し、それでもだめなら失敗にする。
// Actions のログは誰でも見られるので、接続先（ホスト・利用者の名前・パスワード）を出さない
func TestRun_HidesConnectionInfo(t *testing.T) {
	old := retryWait
	retryWait = 0
	t.Cleanup(func() { retryWait = old })
	var log bytes.Buffer

	err := run(context.Background(), env(map[string]string{"DATABASE_URL": "postgres://someone:himitsu@127.0.0.1:1/dawname?sslmode=disable"}), &log)

	require.ErrorContains(t, err, "つながりません")
	assert.Contains(t, log.String(), "やり直します")
	for _, secret := range []string{"someone", "himitsu", "127.0.0.1", "dawname"} {
		assert.NotContains(t, err.Error()+log.String(), secret)
	}
}
