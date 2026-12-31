package persistence

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 使い捨ての偽の値。エラーの文にどれも出てはいけない
var dummySecrets = []string{"dummyuser", "dummypass", "dummyhost", "dummydb", "127.0.0.1", "localhost", "192.0.2.1"}

func assertNoSecrets(t *testing.T, text string) {
	t.Helper()
	for _, s := range dummySecrets {
		assert.NotContains(t, text, s)
	}
}

// つながらないとき：Actions のログ（公開）に出るマイグレーションのエラーと、Cloud Run のログに出る Ping のエラーの
// どちらにも接続先を出さず、原因の種類は分かるようにする
func TestConnectError_HidesConnectionInfo(t *testing.T) {
	tests := map[string]struct{ dsn, want string }{
		"接続できない":           {"postgres://dummyuser:dummypass@127.0.0.1:1/dummydb?sslmode=disable", "断られた"},
		"名前が引けない":          {"postgres://dummyuser:dummypass@dummyhost.invalid/dummydb?sslmode=disable", "ホスト名"},
		"時間切れ":             {"postgres://dummyuser:dummypass@192.0.2.1/dummydb?sslmode=disable&connect_timeout=1", ""},
		"URL のポートが不正":      {"postgres://dummyuser:dummypass@dummyhost:port/dummydb", "DATABASE_URL の形"},
		"URL の % が不正":      {"postgres://dummyuser:dummypass%zz@dummyhost/dummydb", "DATABASE_URL の形"},
		"パスワードに / がある":     {"postgres://dummyuser:x/dummypass@dummyhost/dummydb", "DATABASE_URL の形"},
		"パスワードに空白がある":      {"postgres://dummyuser:x dummypass@dummyhost/dummydb", "DATABASE_URL の形"},
		"引用符が付いている":        {`"postgres://dummyuser:dummypass@dummyhost/dummydb"`, "DATABASE_URL の形"},
		"psql のコマンドごと貼った":  {"psql 'postgresql://dummyuser:dummypass@dummyhost/dummydb'", "DATABASE_URL の形"},
		"sslmode が不正":      {"postgres://dummyuser:dummypass@dummyhost/dummydb?sslmode=dummymode", "DATABASE_URL の形"},
		"キーと値の形で = の前後が不正": {"host=dummyhost password = 'dummypass user=dummyuser", "DATABASE_URL の形"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			err := MigrateUp(tt.dsn)
			require.Error(t, err)
			assertNoSecrets(t, err.Error())
			assert.Contains(t, err.Error(), tt.want)

			db, err := Open(context.Background(), tt.dsn)
			if err == nil {
				t.Cleanup(func() { _ = db.Close() })
				err = db.Ping(context.Background())
			}
			require.Error(t, err)
			assertNoSecrets(t, err.Error())
			assert.Contains(t, err.Error(), tt.want)
		})
	}
}

// 本物の PostgreSQL に断られたとき：番号（SQLSTATE）だけを出す
func TestConnectError_ServerRejects(t *testing.T) {
	base, err := url.Parse(testDatabaseURL(t))
	require.NoError(t, err)
	wrongUser, wrongDB, wrongTLS := *base, *base, *base
	wrongUser.User = url.UserPassword("dummyuser", "dummypass")
	wrongDB.Path = "/dummydb"
	wrongTLS.RawQuery = "sslmode=require"

	for name, tt := range map[string]struct {
		dsn  url.URL
		want string
	}{
		"認証に失敗":     {wrongUser, "28P01"},
		"DB が無い":    {wrongDB, "3D000"},
		"TLS が使えない": {wrongTLS, "TLS"},
	} {
		t.Run(name, func(t *testing.T) {
			for _, err := range []error{MigrateUp(tt.dsn.String()), openTestDB(t, tt.dsn.String()).Ping(context.Background())} {
				require.Error(t, err)
				assertNoSecrets(t, err.Error())
				assert.NotContains(t, err.Error(), base.Hostname())
				assert.Contains(t, err.Error(), tt.want)
			}
		})
	}
}

// SQL の途中で失敗したとき：番号と行だけを出す。やり直しを止める印（dirty）は残す（deploy.yml。#139）
func TestSafeReason_Migration(t *testing.T) {
	pgErr := &pgconn.PgError{Code: "42P07", Message: "dummyuser", Detail: "dummypass"}
	broken := database.Error{OrigErr: pgErr, Err: "dummydb", Line: 12}

	for _, err := range []error{broken, &broken} {
		assert.Equal(t, "PostgreSQL のエラー 42P07、SQL の 12 行目", SafeReason(err))
	}
	assert.Contains(t, SafeReason(migrate.ErrDirty{Version: 3}), "dirty、番号 3")
	assert.Equal(t, "通信の失敗など", SafeReason(errors.New("dummyhost")))
}

// 失敗した印が付いた DB では、本当に「dirty」が出る（deploy.yml の grep -qi "dirty" が見つける）
func TestMigrateUp_DirtyIsReported(t *testing.T) {
	dsn := testDatabaseURL(t)
	require.NoError(t, MigrateUp(dsn))
	db := openTestDB(t, dsn).Gorm()
	require.NoError(t, db.Exec(`UPDATE schema_migrations SET dirty = true`).Error)
	t.Cleanup(func() { _ = db.Exec(`UPDATE schema_migrations SET dirty = false`).Error })

	err := MigrateUp(dsn)

	require.Error(t, err)
	assert.True(t, bytes.Contains([]byte(strings.ToLower(err.Error())), []byte("dirty")))
}
