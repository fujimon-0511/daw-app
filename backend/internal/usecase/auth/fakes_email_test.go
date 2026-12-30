package auth

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// メール確認・再設定（#61）のテストで使う偽物。

type fakeEmailTokens struct {
	mu   sync.Mutex
	rows map[string]*port.EmailToken // ID → 行
	// markedInTx は、最後の MarkUsed がトランザクションの中だったか
	markedInTx bool
}

func newFakeEmailTokens() *fakeEmailTokens {
	return &fakeEmailTokens{rows: map[string]*port.EmailToken{}}
}

func (f *fakeEmailTokens) Create(_ context.Context, t port.EmailToken) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.rows {
		if r.TokenHash == t.TokenHash {
			return port.ErrDuplicate
		}
	}
	c := t
	f.rows[t.ID] = &c
	return nil
}

func (f *fakeEmailTokens) FindByHash(_ context.Context, hash string) (*port.EmailToken, error) {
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

func (f *fakeEmailTokens) MarkUsed(ctx context.Context, id string, at time.Time) (bool, error) {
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

func (f *fakeEmailTokens) DeleteUnused(_ context.Context, userID, purpose string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, r := range f.rows {
		if r.UserID == userID && r.Purpose == purpose && r.UsedAt == nil {
			delete(f.rows, id)
		}
	}
	return nil
}

// count は、その人のその目的の行の数。
func (f *fakeEmailTokens) count(userID, purpose string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.rows {
		if r.UserID == userID && r.Purpose == purpose {
			n++
		}
	}
	return n
}

type fakeMailer struct {
	mu   sync.Mutex
	sent []port.Mail
	err  error // 入れると、Send がそのエラーを返す（送れなかったとき）
	// 入れると、閉じるまで Send が止まる（遅い SMTP のまね）。Send を呼ぶ前に入れる
	block chan struct{}
}

func (f *fakeMailer) Send(ctx context.Context, m port.Mail) error {
	if f.block != nil {
		<-f.block
	}
	if err := ctx.Err(); err != nil {
		return err // 終わった ctx では送れない（本物の SMTP と同じ）
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	f.sent = append(f.sent, m)
	return nil
}

func (f *fakeMailer) last() port.Mail {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.sent) == 0 {
		return port.Mail{}
	}
	return f.sent[len(f.sent)-1]
}

func (f *fakeMailer) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.sent)
}

// ---- users・refresh_tokens に足した操作 ----

func (f *fakeUsers) MarkEmailVerified(_ context.Context, id string, at time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	u, ok := f.byID[id]
	if !ok {
		return errors.New("ユーザーが見つからない")
	}
	if u.EmailVerifiedAt == nil {
		u.EmailVerifiedAt = &at
	}
	return nil
}

func (f *fakeUsers) UpdatePasswordHash(_ context.Context, id, hash string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	u, ok := f.byID[id]
	if !ok {
		return errors.New("ユーザーが見つからない")
	}
	u.PasswordHash = &hash
	return nil
}

func (f *fakeTokens) DeleteAllForUser(_ context.Context, userID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, r := range f.rows {
		if r.UserID == userID {
			delete(f.rows, id)
		}
	}
	return nil
}

func (f *fakeTokens) userCount(userID string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.rows {
		if r.UserID == userID {
			n++
		}
	}
	return n
}
