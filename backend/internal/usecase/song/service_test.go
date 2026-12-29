package song_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	songuc "github.com/fujimon-0511/daw-app/backend/internal/usecase/song"
)

const (
	alice = "user-alice"
	bob   = "user-bob"
	terms = "1.0"
)

const validData = `{"schemaVersion":1,"tempo":120,"key":{"tonic":"C","mode":"major"},"timeSignature":{"numerator":4,"denominator":4},"bars":8,
"tracks":[{"part":"melody","instrument":"lead","volume":0.8,"muted":false,"notes":[]},
{"part":"chord","instrument":"pad","volume":0.6,"muted":false,"notes":[]},
{"part":"bass","instrument":"bass","volume":0.8,"muted":false,"notes":[]},
{"part":"drums","instrument":"drumkit","volume":0.8,"muted":false,"notes":[]}]}`

type env struct {
	svc   *songuc.Service
	songs *fakeSongs
	users *fakeUsers
	now   time.Time
}

func newEnv(t *testing.T, max int) *env {
	t.Helper()
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	verifiedAt := now.Add(-time.Hour)
	agreed := terms
	old := "0.9"
	e := &env{songs: newFakeSongs(), now: now}
	e.users = &fakeUsers{byID: map[string]*user.User{
		alice:        {ID: alice, TermsVersion: &agreed, TermsAgreedAt: &now, EmailVerifiedAt: &verifiedAt},
		bob:          {ID: bob, TermsVersion: &agreed, TermsAgreedAt: &now, EmailVerifiedAt: &verifiedAt},
		"unverified": {ID: "unverified", TermsVersion: &agreed, TermsAgreedAt: &now},
		"oldterms":   {ID: "oldterms", TermsVersion: &old, TermsAgreedAt: &now},
	}}
	seq := 0
	e.svc = songuc.NewService(songuc.Deps{
		Users: e.users, Songs: e.songs, Tx: fakeTx{},
		Now:   func() time.Time { return now },
		NewID: func() string { seq++; return fmt.Sprintf("song-%03d", seq) },
	}, songuc.Config{TermsVersion: terms, MaxSongsPerUser: max})
	return e
}

func (e *env) create(t *testing.T, userID string) *song.Song {
	t.Helper()
	s, err := e.svc.Create(context.Background(), userID, "曲", []byte(validData))
	require.NoError(t, err)
	return s
}

func wantCode(t *testing.T, err error, code string, kind apperror.Kind) *apperror.Error {
	t.Helper()
	ae, ok := apperror.As(err)
	require.True(t, ok, "apperror のはず: %v", err)
	assert.Equal(t, code, ae.Code)
	assert.Equal(t, kind, ae.Kind)
	return ae
}

// ---- 作成・読み込み・保存・削除 ----

func TestCreateAndGet(t *testing.T) {
	e := newEnv(t, 50)
	s, err := e.svc.Create(context.Background(), alice, "  はじめての曲 ", []byte(validData))
	require.NoError(t, err)
	assert.Equal(t, "song-001", s.ID)
	assert.Equal(t, alice, s.UserID)
	assert.Equal(t, "はじめての曲", s.Title, "前後の空白は取る")
	assert.Equal(t, 1, s.Revision)
	assert.False(t, s.IsPublic)

	got, err := e.svc.Get(context.Background(), alice, s.ID)
	require.NoError(t, err)
	assert.JSONEq(t, validData, string(got.Data))
}

func TestCreate_Errors(t *testing.T) {
	e := newEnv(t, 2)
	ctx := context.Background()

	_, err := e.svc.Create(ctx, alice, "", []byte(validData))
	wantCode(t, err, apperror.CodeValidation, apperror.KindInvalid)

	_, err = e.svc.Create(ctx, alice, "曲", []byte(`{}`))
	wantCode(t, err, apperror.CodeValidation, apperror.KindInvalid)

	e.create(t, alice)
	e.create(t, alice)
	_, err = e.svc.Create(ctx, alice, "3 曲目", []byte(validData))
	wantCode(t, err, song.CodeLimitExceeded, apperror.KindInvalid)

	// 数えるのは本人の曲だけ。ほかの人は作れる
	_, err = e.svc.Create(ctx, bob, "ボブの曲", []byte(validData))
	require.NoError(t, err)
}

func TestList_OnlyOwn(t *testing.T) {
	e := newEnv(t, 50)
	mine := e.create(t, alice)
	e.create(t, bob)

	res, err := e.svc.List(context.Background(), alice)
	require.NoError(t, err)
	require.Len(t, res.Songs, 1)
	assert.Equal(t, mine.ID, res.Songs[0].ID)
	assert.Nil(t, res.Songs[0].Data, "一覧に曲データは含めない")
	assert.Equal(t, 50, res.MaxSongs)
}

func TestSaveData(t *testing.T) {
	e := newEnv(t, 50)
	s := e.create(t, alice)
	ctx := context.Background()

	res, err := e.svc.SaveData(ctx, alice, s.ID, []byte(validData), 1)
	require.NoError(t, err)
	assert.Equal(t, 2, res.Revision)
	assert.False(t, res.UpdatedAt.IsZero())

	// 古い更新番号で保存すると 409。今の番号を details で教える
	_, err = e.svc.SaveData(ctx, alice, s.ID, []byte(validData), 1)
	ae := wantCode(t, err, song.CodeConflict, apperror.KindConflict)
	assert.Equal(t, []apperror.Detail{{Field: "revision", Reason: "2"}}, ae.Details)

	// 曲データが正しくなければ保存しない
	_, err = e.svc.SaveData(ctx, alice, s.ID, []byte(`{"x":1}`), 2)
	wantCode(t, err, apperror.CodeValidation, apperror.KindInvalid)
}

