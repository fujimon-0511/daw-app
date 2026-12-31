package ratelimit

import (
	"bytes"
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence/testdb"
)

// fakeClock は、テストで時間を進めるための時計。
type fakeClock struct{ t time.Time }

func (c *fakeClock) Now() time.Time          { return c.t }
func (c *fakeClock) Advance(d time.Duration) { c.t = c.t.Add(d) }

func newClock() *fakeClock {
	// 枠の途中から始める（13:05:30）
	return &fakeClock{t: time.Date(2026, 12, 29, 13, 5, 30, 0, time.UTC)}
}

// ---- メモリで数える（13 の 7.2） ----

// 上限までは通し、超えたら待つ時間を返す。時間がたつと、また通る
func TestMemory_LimitAndRecover(t *testing.T) {
	clock := newClock()
	m := NewMemory(3, clock.Now) // 1 分に 3 回

	for i := range 3 {
		res := m.Hit("ip:203.0.113.5")
		assert.True(t, res.Allowed, "%d 回目は通る", i+1)
	}
	res := m.Hit("ip:203.0.113.5")
	assert.False(t, res.Allowed, "4 回目は止める")
	assert.Greater(t, res.RetryAfter, time.Duration(0))
	assert.LessOrEqual(t, res.RetryAfter, time.Minute)

	// ほかの人（key）は数えが別
	assert.True(t, m.Hit("ip:198.51.100.1").Allowed)

	// 1 分たてば、また通る
	clock.Advance(time.Minute)
	assert.True(t, m.Hit("ip:203.0.113.5").Allowed)
}

// 止めた呼び出しは数えない：何度叩いても、1 回分の回復時間（20 秒）がたてば 1 回通る
func TestMemory_RejectedHitsAreNotCounted(t *testing.T) {
	clock := newClock()
	m := NewMemory(3, clock.Now)
	for range 3 {
		m.Hit("k")
	}
	for range 50 {
		assert.False(t, m.Hit("k").Allowed)
	}
	clock.Advance(20 * time.Second)
	assert.True(t, m.Hit("k").Allowed)
	assert.False(t, m.Hit("k").Allowed)
}

// 覚える key の数には上限があり、いっぱいなら新しい key は止める。古い key が片付けば、また入れる
func TestMemory_MaxEntries(t *testing.T) {
	clock := newClock()
	m := NewMemory(3, clock.Now)
	m.maxEntries = 2
	assert.True(t, m.Hit("a").Allowed)
	assert.True(t, m.Hit("b").Allowed)

	res := m.Hit("c")
	assert.False(t, res.Allowed)
	assert.Equal(t, time.Minute, res.RetryAfter)
	assert.True(t, m.Hit("a").Allowed, "覚えている key はそのまま数える")

	clock.Advance(memoryIdleTTL + time.Second)
	assert.True(t, m.Hit("c").Allowed)
}

// 同時に呼ばれても壊れない（go test -race で確かめる）
func TestMemory_Concurrent(t *testing.T) {
	m := NewMemory(1000, time.Now)
	done := make(chan struct{})
	for i := range 8 {
		go func() {
			for j := range 200 {
				m.Hit(string(rune('a'+i)) + string(rune('a'+j%5)))
			}
			done <- struct{}{}
		}()
	}
	for range 8 {
		<-done
	}
	assert.Equal(t, 40, m.Len())
}

// しばらく使われていない key は片付けて、メモリを使い続けない
func TestMemory_Sweep(t *testing.T) {
	clock := newClock()
	m := NewMemory(3, clock.Now)
	m.Hit("ip:203.0.113.5")
	require.Equal(t, 1, m.Len())

	clock.Advance(memoryIdleTTL + time.Second)
	m.Hit("ip:198.51.100.1") // 片付けは呼ばれたついでに行う

	assert.Equal(t, 1, m.Len(), "古い key は消え、新しい key だけ残る")
}

// ---- DB で数える（13 の 7.1、03 の 4.6） ----

func openDB(t *testing.T) *persistence.DB {
	t.Helper()
	db := testdb.Open(t, "ratelimit")
	testdb.Truncate(t, db, "rate_limits")
	return db
}

