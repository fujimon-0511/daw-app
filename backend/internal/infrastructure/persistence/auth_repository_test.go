package persistence_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence/testdb"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

func openAuthDB(t *testing.T) *persistence.DB {
	t.Helper()
	db := testdb.Open(t, "auth")
	testdb.Truncate(t, db, "users", "rate_limits")
	return db
}

func newUser(id, email string) *user.User {
	hash := "$2a$04$abcdefghijklmnopqrstuuabcdefghijklmnopqrstuvwxyz01234"
	version := "1.0"
	agreed := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	return &user.User{ID: id, Email: email, PasswordHash: &hash, DisplayName: "テスト", TermsVersion: &version, TermsAgreedAt: &agreed}
}

const (
	userA = "0193f6a2-0000-7000-8000-00000000000a"
	userB = "0193f6a2-0000-7000-8000-00000000000b"
)

func TestUserRepository(t *testing.T) {
	db := openAuthDB(t)
	repo := persistence.NewUserRepository(db)
	ctx := context.Background()

	got, err := repo.FindByEmail(ctx, "user@example.com")
	require.NoError(t, err)
	assert.Nil(t, got, "無ければ nil")

	require.NoError(t, repo.Create(ctx, newUser(userA, "user@example.com")))
	// 同じアドレスは 2 つ作れない
	err = repo.Create(ctx, newUser(userB, "user@example.com"))
	assert.True(t, errors.Is(err, port.ErrDuplicate))

	got, err = repo.FindByEmail(ctx, "user@example.com")
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, userA, got.ID)
	assert.Equal(t, "テスト", got.DisplayName)
	assert.Equal(t, "1.0", *got.TermsVersion)
	assert.Nil(t, got.EmailVerifiedAt)
	assert.False(t, got.CreatedAt.IsZero())

	got, err = repo.FindByID(ctx, userA)
	require.NoError(t, err)
	require.NotNil(t, got)

	require.NoError(t, repo.UpdateDisplayName(ctx, userA, "新しい名前"))
	got, _ = repo.FindByID(ctx, userA)
	assert.Equal(t, "新しい名前", got.DisplayName)

	// 規約への同意（A-15）：版と日時を記録する
	agreedAt := time.Date(2026, 12, 30, 1, 2, 3, 0, time.UTC)
	require.NoError(t, repo.UpdateTermsAgreement(ctx, userA, "2.0", agreedAt))
	got, _ = repo.FindByID(ctx, userA)
	require.NotNil(t, got.TermsVersion)
	assert.Equal(t, "2.0", *got.TermsVersion)
	require.NotNil(t, got.TermsAgreedAt)
	assert.True(t, got.TermsAgreedAt.Equal(agreedAt))
	assert.Error(t, repo.UpdateTermsAgreement(ctx, "0193f6a2-0000-7000-8000-00000000dead", "2.0", agreedAt))

	// 曲を数え、ユーザーを消す（トランザクションの中で）
	require.NoError(t, db.Gorm().Exec(`INSERT INTO songs (id, user_id, title, data) VALUES ('0193f6a2-0000-7000-8000-0000000000c1', ?, '曲', '{}')`, userA).Error)
	tx := persistence.NewTransactor(db)
	require.NoError(t, tx.WithinTx(ctx, func(ctx context.Context) error {
		locked, err := repo.LockByEmail(ctx, "user@example.com")
		require.NoError(t, err)
		require.NotNil(t, locked)
		n, err := repo.CountSongs(ctx, userA)
		require.NoError(t, err)
		assert.EqualValues(t, 1, n)
		return repo.Delete(ctx, userA)
	}))
	got, _ = repo.FindByID(ctx, userA)
	assert.Nil(t, got)
}

// トランザクションの中でエラーを返すと、全部取り消す
func TestTransactor_Rollback(t *testing.T) {
	db := openAuthDB(t)
	repo := persistence.NewUserRepository(db)
	tx := persistence.NewTransactor(db)
	ctx := context.Background()

	err := tx.WithinTx(ctx, func(ctx context.Context) error {
		require.NoError(t, repo.Create(ctx, newUser(userA, "user@example.com")))
		return errors.New("途中で失敗")
	})
	require.Error(t, err)

	got, err := repo.FindByEmail(ctx, "user@example.com")
	require.NoError(t, err)
	assert.Nil(t, got, "作ったユーザーは取り消される")
}

