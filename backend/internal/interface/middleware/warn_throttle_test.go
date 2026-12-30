package middleware

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 最初の 1 回は出し、そのあと 1 分間は数えるだけ。次に出すときに、出さなかった数を添える（#94）
func TestWarnThrottle(t *testing.T) {
	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	w := warnThrottle{now: func() time.Time { return now }}
	check := func(wantOK bool, wantSkipped int64) {
		t.Helper()
		skipped, ok := w.allow()
		assert.Equal(t, wantOK, ok)
		assert.Equal(t, wantSkipped, skipped)
	}

	check(true, 0)
	now = now.Add(59 * time.Second)
	check(false, 0)
	check(false, 0)
	now = now.Add(time.Second)
	check(true, 2)
	now = now.Add(time.Hour)
	check(true, 0)
}