// 上限を超えると止め、枠の終わりまでの時間を返す。次の枠になると、また通る
func TestDB_LimitAndRecover(t *testing.T) {
	db := openDB(t)
	clock := newClock()
	l := NewDB(db.Gorm(), clock.Now)
	ctx := context.Background()

	for i := range 5 {
		res, err := l.Hit(ctx, "login:email:abc", 5, 15*time.Minute)
		require.NoError(t, err)
		assert.True(t, res.Allowed, "%d 回目は通る", i+1)
	}
	res, err := l.Hit(ctx, "login:email:abc", 5, 15*time.Minute)
	require.NoError(t, err)
	assert.False(t, res.Allowed, "6 回目は止める")
	// 枠は 13:00〜13:15。今は 13:05:30 なので、残りは 9 分 30 秒
	assert.Equal(t, 9*time.Minute+30*time.Second, res.RetryAfter)

	// ほかの key は別に数える
	res, err = l.Hit(ctx, "login:email:def", 5, 15*time.Minute)
	require.NoError(t, err)
	assert.True(t, res.Allowed)

	// 次の枠（13:15 以降）になれば、また通る
	clock.Advance(10 * time.Minute)
	res, err = l.Hit(ctx, "login:email:abc", 5, 15*time.Minute)
	require.NoError(t, err)
	assert.True(t, res.Allowed)
}

// 複数の台（Cloud Run）から同時に数えても、回数がずれない（1 つの SQL で足して受け取る）
func TestDB_Concurrent(t *testing.T) {
	db := openDB(t)
	clock := newClock()
	l := NewDB(db.Gorm(), clock.Now)

	const n = 20
	allowed := make(chan bool, n)
	for range n {
		go func() {
			res, err := l.Hit(context.Background(), "register:ip:203.0.113.5", 5, time.Hour)
			assert.NoError(t, err)
			allowed <- res.Allowed
		}()
	}
	count := 0
	for range n {
		if <-allowed {
			count++
		}
	}
	assert.Equal(t, 5, count, "上限の 5 回だけ通る")
}

// 1 日より古い枠の行は、書き込みのついでに消す（03 の 4.6）
func TestDB_Cleanup(t *testing.T) {
	db := openDB(t)
	clock := newClock()
	l := NewDB(db.Gorm(), clock.Now)
	l.cleanupEvery = 1 // テストでは毎回片付ける
	ctx := context.Background()

	_, err := l.Hit(ctx, "login:ip:203.0.113.5", 10, time.Minute)
	require.NoError(t, err)

	clock.Advance(25 * time.Hour)
	_, err = l.Hit(ctx, "login:ip:198.51.100.1", 10, time.Minute)
	require.NoError(t, err)

	var keys []string
	require.NoError(t, db.Gorm().Raw("SELECT key FROM rate_limits ORDER BY key").Scan(&keys).Error)
	assert.Equal(t, []string{"login:ip:198.51.100.1"}, keys)
}

// 枠の切れ目：13:14:59 までは前の枠、13:15:00 ちょうどから新しい枠（#96）
func TestDB_WindowBoundary(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 29, 13, 14, 59, 0, time.UTC)}
	l := NewDB(openDB(t).Gorm(), clock.Now)
	hit := func() (bool, time.Duration) {
		res, err := l.Hit(context.Background(), "k", 1, 15*time.Minute)
		require.NoError(t, err)
		return res.Allowed, res.RetryAfter
	}

	ok, _ := hit()
	assert.True(t, ok)
	ok, wait := hit()
	assert.False(t, ok)
	assert.Equal(t, time.Second, wait)

	clock.Advance(time.Second)
	ok, _ = hit()
	assert.True(t, ok, "13:15:00 は新しい枠")
}

// 古い行の片付けに失敗しても数えるのは続け、WARN で知らせる（#96）
func TestDB_CleanupFailureIsLogged(t *testing.T) {
	var logs bytes.Buffer
	l := NewDB(openDB(t).Gorm(), newClock().Now).WithLogger(slog.New(slog.NewJSONHandler(&logs, nil)))
	l.cleanupEvery = 1
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // 片付けの SQL を必ず失敗させる

	l.cleanup(ctx, time.Now())

	assert.Contains(t, logs.String(), `"level":"WARN"`)
	assert.Contains(t, logs.String(), "rate_limits cleanup failed")
}
