package persistence_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// メール確認・再設定（#61）で足した読み書きのテスト（本物の PostgreSQL）。

func TestEmailTokenRepository(t *testing.T) {
	db := openAuthDB(t)
	users := persistence.NewUserRepository(db)
	repo := persistence.NewEmailTokenRepository(db)
	ctx := context.Background()
	require.NoError(t, users.Create(ctx, newUser(userA, "user@example.com")))

	expires := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	tok := port.EmailToken{
		ID:        "0193f6a2-0000-7000-8000-0000000000e1",
		UserID:    userA,
		Purpose:   port.EmailPurposeVerify,
		TokenHash: strings.Repeat("a", 64),
		ExpiresAt: expires,
	}
	require.NoError(t, repo.Create(ctx, tok))
	// 同じハッシュは 2 つ作れない
	dup := tok
	dup.ID = "0193f6a2-0000-7000-8000-0000000000e2"
	assert.True(t, errors.Is(repo.Create(ctx, dup), port.ErrDuplicate))

	got, err := repo.FindByHash(ctx, strings.Repeat("a", 64))
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, tok.ID, got.ID)
	assert.Equal(t, port.EmailPurposeVerify, got.Purpose)
	assert.True(t, got.ExpiresAt.Equal(expires))
	assert.Nil(t, got.UsedAt)

	missing, err := repo.FindByHash(ctx, strings.Repeat("f", 64))
	require.NoError(t, err)
	assert.Nil(t, missing)

	// 使用済みにできるのは 1 回だけ
	ok, err := repo.MarkUsed(ctx, tok.ID, expires.Add(-time.Hour))
	require.NoError(t, err)
	assert.True(t, ok)
	ok, err = repo.MarkUsed(ctx, tok.ID, expires.Add(-time.Hour))
	require.NoError(t, err)
	assert.False(t, ok)

	// DeleteUnused は、その目的の未使用のものだけを消す
	unused := port.EmailToken{ID: "0193f6a2-0000-7000-8000-0000000000e3", UserID: userA, Purpose: port.EmailPurposeVerify, TokenHash: strings.Repeat("b", 64), ExpiresAt: expires}
	reset := port.EmailToken{ID: "0193f6a2-0000-7000-8000-0000000000e4", UserID: userA, Purpose: port.EmailPurposeReset, TokenHash: strings.Repeat("c", 64), ExpiresAt: expires}
	require.NoError(t, repo.Create(ctx, unused))
	require.NoError(t, repo.Create(ctx, reset))
	require.NoError(t, repo.DeleteUnused(ctx, userA, port.EmailPurposeVerify))
	got, _ = repo.FindByHash(ctx, strings.Repeat("b", 64))
	assert.Nil(t, got, "未使用の確認のトークンは消える")
	got, _ = repo.FindByHash(ctx, strings.Repeat("a", 64))
	assert.NotNil(t, got, "使用済みは残る")
	got, _ = repo.FindByHash(ctx, strings.Repeat("c", 64))
	assert.NotNil(t, got, "ほかの目的は残る")
}

func TestUserRepository_EmailVerifiedAndPassword(t *testing.T) {
	db := openAuthDB(t)
	users := persistence.NewUserRepository(db)
	ctx := context.Background()
	require.NoError(t, users.Create(ctx, newUser(userA, "user@example.com")))

	at := time.Date(2026, 12, 30, 1, 2, 3, 0, time.UTC)
	require.NoError(t, users.MarkEmailVerified(ctx, userA, at))
	got, _ := users.FindByID(ctx, userA)
	require.NotNil(t, got.EmailVerifiedAt)
	assert.True(t, got.EmailVerifiedAt.Equal(at))
	// 確認済みなら日時は変えない
	require.NoError(t, users.MarkEmailVerified(ctx, userA, at.Add(time.Hour)))
	got, _ = users.FindByID(ctx, userA)
	assert.True(t, got.EmailVerifiedAt.Equal(at))

	newHash := "$2a$04$zyxwvutsrqponmlkjihgfeuzyxwvutsrqponmlkjihgfedcba98765"
	require.NoError(t, users.UpdatePasswordHash(ctx, userA, newHash))
	got, _ = users.FindByID(ctx, userA)
	assert.Equal(t, newHash, *got.PasswordHash)

	missing := "0193f6a2-0000-7000-8000-00000000dead"
	assert.Error(t, users.MarkEmailVerified(ctx, missing, at))
	assert.Error(t, users.UpdatePasswordHash(ctx, missing, newHash))
}

func TestRefreshTokenRepository_DeleteAllForUser(t *testing.T) {
	db := openAuthDB(t)
	users := persistence.NewUserRepository(db)
	tokens := persistence.NewRefreshTokenRepository(db)
	ctx := context.Background()
	require.NoError(t, users.Create(ctx, newUser(userA, "a@example.com")))
	require.NoError(t, users.Create(ctx, newUser(userB, "b@example.com")))
	expires := time.Now().Add(time.Hour)
	require.NoError(t, tokens.Create(ctx, port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000f1", UserID: userA, TokenHash: strings.Repeat("1", 64), FamilyID: "0193f6a2-0000-7000-8000-0000000000f9", ExpiresAt: expires}))
	require.NoError(t, tokens.Create(ctx, port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000f2", UserID: userA, TokenHash: strings.Repeat("2", 64), FamilyID: "0193f6a2-0000-7000-8000-0000000000f8", ExpiresAt: expires}))
	require.NoError(t, tokens.Create(ctx, port.RefreshToken{ID: "0193f6a2-0000-7000-8000-0000000000f3", UserID: userB, TokenHash: strings.Repeat("3", 64), FamilyID: "0193f6a2-0000-7000-8000-0000000000f7", ExpiresAt: expires}))

	require.NoError(t, tokens.DeleteAllForUser(ctx, userA))

	for _, h := range []string{"1", "2"} {
		got, err := tokens.FindByHash(ctx, strings.Repeat(h, 64))
		require.NoError(t, err)
		assert.Nil(t, got)
	}
	got, _ := tokens.FindByHash(ctx, strings.Repeat("3", 64))
	assert.NotNil(t, got, "ほかの人のものは残す")
}
