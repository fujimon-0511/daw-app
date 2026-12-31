// Command maintenance は、毎日の片付けと DB の容量の確認をする（13 の 10章、16 の 7章）。
//
//	go run ./cmd/maintenance
//
// GitHub Actions（maintenance.yml）から 1 日 1 回動かす。環境変数：
//   - DATABASE_URL：接続先（必須）
//   - DB_SIZE_ALERT_MB：知らせる境目（MB。無ければ 800）
//   - GITHUB_OUTPUT：Actions が用意するファイル。大きさ（size_mb）と、境目を超えたか（over）を書く
//
// Actions のログは誰でも見られるので、DB のエラーの中身（接続先など）は出さない。
package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
)

//go:embed cleanup.sql
var cleanupSQL string

//go:embed db_size.sql
var dbSizeSQL string

const (
	defaultAlertMB = 800
	bytesPerMB     = 1_000_000
	connectTries   = 5
	timeout        = 5 * time.Minute
)

// retryWait は、つながらないときに待つ時間（Neon は止まっていると起きるまで数秒かかる）。テストで縮める。
var retryWait = 10 * time.Second

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	err := run(ctx, os.Getenv, os.Stdout)
	cancel()
	if err != nil {
		fmt.Fprintln(os.Stderr, "エラー:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, getenv func(string) string, log io.Writer) error {
	dsn := getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL を入れてください")
	}
	alertMB, err := parseAlertMB(getenv("DB_SIZE_ALERT_MB"))
	if err != nil {
		return err
	}
	db, err := persistence.Open(ctx, dsn)
	if err != nil {
		return errors.New("DB の接続の用意に失敗しました。DATABASE_URL の形を確かめてください")
	}
	defer func() { _ = db.Close() }()
	if err := connect(ctx, db, log); err != nil {
		return err
	}

	c, err := cleanup(ctx, db)
	if err != nil {
		return err
	}
	_, _ = fmt.Fprintf(log, "消した行：更新用トークン %d、メールのトークン %d、レート制限 %d\n", c.RefreshTokens, c.EmailTokens, c.RateLimits)

	sizeMB, err := reportSize(ctx, db, log)
	if err != nil {
		return err
	}
	return writeOutput(getenv("GITHUB_OUTPUT"), sizeMB, sizeMB > alertMB)
}

func parseAlertMB(s string) (int64, error) {
	if s == "" {
		return defaultAlertMB, nil
	}
	mb, err := strconv.ParseInt(s, 10, 64)
	if err != nil || mb <= 0 {
		return 0, errors.New("DB_SIZE_ALERT_MB は 1 以上の数字だけにしてください（例：800）")
	}
	return mb, nil
}

func connect(ctx context.Context, db *persistence.DB, log io.Writer) error {
	for i := 1; ; i++ {
		err := db.Ping(ctx)
		if err == nil {
			return nil
		}
		if i == connectTries {
			return fmt.Errorf("DB につながりません（%s）", safeReason(err))
		}
		_, _ = fmt.Fprintf(log, "DB につながりません（%d 回目）。少し待ってやり直します\n", i)
		select {
		case <-ctx.Done():
			return errors.New("DB につながりません（時間切れ）")
		case <-time.After(retryWait):
		}
	}
}

// safeReason は、エラーから、接続先の情報が入らない部分（PostgreSQL のエラーの番号）だけを取り出す。
func safeReason(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return "PostgreSQL のエラー " + pgErr.Code
	}
	return "通信の失敗か時間切れ"
}

// cleaned は、消した行の数。
type cleaned struct {
	RefreshTokens int64
	EmailTokens   int64
	RateLimits    int64
}

func cleanup(ctx context.Context, db *persistence.DB) (cleaned, error) {
	var c cleaned
	if err := db.Gorm().WithContext(ctx).Raw(cleanupSQL).Scan(&c).Error; err != nil {
		return cleaned{}, fmt.Errorf("片付けに失敗しました（%s）", safeReason(err))
	}
	return c, nil
}

// reportSize は、DB とテーブルごとの大きさをログに出し、DB の大きさ（MB）を返す。
func reportSize(ctx context.Context, db *persistence.DB, log io.Writer) (int64, error) {
	var rows []struct {
		Name  string
		Bytes int64
	}
	if err := db.Gorm().WithContext(ctx).Raw(dbSizeSQL).Scan(&rows).Error; err != nil {
		return 0, fmt.Errorf("大きさの確認に失敗しました（%s）", safeReason(err))
	}
	var total int64
	for _, r := range rows {
		name := "  " + r.Name
		if r.Name == "" {
			name, total = "DB の大きさ", r.Bytes
		}
		_, _ = fmt.Fprintf(log, "%s：%.1f MB\n", name, float64(r.Bytes)/bytesPerMB)
	}
	return total / bytesPerMB, nil
}

func writeOutput(path string, sizeMB int64, over bool) error {
	if path == "" {
		return nil // 手元で動かしたとき
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600) //nolint:gosec // Actions が渡すファイル
	if err != nil {
		return fmt.Errorf("GITHUB_OUTPUT に書けません: %w", err)
	}
	if _, err := fmt.Fprintf(f, "size_mb=%d\nover=%t\n", sizeMB, over); err != nil {
		_ = f.Close()
		return fmt.Errorf("GITHUB_OUTPUT に書けません: %w", err)
	}
	return f.Close()
}
