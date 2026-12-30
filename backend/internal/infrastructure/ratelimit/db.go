package ratelimit

import (
	"context"
	"fmt"
	"log/slog"
	"sync/atomic"
	"time"

	"gorm.io/gorm"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// 古い枠の行を消す頻度と、どれより古いものを消すか（03 の 4.6：100 回に 1 回、1 日より古いもの）
const (
	defaultCleanupEvery = 100
	keepRowsFor         = 24 * time.Hour
)

// DB は、rate_limits の表で回数を数える（固定ウィンドウ。03 の 4.6、13 の 7.1）。port.RateLimiter を満たす。
type DB struct {
	db           *gorm.DB
	now          func() time.Time
	cleanupEvery int64
	calls        atomic.Int64
	logger       *slog.Logger
}

// NewDB は DB で数える部品を作る。now には time.Now を渡す（テストでは偽の時計）。
func NewDB(db *gorm.DB, now func() time.Time) *DB {
	return &DB{db: db, now: now, cleanupEvery: defaultCleanupEvery, logger: slog.New(slog.DiscardHandler)}
}

// WithLogger は、片付けの失敗を知らせるログの出し先を入れる。
func (l *DB) WithLogger(logger *slog.Logger) *DB {
	l.logger = logger
	return l
}

// Hit は 1 つの SQL で「行が無ければ作り、あれば 1 足して、今の回数を受け取る」（03 の 4.6）。
// 同時に呼ばれても回数はずれない。
func (l *DB) Hit(ctx context.Context, key string, limit int, window time.Duration) (port.RateResult, error) {
	now := l.now().UTC()
	// 枠の始まり（例：15 分枠で 13:05:30 なら 13:00:00）
	start := now.Truncate(window)

	var count int
	err := l.db.WithContext(ctx).Raw(`
		INSERT INTO rate_limits (key, window_start, count)
		VALUES (?, ?, 1)
		ON CONFLICT (key, window_start)
		DO UPDATE SET count = rate_limits.count + 1
		RETURNING count`, key, start).Scan(&count).Error
	if err != nil {
		return port.RateResult{}, fmt.Errorf("レート制限の記録: %w", err)
	}

	l.cleanup(ctx, now)

	if count > limit {
		return port.RateResult{Allowed: false, RetryAfter: start.Add(window).Sub(now)}, nil
	}
	return port.RateResult{Allowed: true}, nil
}

// cleanup は、cleanupEvery 回に 1 回、1 日より古い枠の行を消す。失敗しても数えるのには困らないので、WARN を出して続ける
// （残りは毎日の片付けでも消す。13 の 10章）。
func (l *DB) cleanup(ctx context.Context, now time.Time) {
	if l.calls.Add(1)%l.cleanupEvery != 0 {
		return
	}
	if err := l.db.WithContext(ctx).Exec(`DELETE FROM rate_limits WHERE window_start < ?`, now.Add(-keepRowsFor)).Error; err != nil {
		l.logger.Warn("rate_limits cleanup failed", slog.String("error", err.Error()))
	}
}
