// Package persistence は、GORM の設定、リポジトリの実装、ネイティブ SQL。00 の 5.2・6章。
package persistence

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// 接続の数の上限。Neon の無料枠と Cloud Run（1 台あたり）に合わせて少なめにする（16 の 4.3）。
const (
	maxOpenConns    = 5
	maxIdleConns    = 2
	connMaxLifetime = 30 * time.Minute
	connMaxIdleTime = 5 * time.Minute
)

// DB は DB への接続。usecase/port の HealthChecker を満たす。
type DB struct {
	gorm *gorm.DB
}

// Open は DB への接続を用意する。この時点ではまだつながない（DB が止まっていても起動はでき、
// health/db が 503 を返して知らせる）。dsn は DATABASE_URL の値。エラーに dsn の中身は入れない（safe_error.go）。
func Open(_ context.Context, dsn string) (*DB, error) {
	connector, err := newConnector(dsn)
	if err != nil {
		return nil, err
	}
	sqlDB := sql.OpenDB(connector)
	g, err := gorm.Open(postgres.New(postgres.Config{Conn: sqlDB}), &gorm.Config{
		// GORM の SQL のログは出さない（曲データの中身などがログに出ないように。13 の 8.1）
		Logger:               logger.Discard,
		DisableAutomaticPing: true,
		// 時刻は DB の now() と同じく UTC で扱う
		NowFunc: func() time.Time { return time.Now().UTC() },
	})
	if err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("DB の接続の用意に失敗: %w", err)
	}
	sqlDB.SetMaxOpenConns(maxOpenConns)
	sqlDB.SetMaxIdleConns(maxIdleConns)
	sqlDB.SetConnMaxLifetime(connMaxLifetime)
	sqlDB.SetConnMaxIdleTime(connMaxIdleTime)
	return &DB{gorm: g}, nil
}

// Gorm は、リポジトリの実装で使う GORM を返す。
func (d *DB) Gorm() *gorm.DB { return d.gorm }

// Ping は DB につながるかを確かめる（health/db で使う）。
func (d *DB) Ping(ctx context.Context) error {
	sqlDB, err := d.gorm.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}

// Close は接続を閉じる。
func (d *DB) Close() error {
	sqlDB, err := d.gorm.DB()
	if err != nil {
		return err
	}
	return sqlDB.Close()
}
