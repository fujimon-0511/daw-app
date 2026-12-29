package song_test

import (
	"errors"
	"context"
	"sort"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// usecase のテストで DB の代わりに使う偽物。持ち主の確認（user_id が合う行だけ見える）は本物の SQL と同じ動きにしてある。

type fakeUsers struct{ byID map[string]*user.User }

func (f *fakeUsers) FindByID(_ context.Context, id string) (*user.User, error) {
	return f.byID[id], nil
}

type fakeSongs struct {
	rows  map[string]*song.Song
	clock time.Time
}

func newFakeSongs() *fakeSongs {
	return &fakeSongs{rows: map[string]*song.Song{}, clock: time.Unix(1000, 0)}
}

func (f *fakeSongs) List(_ context.Context, userID string) ([]*song.Song, error) {
	var out []*song.Song
	for _, s := range f.rows {
		if s.UserID == userID {
			c := *s
			c.Data = nil
			out = append(out, &c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (f *fakeSongs) CountForUpdate(_ context.Context, userID string) (int64, error) {
	var n int64
	for _, s := range f.rows {
		if s.UserID == userID {
			n++
		}
	}
	return n, nil
}

func (f *fakeSongs) Create(_ context.Context, s *song.Song) error {
	c := *s
	f.rows[s.ID] = &c
	return nil
}

func (f *fakeSongs) Find(_ context.Context, id, userID string) (*song.Song, error) {
	s := f.rows[id]
	if s == nil || s.UserID != userID {
		return nil, nil
	}
	c := *s
	return &c, nil
}

// FindForUpdate は、トランザクションの外から呼ばれたら失敗する（行をロックする意味がないため）。
func (f *fakeSongs) FindForUpdate(ctx context.Context, id, userID string) (*song.Song, error) {
	if ctx.Value(txMarker{}) == nil {
		return nil, errors.New("FindForUpdate はトランザクションの中で呼ぶ")
	}
	return f.Find(ctx, id, userID)
}

func (f *fakeSongs) SaveData(_ context.Context, id, userID string, data []byte, revision int) (int, time.Time, bool, error) {
	s := f.rows[id]
	if s == nil || s.UserID != userID || s.Revision != revision {
		return 0, time.Time{}, false, nil
	}
	s.Data = data
	s.Revision++
	f.clock = f.clock.Add(time.Second)
	s.UpdatedAt = f.clock
	return s.Revision, s.UpdatedAt, true, nil
}

func (f *fakeSongs) UpdateMeta(_ context.Context, s *song.Song) (bool, error) {
	row := f.rows[s.ID]
	if row == nil || row.UserID != s.UserID {
		return false, nil
	}
	row.Title, row.Description, row.IsPublic, row.PublishedAt = s.Title, s.Description, s.IsPublic, s.PublishedAt
	return true, nil
}

func (f *fakeSongs) Delete(_ context.Context, id, userID string) (bool, error) {
	s := f.rows[id]
	if s == nil || s.UserID != userID {
		return false, nil
	}
	delete(f.rows, id)
	return true, nil
}

type fakeTx struct{}

type txMarker struct{}

// fakeTx は、fn に「トランザクションの中」の印を付けた ctx を渡す（FindForUpdate が外から呼ばれたら失敗させるため）。
func (fakeTx) WithinTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(context.WithValue(ctx, txMarker{}, true))
}