func TestUpdateMeta(t *testing.T) {
	e := newEnv(t, 50)
	s := e.create(t, alice)
	ctx := context.Background()

	title, desc, pub := "新しい曲名", "説明です", true
	got, err := e.svc.UpdateMeta(ctx, alice, s.ID, songuc.MetaInput{Title: &title, Description: &desc, IsPublic: &pub})
	require.NoError(t, err)
	assert.Equal(t, "新しい曲名", got.Title)
	assert.True(t, got.IsPublic)
	require.NotNil(t, got.PublishedAt)
	assert.Equal(t, e.now, *got.PublishedAt, "公開にしたら published_at を入れる")
	assert.Equal(t, 1, got.Revision, "曲名などの変更では更新番号を増やさない")

	// 公開のまま別の項目を変えても、公開日時は変わらない
	title2 := "もう一度"
	got, err = e.svc.UpdateMeta(ctx, alice, s.ID, songuc.MetaInput{Title: &title2})
	require.NoError(t, err)
	assert.Equal(t, e.now, *got.PublishedAt)

	// 非公開に戻したら NULL
	off := false
	got, err = e.svc.UpdateMeta(ctx, alice, s.ID, songuc.MetaInput{IsPublic: &off})
	require.NoError(t, err)
	assert.False(t, got.IsPublic)
	assert.Nil(t, got.PublishedAt)

	// 何も変えない・長すぎる曲名は 400
	_, err = e.svc.UpdateMeta(ctx, alice, s.ID, songuc.MetaInput{})
	wantCode(t, err, apperror.CodeValidation, apperror.KindInvalid)
	empty := ""
	_, err = e.svc.UpdateMeta(ctx, alice, s.ID, songuc.MetaInput{Title: &empty})
	wantCode(t, err, apperror.CodeValidation, apperror.KindInvalid)
}

func TestUpdateMeta_PublishNeedsVerifiedEmail(t *testing.T) {
	e := newEnv(t, 50)
	s, err := e.svc.Create(context.Background(), "unverified", "曲", []byte(validData))
	require.NoError(t, err)
	on := true
	_, err = e.svc.UpdateMeta(context.Background(), "unverified", s.ID, songuc.MetaInput{IsPublic: &on})
	wantCode(t, err, user.CodeEmailNotVerified, apperror.KindForbidden)

	// 曲名の変更や非公開のままの操作はできる
	title := "変更"
	_, err = e.svc.UpdateMeta(context.Background(), "unverified", s.ID, songuc.MetaInput{Title: &title})
	require.NoError(t, err)
}

func TestDelete(t *testing.T) {
	e := newEnv(t, 50)
	s := e.create(t, alice)
	require.NoError(t, e.svc.Delete(context.Background(), alice, s.ID))
	_, err := e.svc.Get(context.Background(), alice, s.ID)
	wantCode(t, err, song.CodeNotFound, apperror.KindNotFound)
}

// ---- 14 の 8.1：規約の同意 ----

func TestTermsNotAgreed(t *testing.T) {
	e := newEnv(t, 50)
	ctx := context.Background()
	_, err := e.svc.List(ctx, "oldterms")
	wantCode(t, err, user.CodeTermsNotAgreed, apperror.KindForbidden)
	_, err = e.svc.Create(ctx, "oldterms", "曲", []byte(validData))
	wantCode(t, err, user.CodeTermsNotAgreed, apperror.KindForbidden)
	_, err = e.svc.Get(ctx, "oldterms", "x")
	wantCode(t, err, user.CodeTermsNotAgreed, apperror.KindForbidden)
	err = e.svc.Delete(ctx, "oldterms", "x")
	wantCode(t, err, user.CodeTermsNotAgreed, apperror.KindForbidden)
}

// ---- 14 の 8.2：持ち主でない人が触ると断る（404。曲があることも教えない） ----

func TestNotOwner_AllOperationsReturnNotFound(t *testing.T) {
	e := newEnv(t, 50)
	ctx := context.Background()
	s := e.create(t, alice)
	title, on := "のっとり", true

	ops := map[string]func() error{
		"読む": func() error { _, err := e.svc.Get(ctx, bob, s.ID); return err },
		"保存": func() error { _, err := e.svc.SaveData(ctx, bob, s.ID, []byte(validData), 1); return err },
		"曲名の変更": func() error {
			_, err := e.svc.UpdateMeta(ctx, bob, s.ID, songuc.MetaInput{Title: &title})
			return err
		},
		"公開": func() error {
			_, err := e.svc.UpdateMeta(ctx, bob, s.ID, songuc.MetaInput{IsPublic: &on})
			return err
		},
		"消す": func() error { return e.svc.Delete(ctx, bob, s.ID) },
	}
	for name, op := range ops {
		t.Run(name, func(t *testing.T) {
			wantCode(t, op(), song.CodeNotFound, apperror.KindNotFound)
		})
	}
	// 無い曲と同じ返事（他人の曲があることを教えない）
	_, err := e.svc.Get(ctx, bob, "no-such-song")
	wantCode(t, err, song.CodeNotFound, apperror.KindNotFound)

	// 何も変わっていない
	got, err := e.svc.Get(ctx, alice, s.ID)
	require.NoError(t, err)
	assert.Equal(t, "曲", got.Title)
	assert.Equal(t, 1, got.Revision)
	assert.False(t, got.IsPublic)
}
