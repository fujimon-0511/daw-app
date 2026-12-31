package persistence

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"

	"github.com/fujimon-0511/daw-app/backend/migrations"
)

// MigrateUp は、まだ流していないマイグレーションをすべて流す（03 の 8章）。
// 手元では起動のたびに、本番ではデプロイの前に GitHub Actions から流す（16 の 6.1・10章）。
// 返すエラーはそのまま公開のログに出るので、接続先を入れない（safe_error.go）。
func MigrateUp(dsn string) error {
	return runMigrate(dsn, "up", func(m *migrate.Migrate) error { return m.Up() })
}

// MigrateDown は、すべてのマイグレーションを戻す（テーブルが消える）。手元とテストだけで使う。
// 本番では使わず、直す SQL を新しく足して前に進める（16 の 8章）。
func MigrateDown(dsn string) error {
	return runMigrate(dsn, "down", func(m *migrate.Migrate) error { return m.Down() })
}

func runMigrate(dsn, name string, step func(*migrate.Migrate) error) (err error) {
	// GORM とは別の接続を使う（終わったら閉じる）
	connector, err := newConnector(dsn)
	if err != nil {
		return fmt.Errorf("マイグレーション（%s）の接続: %w", name, err)
	}
	sqlDB := sql.OpenDB(connector)
	driver, err := pgx.WithInstance(sqlDB, &pgx.Config{})
	if err != nil {
		_ = sqlDB.Close()
		return fmt.Errorf("マイグレーション（%s）の接続: %s", name, SafeReason(err))
	}
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		_ = driver.Close()
		return fmt.Errorf("マイグレーション（%s）のファイル: %w", name, err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "pgx5", driver)
	if err != nil {
		_ = src.Close()
		_ = driver.Close()
		return fmt.Errorf("マイグレーション（%s）の用意: %w", name, err)
	}
	defer func() {
		srcErr, dbErr := m.Close()
		if err == nil {
			if closeErr := errors.Join(srcErr, dbErr); closeErr != nil {
				err = fmt.Errorf("マイグレーション（%s）の後片付け: %s", name, SafeReason(closeErr))
			}
		}
	}()

	// 流すものが無い（すでに最新・すでに空）のはエラーにしない
	if err := step(m); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("マイグレーション（%s）: %s", name, SafeReason(err))
	}
	return nil
}
