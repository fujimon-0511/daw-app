package port

import "context"

// HealthChecker は、DB につながるかを確かめる部品（A-36 health/db で使う）。実装は infrastructure/persistence。
type HealthChecker interface {
	Ping(ctx context.Context) error
}