func TestRefreshTokenRepository(t *testing.T) {
	db := openAuthDB(t)
	users := persistence.NewUserRepository(db)
	repo := persistence.NewRefreshTokenRepository(db)
	ctx := context.Background()
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	require.NoError(t, users.Create(ctx, newUser(userA, "a@example.com")))
	require.NoError(t, users.Create(ctx, newUser(userB, "b@example.com")))

	family := "0193f6a2-0000-7000-8000-0000000000f1"
	tok := port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000d1", UserID: userA, TokenHash: strings.Repeat("a", 64), FamilyID: family, ExpiresAt: now.Add(30 * 24 * time.Hour)}
	require.NoError(t, repo.Create(ctx, tok))

	got, err := repo.FindByHash(ctx, strings.Repeat("a", 64))
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, family, got.FamilyID)
	assert.True(t, got.ExpiresAt.Equal(tok.ExpiresAt))
	assert.Nil(t, got.UsedAt)

	none, err := repo.FindByHash(ctx, strings.Repeat("z", 64))
	require.NoError(t, err)
	assert.Nil(t, none)

	// 使用済みにできるのは 1 回だけ（同時に 2 つ来ても、片方だけが取り替えられる）
	ok, err := repo.MarkUsed(ctx, tok.ID, now)
	require.NoError(t, err)
	assert.True(t, ok)
	ok, err = repo.MarkUsed(ctx, tok.ID, now)
	require.NoError(t, err)
	assert.False(t, ok)
	got, _ = repo.FindByHash(ctx, strings.Repeat("a", 64))
	require.NotNil(t, got.UsedAt)

	// 期限切れの行を消す（そのユーザーの分だけ）
	expiredA := port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000d2", UserID: userA, TokenHash: strings.Repeat("b", 64), FamilyID: family, ExpiresAt: now.Add(-time.Second)}
	expiredB := port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000d3", UserID: userB, TokenHash: strings.Repeat("c", 64), FamilyID: "0193f6a2-0000-7000-8000-0000000000f2", ExpiresAt: now.Add(-time.Second)}
	require.NoError(t, repo.Create(ctx, expiredA))
	require.NoError(t, repo.Create(ctx, expiredB))
	require.NoError(t, repo.DeleteExpired(ctx, userA, now))
	gone, _ := repo.FindByHash(ctx, strings.Repeat("b", 64))
	assert.Nil(t, gone)
	kept, _ := repo.FindByHash(ctx, strings.Repeat("c", 64))
	assert.NotNil(t, kept, "ほかの人の行は消さない")

	// 家族ごと消す。ほかの人の家族の番号を指定しても消えない
	require.NoError(t, repo.DeleteFamily(ctx, userB, family))
	still, _ := repo.FindByHash(ctx, strings.Repeat("a", 64))
	assert.NotNil(t, still, "持ち主が違えば消さない")
	require.NoError(t, repo.DeleteFamily(ctx, userA, family))
	gone, _ = repo.FindByHash(ctx, strings.Repeat("a", 64))
	assert.Nil(t, gone)
}

// Google の番号で探せる。同じ番号の人は 2 人作れない（#60）
func TestUserRepository_FindByGoogleSub(t *testing.T) {
	db := openAuthDB(t)
	repo := persistence.NewUserRepository(db)
	ctx := context.Background()
	sub := "google-sub-1"
	now := time.Now().UTC()
	u := &user.User{ID: userA, Email: "taro@example.com", GoogleSub: &sub, DisplayName: "太郎", EmailVerifiedAt: &now}

	got, err := repo.FindByGoogleSub(ctx, sub)
	require.NoError(t, err)
	assert.Nil(t, got)

	require.NoError(t, repo.Create(ctx, u), "規約に同意する前でも作れる")
	got, err = repo.FindByGoogleSub(ctx, sub)
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, userA, got.ID)
	assert.Nil(t, got.TermsVersion)

	err = repo.Create(ctx, &user.User{ID: userB, Email: "other@example.com", GoogleSub: &sub, DisplayName: "別"})
	assert.True(t, errors.Is(err, port.ErrDuplicate))
}
