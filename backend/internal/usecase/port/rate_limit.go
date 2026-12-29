package port

import (
	"context"
	"time"
)

// RateResult は、回数を数えた結果。
type RateResult struct {
	Allowed    bool          // 上限の中なら true
	RetryAfter time.Duration // 止めたとき、あとどれだけ待てばよいか
}

// RateLimiter は、DB で数えるレート制限（13 の 7.1）。ログイン・登録・メール送信など、狙われやすく回数の少ない操作に使う。
// 複数の台（Cloud Run）で回数を共有する。実装は infrastructure/ratelimit。
type RateLimiter interface {
	// Hit は key の回数を 1 つ足し、window の長さの枠の中で limit 回を超えていないかを返す。
	// 成功・失敗に関係なく数える（13 の 7.1）。
	Hit(ctx context.Context, key string, limit int, window time.Duration) (RateResult, error)
}

// GeneralLimiter は、メモリで数える一般の API のレート制限（13 の 7.2）。台ごとに数える。
type GeneralLimiter interface {
	Hit(key string) RateResult
}
