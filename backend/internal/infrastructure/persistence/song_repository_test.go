package persistence_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence/testdb"
)

const songData = `{"schemaVersion":1,"tempo":120}`

func openSongDB(t *testing.T) (*persistence.DB, *persistence.SongRepository) {
	t.Helper()
	db := testdb.Open(t, "song")
	testdb.Truncate(t, db, "users")
	users := persistence.NewUserRepository(db)
	require.NoError(t, users.Create(context.Background(), newUser(userA, "a@example.com")))
	require.NoError(t, users.Create(context.Background(), newUser(userB, "b@example.com")))
	return db, persistence.NewSongRepository(db)
}

func newSong(id, userID, title string) *song.Song {
	return &song.Song{ID: id, UserID: userID, Title: title, Data: []byte(songData), Revision: 1}
}

func songID(n int) string { return fmt.Sprintf("0193f6a2-0000-7000-8000-0000000001%02d", n) }

func TestSongRepository_CRUD(t *testing.T) {
	_, repo := openSongDB(t)
	ctx := context.Background()

	require.NoError(t, repo.Create(ctx, newSong(songID(1), userA, "A の曲")))
	got, err := repo.Find(ctx, songID(1), userA)
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, "A の曲", got.Title)
	assert.JSONEq(t, songData, string(got.Data))
	assert.Equal(t, 1, got.Revision)
	assert.False(t, got.IsPublic)
	assert.Nil(t, got.PublishedAt)
	assert.False(t, got.CreatedAt.IsZero())

	// 更新番号が合えば保存でき、番号が 1 つ増える
	rev, updatedAt, ok, err := repo.SaveData(ctx, songID(1), userA, []byte(`{"schemaVersion":1,"tempo":90}`), 1)
	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, 2, rev)
	assert.False(t, updatedAt.IsZero())
	// 古い番号では保存できない
	_, _, ok, err = repo.SaveData(ctx, songID(1), userA, []byte(songData), 1)
	require.NoError(t, err)
	assert.False(t, ok)

	// 曲名などの変更では更新番号は変わらない
	now := time.Now().UTC().Truncate(time.Second)
	s, _ := repo.Find(ctx, songID(1), userA)
	s.Title, s.Description, s.IsPublic, s.PublishedAt = "新しい名前", "説明", true, &now
	ok, err = repo.UpdateMeta(ctx, s)
	require.NoError(t, err)
	require.True(t, ok)
	got, _ = repo.Find(ctx, songID(1), userA)
	assert.Equal(t, "新しい名前", got.Title)
	assert.True(t, got.IsPublic)
	require.NotNil(t, got.PublishedAt)
	assert.Equal(t, 2, got.Revision)
	assert.JSONEq(t, `{"schemaVersion":1,"tempo":90}`, string(got.Data))

	ok, err = repo.Delete(ctx, songID(1), userA)
	require.NoError(t, err)
	assert.True(t, ok)
	got, err = repo.Find(ctx, songID(1), userA)
	require.NoError(t, err)
	assert.Nil(t, got)
}

func TestSongRepository_List(t *testing.T) {
	_, repo := openSongDB(t)
	ctx := context.Background()
	require.NoError(t, repo.Create(ctx, newSong(songID(1), userA, "古い")))
	require.NoError(t, repo.Create(ctx, newSong(songID(2), userA, "新しい")))
	require.NoError(t, repo.Create(ctx, newSong(songID(3), userB, "B の曲")))
	// 「新しい順」を確かめるため、更新日時を明示的にずらす
	_, _, _, err := repo.SaveData(ctx, songID(2), userA, []byte(songData), 1)
	require.NoError(t, err)

	list, err := repo.List(ctx, userA)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, "新しい", list[0].Title, "更新が新しい順")
	assert.Equal(t, "古い", list[1].Title)
	assert.Nil(t, list[0].Data, "一覧に曲データは含めない")
}

