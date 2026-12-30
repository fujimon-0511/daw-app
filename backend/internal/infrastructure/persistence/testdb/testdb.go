// Package testdb は、本物の PostgreSQL を使うテストのための道具（テストからだけ使う）。
//
// go test ./... はパッケージごとに同時に動くので、同じ DB を使うと、あるパッケージが表を消している間に
// 別のパッケージのテストが失敗する。そこで、パッケージごとに別の DB（daw_test_<名前>）を作って使う。
package testdb

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib" // database/sql で PostgreSQL を使う

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
)

var validName = regexp.MustCompile(`^[a-z0-9_]+$`)

// Open は、TEST_DATABASE_URL の DB サーバーに daw_test_<name> の DB を用意し、マイグレーションを流してつなぐ。
// TEST_DATABASE_URL が無いときは飛ばす（CI では失敗にする）。
func Open(t *testing.T, name string) *persistence.DB {
	t.Helper()
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		if os.Getenv("CI") != "" {
			t.Fatal("CI なのに TEST_DATABASE_URL がありません（ci.yml の services・env を確認）")
		}
		t.Skip("TEST_DATABASE_URL が無いので、DB を使うテストは飛ばす")
	}
	if !isLocalDSN(base) {
		t.Fatal("TEST_DATABASE_URL は自分のパソコンの DB（localhost）だけにしてください。テストは表を空にします")
	}
	if !validName.MatchString(name) {
		t.Fatalf("DB の名前は英小文字・数字・_ だけにする: %q", name)
	}
	dbName := "daw_test_" + name

	u, err := url.Parse(base)
	if err != nil {
		t.Fatalf("TEST_DATABASE_URL の形がおかしい")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	admin, err := sql.Open("pgx", base)
	if err != nil {
		t.Fatalf("テスト用 DB サーバーにつながらない: %v", err)
	}
	defer func() { _ = admin.Close() }()
	var exists bool
	if err := admin.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)", dbName).Scan(&exists); err != nil {
		t.Fatalf("テスト用 DB の確認に失敗: %v", err)
	}
	if !exists {
		// 名前は上の正規表現で確かめてあるので、そのまま SQL に入れてよい
		if _, err := admin.ExecContext(ctx, fmt.Sprintf("CREATE DATABASE %s", dbName)); err != nil {
			t.Fatalf("テスト用 DB を作れない: %v", err)
		}
	}

	u.Path = "/" + dbName
	dsn := u.String()
	if err := persistence.MigrateUp(dsn); err != nil {
		t.Fatalf("マイグレーションに失敗: %v", err)
	}
	db, err := persistence.Open(ctx, dsn)
	if err != nil {
		t.Fatalf("テスト用 DB を開けない: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

// isLocalDSN は、つなぎ先が自分のパソコンの DB か（CI も localhost）。?host= で別の所を指すものは断る。
func isLocalDSN(dsn string) bool {
	u, err := url.Parse(dsn)
	if err != nil || u.Query().Has("host") || u.Query().Has("hostaddr") {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}

// Truncate は、表の中身を全部消す（テストの最初に呼んで、前のテストの残りを消す）。
func Truncate(t *testing.T, db *persistence.DB, tables ...string) {
	t.Helper()
	for _, table := range tables {
		if !validName.MatchString(table) {
			t.Fatalf("表の名前がおかしい: %q", table)
		}
		if err := db.Gorm().Exec(fmt.Sprintf("TRUNCATE %s CASCADE", table)).Error; err != nil {
			t.Fatalf("%s を空にできない: %v", table, err)
		}
	}
}
