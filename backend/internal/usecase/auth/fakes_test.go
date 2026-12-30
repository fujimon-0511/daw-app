package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// ここには、usecase のテストで DB などの代わりに使う偽物を置く（CLAUDE.md の 5章）。

type fakeUsers struct {
	mu     sync.Mutex
	byID   map[string]*user.User
	songs  map[string]int64 // ユーザーID → 曲の数
	locked []string         // LockByEmail が呼ばれたアドレス
	// createErr を入れると、Create がそのエラーを返す（ほぼ同時の登録を真似る）
	createErr error
}

func newFakeUsers() *fakeUsers {
	return &fakeUsers{byID: map[string]*user.User{}, songs: map[string]int64{}}
}

func clone(u *user.User) *user.User {
	c := *u
	return &c
}

func (f *fakeUsers) FindByEmail(_ context.Context, email string) (*user.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, u := range f.byID {
		if u.Email == email {
			return clone(u), nil
		}
	}
	return nil, nil
}

func (f *fakeUsers) LockByEmail(ctx context.Context, email string) (*user.User, error) {
	if !inTx(ctx) {
		return nil, errors.New("LockByEmail はトランザクションの中で呼ぶ")
	}
	f.mu.Lock()
	f.locked = append(f.locked, email)
	f.mu.Unlock()
	return f.FindByEmail(ctx, email)
}

func (f *fakeUsers) FindByID(_ context.Context, id string) (*user.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if u, ok := f.byID[id]; ok {
		return clone(u), nil
	}
	return nil, nil
}

func (f *fakeUsers) FindByGoogleSub(_ context.Context, sub string) (*user.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, u := range f.byID {
		if u.GoogleSub != nil && *u.GoogleSub == sub {
			return clone(u), nil
		}
	}
	return nil, nil
}

func (f *fakeUsers) Create(_ context.Context, u *user.User) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.createErr != nil {
		return f.createErr
	}
	for _, other := range f.byID {
		if other.Email == u.Email {
			return port.ErrDuplicate
		}
	}
	f.byID[u.ID] = clone(u)
	return nil
}

func (f *fakeUsers) Delete(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.byID, id)
	return nil
}

func (f *fakeUsers) CountSongs(ctx context.Context, userID string) (int64, error) {
	if !inTx(ctx) {
		return 0, errors.New("CountSongs はトランザクションの中で呼ぶ")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.songs[userID], nil
}

func (f *fakeUsers) UpdateDisplayName(_ context.Context, id, name string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if u, ok := f.byID[id]; ok {
		u.DisplayName = name
	}
	return nil
}

func (f *fakeUsers) UpdateTermsAgreement(_ context.Context, id, version string, at time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	u, ok := f.byID[id]
	if !ok {
		return errors.New("ユーザーが見つからない")
	}
	u.TermsVersion = &version
	u.TermsAgreedAt = &at
	return nil
}

type fakeTokens struct {
	mu   sync.Mutex
	rows map[string]*port.RefreshToken // ID → 行
	// deleteExpiredErr を入れると、DeleteExpired がそのエラーを返す
	deleteExpiredErr error
	// markedInTx・createdInTx は、最後の MarkUsed・Create がトランザクションの中だったか
	markedInTx, createdInTx bool
	// createErr を入れると、Create がそのエラーを返す
	createErr error
}

func newFakeTokens() *fakeTokens { return &fakeTokens{rows: map[string]*port.RefreshToken{}} }

func (f *fakeTokens) Create(ctx context.Context, t port.RefreshToken) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.createdInTx = inTx(ctx)
	if f.createErr != nil {
		return f.createErr
	}
	for _, r := range f.rows {
		if r.TokenHash == t.TokenHash {
			return port.ErrDuplicate
		}
	}
	c := t
	f.rows[t.ID] = &c
	return nil
}

func (f *fakeTokens) FindByHash(_ context.Context, hash string) (*port.RefreshToken, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.rows {
		if r.TokenHash == hash {
			c := *r
			return &c, nil
		}
	}
	return nil, nil
}

