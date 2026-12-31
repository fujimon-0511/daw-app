package persistence

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence/testdsn"
)

// 本物の PostgreSQL を使うテスト。TEST_DATABASE_URL が無いときは飛ばす（CI では postgres:18 を起動して入れる）。
// 手元で流すとき：docker compose up -d db のあと
//
//	TEST_DATABASE_URL='postgres://app:<パスワード>@localhost:5432/daw_test?sslmode=disable' go test ./internal/infrastructure/persistence/
//
// ※ テーブルを消して作り直すので、ふだん使う DB（daw）とは別の DB を指定する。
func testDatabaseURL(t *testing.T) string {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		// CI では飛ばさずに失敗させる（DB の用意が壊れても緑のまま通るのを防ぐ）
		if os.Getenv("CI") != "" {
			t.Fatal("CI なのに TEST_DATABASE_URL がありません（ci.yml の services・env を確認）")
		}
		t.Skip("TEST_DATABASE_URL が無いので、DB を使うテストは飛ばす")
	}
	if !testdsn.IsLocal(dsn) {
		t.Fatal(testdsn.NotLocalMessage)
	}
	return dsn
}

// S2 で作るテーブル（03 の 8章 000001_init）
var initTables = []string{"users", "songs", "song_versions", "refresh_tokens", "email_tokens", "rate_limits"}

func tableExists(t *testing.T, db *DB, name string) bool {
	t.Helper()
	var n int64
	err := db.Gorm().Raw(
		"SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ?", name,
	).Scan(&n).Error
	require.NoError(t, err)
	return n == 1
}

func openTestDB(t *testing.T, dsn string) *DB {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	db, err := Open(ctx, dsn)
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

// マイグレーションで表ができ、全部戻すと消え、もう一度流すと作り直せる
func TestMigrate_UpDownUp(t *testing.T) {
	dsn := testDatabaseURL(t)
	require.NoError(t, MigrateDown(dsn))

	require.NoError(t, MigrateUp(dsn))
	// 2 回目は何も変わらず、エラーにもならない
	require.NoError(t, MigrateUp(dsn))

	db := openTestDB(t, dsn)
	for _, name := range initTables {
		assert.True(t, tableExists(t, db, name), "表 %s ができている", name)
	}

	require.NoError(t, MigrateDown(dsn))
	for _, name := range initTables {
		assert.False(t, tableExists(t, db, name), "表 %s が消えている", name)
	}

	require.NoError(t, MigrateUp(dsn))
	for _, name := range initTables {
		assert.True(t, tableExists(t, db, name), "表 %s を作り直せる", name)
	}
}

// 03 の決まり（チェック制約・updated_at の自動更新・退会で曲も消える）が DB で効いている
func TestMigrate_Constraints(t *testing.T) {
	dsn := testDatabaseURL(t)
	require.NoError(t, MigrateDown(dsn))
	require.NoError(t, MigrateUp(dsn))
	db := openTestDB(t, dsn).Gorm()

	userID := "0193f6a2-0000-7000-8000-000000000001"
	songID := "0193f6a2-0000-7000-8000-000000000002"

	// 大文字を含むメールアドレスは入らない
	err := db.Exec(`INSERT INTO users (id, email, password_hash, display_name)
		VALUES ('0193f6a2-0000-7000-8000-0000000000ff', 'User@example.com', 'x', 'テスト')`).Error
	assert.Error(t, err)

	// ログイン方法（パスワードも Google も）が無いユーザーは入らない
	err = db.Exec(`INSERT INTO users (id, email, display_name)
		VALUES ('0193f6a2-0000-7000-8000-0000000000fe', 'none@example.com', 'テスト')`).Error
	assert.Error(t, err)

	// 規約の版と日時は、両方あるか両方無いか（片方だけは入らない）
	err = db.Exec(`INSERT INTO users (id, email, google_sub, display_name, terms_version)
		VALUES ('0193f6a2-0000-7000-8000-0000000000fd', 'terms@example.com', 'sub-terms', 'テスト', '1')`).Error
	assert.Error(t, err)

	// 正しいユーザーと曲は入る
	require.NoError(t, db.Exec(`INSERT INTO users (id, email, password_hash, display_name)
		VALUES (?, 'user@example.com', 'x', 'テスト')`, userID).Error)
	require.NoError(t, db.Exec(`INSERT INTO songs (id, user_id, title, data)
		VALUES (?, ?, '曲', '{}')`, songID, userID).Error)

	// 更新すると updated_at が新しくなる（トリガー）
	require.NoError(t, db.Exec(`UPDATE songs SET created_at = now() - interval '1 day',
		updated_at = now() - interval '1 day' WHERE id = ?`, songID).Error)
	require.NoError(t, db.Exec(`UPDATE songs SET title = '曲2', revision = revision + 1 WHERE id = ?`, songID).Error)
	var fresh bool
	require.NoError(t, db.Raw(`SELECT updated_at > now() - interval '1 minute' FROM songs WHERE id = ?`, songID).Scan(&fresh).Error)
	assert.True(t, fresh, "updated_at が自動で新しくなる")

	// 決められていない種類のバージョンは入らない
	err = db.Exec(`INSERT INTO song_versions (id, song_id, kind, label, data)
		VALUES ('0193f6a2-0000-7000-8000-000000000003', ?, 'unknown', 'ラベル', '{}')`, songID).Error
	assert.Error(t, err)

	// メールのトークンの種類は決まったものだけ
	err = db.Exec(`INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at)
		VALUES ('0193f6a2-0000-7000-8000-000000000004', ?, 'unknown', repeat('a', 64), now())`, userID).Error
	assert.Error(t, err)

	// 更新用トークンのハッシュは重ならない（同じものは 2 回入らない）
	require.NoError(t, db.Exec(`INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at)
		VALUES ('0193f6a2-0000-7000-8000-000000000005', ?, repeat('b', 64), '0193f6a2-0000-7000-8000-000000000006', now())`, userID).Error)
	err = db.Exec(`INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at)
		VALUES ('0193f6a2-0000-7000-8000-000000000007', ?, repeat('b', 64), '0193f6a2-0000-7000-8000-000000000006', now())`, userID).Error
	assert.Error(t, err)

	// レート制限の回数は 1 以上
	err = db.Exec(`INSERT INTO rate_limits (key, window_start, count) VALUES ('login:ip:test', now(), 0)`).Error
	assert.Error(t, err)

	// ユーザーを消すと（退会）、その人の曲も消える
	require.NoError(t, db.Exec(`DELETE FROM users WHERE id = ?`, userID).Error)
	var songs int64
	require.NoError(t, db.Raw(`SELECT count(*) FROM songs WHERE id = ?`, songID).Scan(&songs).Error)
	assert.Zero(t, songs)
}

// つながる DB には Ping が通る
func TestDB_Ping(t *testing.T) {
	dsn := testDatabaseURL(t)
	db := openTestDB(t, dsn)

	assert.NoError(t, db.Ping(context.Background()))
}

// つながらない接続先では Ping がエラーを返す（health/db が 503 を返すため）
func TestDB_Ping_Unreachable(t *testing.T) {
	// 127.0.0.1 の 1 番ポートは誰も待ち受けていない。Open は接続を作らないので成功する
	db, err := Open(context.Background(), "postgres://app:pass@127.0.0.1:1/daw?sslmode=disable&connect_timeout=1")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	assert.Error(t, db.Ping(ctx))
}
