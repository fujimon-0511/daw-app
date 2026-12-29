package song

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// Config は曲の usecase の設定。
type Config struct {
	TermsVersion    string // 今の利用規約の版（TERMS_VERSION）
	MaxSongsPerUser int    // 1 人の曲数の上限（MAX_SONGS_PER_USER。初期値 50）
}

// Deps は曲の usecase が使う部品（cmd/api で本物を、テストでは偽物を入れる）。
type Deps struct {
	Users port.UserFinder
	Songs port.SongRepository
	Tx    port.Transactor
	Now   func() time.Time // 無ければ time.Now
	NewID func() string    // 無ければ UUIDv7（03 の 1章）
}

// Service は、曲の作成・一覧・読み込み・保存・変更・削除の流れ（11 の A-19〜A-24）。
// どの操作も、規約の同意を確かめ（14 の 8.1）、曲の持ち主がログイン中の本人かを確かめる（14 の 8.2）。
type Service struct {
	d   Deps
	cfg Config
}

// NewService は Service を作る。
func NewService(d Deps, cfg Config) *Service {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.NewID == nil {
		d.NewID = func() string { return uuid.Must(uuid.NewV7()).String() }
	}
	return &Service{d: d, cfg: cfg}
}

// authorize は、ユーザーがいて、今の版の規約に同意していることを確かめる。
func (s *Service) authorize(ctx context.Context, userID string) (*user.User, error) {
	u, err := s.d.Users.FindByID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil {
		return nil, apperror.Unauthenticated(apperror.CodeUnauthenticated)
	}
	if !u.AgreedTo(s.cfg.TermsVersion) {
		return nil, apperror.Forbidden(user.CodeTermsNotAgreed)
	}
	return u, nil
}

// find は、持ち主の曲を 1 つ読む。持ち主が違う・無いときはどちらも 404 SONG_NOT_FOUND（14 の 8.2）。
func (s *Service) find(ctx context.Context, userID, id string) (*song.Song, error) {
	got, err := s.d.Songs.Find(ctx, id, userID)
	if err != nil {
		return nil, fmt.Errorf("曲の読み込み: %w", err)
	}
	if got == nil {
		return nil, apperror.NotFound(song.CodeNotFound)
	}
	return got, nil
}

// ListResult は A-19 の中身。
type ListResult struct {
	Songs    []*song.Song // 曲データは含まない
	MaxSongs int
}

// List は自分の曲の一覧を返す（A-19）。
func (s *Service) List(ctx context.Context, userID string) (*ListResult, error) {
	if _, err := s.authorize(ctx, userID); err != nil {
		return nil, err
	}
	songs, err := s.d.Songs.List(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("曲の一覧: %w", err)
	}
	return &ListResult{Songs: songs, MaxSongs: s.cfg.MaxSongsPerUser}, nil
}