// 14 の 8.2：持ち主の確認は SQL の WHERE に入れてある。他人の曲は読めず、変えられず、消せない
func TestSongRepository_OtherUserCannotTouch(t *testing.T) {
	_, repo := openSongDB(t)
	ctx := context.Background()
	require.NoError(t, repo.Create(ctx, newSong(songID(1), userA, "A の曲")))

	got, err := repo.Find(ctx, songID(1), userB)
	require.NoError(t, err)
	assert.Nil(t, got, "他人の曲は見つからない")

	_, _, ok, err := repo.SaveData(ctx, songID(1), userB, []byte(`{"hacked":true}`), 1)
	require.NoError(t, err)
	assert.False(t, ok, "他人の曲は保存できない")

	stolen := newSong(songID(1), userB, "のっとり")
	ok, err = repo.UpdateMeta(ctx, stolen)
	require.NoError(t, err)
	assert.False(t, ok, "他人の曲は変えられない")

	ok, err = repo.Delete(ctx, songID(1), userB)
	require.NoError(t, err)
	assert.False(t, ok, "他人の曲は消せない")

	// A の曲は無傷
	got, err = repo.Find(ctx, songID(1), userA)
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, "A の曲", got.Title)
	assert.JSONEq(t, songData, string(got.Data))
	listB, err := repo.List(ctx, userB)
	require.NoError(t, err)
	assert.Empty(t, listB)
}

// 03 の 4.2：ユーザーの行をロックして数えるので、同時に作っても上限を超えない
func TestSongRepository_LimitIsSafeUnderConcurrency(t *testing.T) {
	db, repo := openSongDB(t)
	tx := persistence.NewTransactor(db)
	const limit = 3
	var wg sync.WaitGroup
	var mu sync.Mutex
	created := 0
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_ = tx.WithinTx(context.Background(), func(ctx context.Context) error {
				n, err := repo.CountForUpdate(ctx, userA)
				if err != nil || n >= limit {
					return err
				}
				if err := repo.Create(ctx, newSong(songID(10+i), userA, "同時")); err != nil {
					return err
				}
				mu.Lock()
				created++
				mu.Unlock()
				return nil
			})
		}(i)
	}
	wg.Wait()
	assert.Equal(t, limit, created)
	list, err := repo.List(context.Background(), userA)
	require.NoError(t, err)
	assert.Len(t, list, limit)
}

// 同じ更新番号で 2 つ同時に保存すると、1 つだけ成功する（03 の 4.2）
func TestSongRepository_SaveDataConcurrentSameRevision(t *testing.T) {
	_, repo := openSongDB(t)
	ctx := context.Background()
	require.NoError(t, repo.Create(ctx, newSong(songID(1), userA, "競合")))

	const workers = 6
	var wg sync.WaitGroup
	var mu sync.Mutex
	succeeded := 0
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, ok, err := repo.SaveData(ctx, songID(1), userA, []byte(songData), 1)
			assert.NoError(t, err)
			if ok {
				mu.Lock()
				succeeded++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	assert.Equal(t, 1, succeeded)
	got, err := repo.Find(ctx, songID(1), userA)
	require.NoError(t, err)
	assert.Equal(t, 2, got.Revision, "番号は 1 回だけ増える")
}

// FindForUpdate は行をロックする：ほかのトランザクションの FindForUpdate は、終わるまで待たされる
func TestSongRepository_FindForUpdateLocks(t *testing.T) {
	db, repo := openSongDB(t)
	tx := persistence.NewTransactor(db)
	ctx := context.Background()
	require.NoError(t, repo.Create(ctx, newSong(songID(1), userA, "ロック")))

	locked := make(chan struct{})
	release := make(chan struct{})
	first := make(chan error, 1)
	go func() {
		first <- tx.WithinTx(ctx, func(ctx context.Context) error {
			if _, err := repo.FindForUpdate(ctx, songID(1), userA); err != nil {
				return err
			}
			close(locked)
			<-release
			return nil
		})
	}()
	<-locked

	secondDone := make(chan struct{})
	go func() {
		defer close(secondDone)
		_ = tx.WithinTx(ctx, func(ctx context.Context) error {
			_, err := repo.FindForUpdate(ctx, songID(1), userA)
			return err
		})
	}()
	select {
	case <-secondDone:
		t.Fatal("ロック中なのに 2 つめが先に進んだ")
	case <-time.After(300 * time.Millisecond):
	}
	close(release)
	require.NoError(t, <-first)
	select {
	case <-secondDone:
	case <-time.After(5 * time.Second):
		t.Fatal("ロックが外れても 2 つめが進まない")
	}

	// 他人の曲はロックの対象にもならない（見つからない）
	got, err := repo.FindForUpdate(ctx, songID(1), userB)
	require.NoError(t, err)
	assert.Nil(t, got)
}
