package middleware

import (
	"sync"
	"time"
)

// warnEvery は、同じ種類の WARN を出す間隔。外から何度も叩かれても、ログがあふれないようにする（#94）。
const warnEvery = time.Minute

// warnThrottle は、WARN を warnEvery に 1 回だけ出し、間の分は数える。
type warnThrottle struct {
	now     func() time.Time
	mu      sync.Mutex
	last    time.Time
	skipped int64
}

// allow は、今出してよいか（ok）と、前に出してから出さなかった数を返す。
func (w *warnThrottle) allow() (skipped int64, ok bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	now := w.now()
	if !w.last.IsZero() && now.Sub(w.last) < warnEvery {
		w.skipped++
		return 0, false
	}
	skipped, w.skipped, w.last = w.skipped, 0, now
	return skipped, true
}