// Create は曲を作る（A-20）。曲データは V-01〜V-09 で確かめ、曲数が上限なら 400 SONG_LIMIT_EXCEEDED。
func (s *Service) Create(ctx context.Context, userID, title string, data []byte) (*song.Song, error) {
	if _, err := s.authorize(ctx, userID); err != nil {
		return nil, err
	}
	title = song.NormalizeTitle(title)
	if err := song.ValidateTitle(title); err != nil {
		return nil, err
	}
	normalized, err := song.ValidateData(data)
	if err != nil {
		return nil, err
	}

	now := s.d.Now().UTC()
	created := &song.Song{
		ID: s.d.NewID(), UserID: userID, Title: title, Data: normalized, Revision: 1,
		CreatedAt: now, UpdatedAt: now,
	}
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		n, err := s.d.Songs.CountForUpdate(ctx, userID)
		if err != nil {
			return fmt.Errorf("曲の数: %w", err)
		}
		if n >= int64(s.cfg.MaxSongsPerUser) {
			return apperror.Invalid(song.CodeLimitExceeded, "曲の数が上限です")
		}
		if err := s.d.Songs.Create(ctx, created); err != nil {
			return fmt.Errorf("曲の作成: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// Get は曲を 1 つ読む（A-21）。
func (s *Service) Get(ctx context.Context, userID, id string) (*song.Song, error) {
	if _, err := s.authorize(ctx, userID); err != nil {
		return nil, err
	}
	return s.find(ctx, userID, id)
}

// SaveResult は A-22 の中身（曲データは返さない）。
type SaveResult struct {
	Revision  int
	UpdatedAt time.Time
}

// SaveData は曲データを保存する（A-22）。更新番号が合わなければ 409 SONG_CONFLICT（details に今の番号）。
func (s *Service) SaveData(ctx context.Context, userID, id string, data []byte, revision int) (*SaveResult, error) {
	if _, err := s.authorize(ctx, userID); err != nil {
		return nil, err
	}
	normalized, err := song.ValidateData(data)
	if err != nil {
		return nil, err
	}
	rev, updatedAt, ok, err := s.d.Songs.SaveData(ctx, id, userID, normalized, revision)
	if err != nil {
		return nil, fmt.Errorf("曲データの保存: %w", err)
	}
	if ok {
		return &SaveResult{Revision: rev, UpdatedAt: updatedAt}, nil
	}
	// 0 件：曲が無い（または他人の曲）か、更新番号が古い。どちらかを調べる
	current, err := s.find(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	conflict := apperror.Conflict(song.CodeConflict)
	conflict.Details = []apperror.Detail{{Field: "revision", Reason: strconv.Itoa(current.Revision)}}
	return nil, conflict
}

// MetaInput は A-23 の入力。送った項目（nil でないもの）だけ変える。
type MetaInput struct {
	Title       *string
	Description *string
	IsPublic    *bool
}

// UpdateMeta は曲名・説明・公開設定を変える（A-23）。更新番号は使わない・増やさない（03 の 4.2）。
// 公開にするにはメール確認が済んでいること。公開にしたとき published_at を入れ、非公開に戻したら消す。
func (s *Service) UpdateMeta(ctx context.Context, userID, id string, in MetaInput) (*song.Song, error) {
	u, err := s.authorize(ctx, userID)
	if err != nil {
		return nil, err
	}
	if in.Title == nil && in.Description == nil && in.IsPublic == nil {
		return nil, apperror.Validation()
	}
	if in.Title != nil {
		t := song.NormalizeTitle(*in.Title)
		in.Title = &t
		if err := song.ValidateTitle(t); err != nil {
			return nil, err
		}
	}
	if in.Description != nil {
		if err := song.ValidateDescription(*in.Description); err != nil {
			return nil, err
		}
	}

	var got *song.Song
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		// 行をロックして読み、書き戻すまで 1 つのトランザクションにする（同時の PATCH で片方の変更が消えないように）
		cur, err := s.d.Songs.FindForUpdate(ctx, id, userID)
		if err != nil {
			return fmt.Errorf("曲の読み込み: %w", err)
		}
		if cur == nil {
			return apperror.NotFound(song.CodeNotFound)
		}
		if in.Title != nil {
			cur.Title = *in.Title
		}
		if in.Description != nil {
			cur.Description = *in.Description
		}
		if in.IsPublic != nil {
			switch {
			case *in.IsPublic && !cur.IsPublic:
				if !u.IsVerified() {
					return apperror.Forbidden(user.CodeEmailNotVerified)
				}
				now := s.d.Now().UTC()
				cur.IsPublic, cur.PublishedAt = true, &now
			case !*in.IsPublic:
				cur.IsPublic, cur.PublishedAt = false, nil
			}
		}
		ok, err := s.d.Songs.UpdateMeta(ctx, cur)
		if err != nil {
			return fmt.Errorf("曲の変更: %w", err)
		}
		if !ok {
			return apperror.NotFound(song.CodeNotFound)
		}
		got = cur
		return nil
	})
	if err != nil {
		return nil, err
	}
	return got, nil
}

// Delete は曲を消す（A-24）。
func (s *Service) Delete(ctx context.Context, userID, id string) error {
	if _, err := s.authorize(ctx, userID); err != nil {
		return err
	}
	ok, err := s.d.Songs.Delete(ctx, id, userID)
	if err != nil {
		return fmt.Errorf("曲の削除: %w", err)
	}
	if !ok {
		return apperror.NotFound(song.CodeNotFound)
	}
	return nil
}
