package ratelimit

import (
	"sync"
	"time"

	"golang.org/x/time/rate"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// memoryIdleTTL より長く使われていない key は片付ける（メモリを使い続けないように）。
const memoryIdleTTL = 10 * time.Minute

// memoryMaxEntries は覚える key の数の上限。いっぱいのときに来た新しい key は、片付けても空かなければ止める
// （たくさんの IP から叩かれて、メモリを使い切るのを防ぐ）。
const memoryMaxEntries = 100_000

// Memory は、一般の API の回数をメモリで数える（13 の 7.2）。port.GeneralLimiter を満たす。
// 「1 分に perMin 回」を、トークンバケット（golang.org/x/time/rate）で数える。
// 一度に perMin 回まで使え、そのあとは 1 分に perMin 回のペースで使えるようになる。
type Memory struct {
	perMin int
	now    func() time.Time

	mu         sync.Mutex
	entries    map[string]*memoryEntry
	lastSweep  time.Time
	maxEntries int
}

type memoryEntry struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

// NewMemory は、1 分に perMin 回までの制限を作る。now には time.Now を渡す（テストでは偽の時計）。
func NewMemory(perMin int, now func() time.Time) *Memory {
	return &Memory{perMin: perMin, now: now, entries: map[string]*memoryEntry{}, lastSweep: now(), maxEntries: memoryMaxEntries}
}

// Hit は key の回数を 1 つ使う。
func (m *Memory) Hit(key string) port.RateResult {
	now := m.now()
	m.mu.Lock()
	defer m.mu.Unlock()

	m.sweep(now, false)
	e, ok := m.entries[key]
	if !ok && len(m.entries) >= m.maxEntries {
		// 片付けは重いので、いっぱいのときでも 1 秒に 1 回まで
		if now.Sub(m.lastSweep) >= time.Second {
			m.sweep(now, true)
		}
		if len(m.entries) >= m.maxEntries {
			return port.RateResult{Allowed: false, RetryAfter: time.Minute}
		}
	}
	if !ok {
		e = &memoryEntry{limiter: rate.NewLimiter(rate.Every(time.Minute/time.Duration(m.perMin)), m.perMin)}
		m.entries[key] = e
	}
	e.lastSeen = now

	r := e.limiter.ReserveN(now, 1)
	if delay := r.DelayFrom(now); delay > 0 {
		// 使わなかったことにして戻す（止めた呼び出しは数えない）
		r.CancelAt(now)
		return port.RateResult{Allowed: false, RetryAfter: delay}
	}
	return port.RateResult{Allowed: true}
}

// Len は覚えている key の数（テスト用）。
func (m *Memory) Len() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.entries)
}

// sweep は、しばらく使われていない key を消す。ふだんは 1 分に 1 回だけ全体を見る（force なら今すぐ）。
func (m *Memory) sweep(now time.Time, force bool) {
	if !force && now.Sub(m.lastSweep) < time.Minute {
		return
	}
	m.lastSweep = now
	for k, e := range m.entries {
		if now.Sub(e.lastSeen) > memoryIdleTTL {
			delete(m.entries, k)
		}
	}
}