func (f *fakeTokens) MarkUsed(ctx context.Context, id string, at time.Time) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.markedInTx = inTx(ctx)
	r, ok := f.rows[id]
	if !ok || r.UsedAt != nil {
		return false, nil
	}
	r.UsedAt = &at
	return true, nil
}

func (f *fakeTokens) DeleteFamily(_ context.Context, userID, familyID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, r := range f.rows {
		if r.UserID == userID && r.FamilyID == familyID {
			delete(f.rows, id)
		}
	}
	return nil
}

func (f *fakeTokens) DeleteExpired(_ context.Context, userID string, now time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.deleteExpiredErr != nil {
		return f.deleteExpiredErr
	}
	for id, r := range f.rows {
		if r.UserID == userID && !r.ExpiresAt.After(now) {
			delete(f.rows, id)
		}
	}
	return nil
}

func (f *fakeTokens) familyCount(familyID string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.rows {
		if r.FamilyID == familyID {
			n++
		}
	}
	return n
}

type txKey struct{}

func inTx(ctx context.Context) bool { return ctx.Value(txKey{}) != nil }

type fakeTx struct{ calls int }

func (f *fakeTx) WithinTx(ctx context.Context, fn func(ctx context.Context) error) error {
	f.calls++
	return fn(context.WithValue(ctx, txKey{}, true))
}

// fakeHasher は bcrypt の代わり。"hash:" を前に付けるだけ（本物の強さは infrastructure のテストで確かめる）。
type fakeHasher struct{ dummyCalls int }

func (f *fakeHasher) Hash(pw string) (string, error) { return "hash:" + pw, nil }
func (f *fakeHasher) Compare(hash, pw string) bool   { return hash == "hash:"+pw }
func (f *fakeHasher) DummyCompare(string)            { f.dummyCalls++ }

// fakeIssuer は JWT の代わり。"jwt:<ユーザー>:<sid>:<期限の秒>" の形にする。
type fakeIssuer struct{}

func (fakeIssuer) Issue(userID, sessionID string, now time.Time) (string, error) {
	return fmt.Sprintf("jwt:%s:%s:%d", userID, sessionID, now.Add(15*time.Minute).Unix()), nil
}

func (fakeIssuer) parse(token string) (port.AccessClaims, error) {
	parts := strings.Split(token, ":")
	if len(parts) != 4 || parts[0] != "jwt" {
		return port.AccessClaims{}, errors.New("bad token")
	}
	var exp int64
	_, _ = fmt.Sscan(parts[3], &exp)
	return port.AccessClaims{UserID: parts[1], SessionID: parts[2], ExpiresAt: time.Unix(exp, 0)}, nil
}

func (f fakeIssuer) Verify(token string, now time.Time) (port.AccessClaims, error) {
	c, err := f.parse(token)
	if err != nil {
		return c, err
	}
	if !now.Before(c.ExpiresAt) {
		return port.AccessClaims{}, errors.New("expired")
	}
	return c, nil
}

func (f fakeIssuer) VerifyIgnoringExpiry(token string) (port.AccessClaims, error) {
	return f.parse(token)
}

// fakeLimiter は、key ごとの上限を決めて数える偽物。
type fakeLimiter struct {
	mu     sync.Mutex
	counts map[string]int
	hits   []string
	err    error
}

func newFakeLimiter() *fakeLimiter { return &fakeLimiter{counts: map[string]int{}} }

func (f *fakeLimiter) Hit(_ context.Context, key string, limit int, window time.Duration) (port.RateResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return port.RateResult{}, f.err
	}
	f.hits = append(f.hits, key)
	f.counts[key]++
	if f.counts[key] > limit {
		return port.RateResult{Allowed: false, RetryAfter: window}, nil
	}
	return port.RateResult{Allowed: true}, nil
}

func portToken(userID, familyID, hash string, expiresAt time.Time) port.RefreshToken {
	return port.RefreshToken{ID: "rt-" + hash, UserID: userID, TokenHash: hash, FamilyID: familyID, ExpiresAt: expiresAt}
}

// fakeClock はテストで時間を進める時計。
type fakeClock struct{ t time.Time }

func (c *fakeClock) Now() time.Time          { return c.t }
func (c *fakeClock) Advance(d time.Duration) { c.t = c.t.Add(d) }
