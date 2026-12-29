package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/openapi"
	songuc "github.com/fujimon-0511/daw-app/backend/internal/usecase/song"
)

// SongService は、ハンドラーが使う曲の usecase（テストでは偽物を入れる）。
type SongService interface {
	List(ctx context.Context, userID string) (*songuc.ListResult, error)
	Create(ctx context.Context, userID, title string, data []byte) (*song.Song, error)
	Get(ctx context.Context, userID, id string) (*song.Song, error)
	SaveData(ctx context.Context, userID, id string, data []byte, revision int) (*songuc.SaveResult, error)
	UpdateMeta(ctx context.Context, userID, id string, in songuc.MetaInput) (*song.Song, error)
	Delete(ctx context.Context, userID, id string) error
}

// Songs は曲のハンドラー（A-19〜A-24）。持ち主はアクセストークンから決め、リクエストの本文・URL からは受け取らない。
type Songs struct{ svc SongService }

// NewSongs は Songs を作る。
func NewSongs(svc SongService) *Songs { return &Songs{svc: svc} }

// 曲データを受け取る・返すときは、中身を触らない（json.RawMessage）。
type songResponse struct {
	ID          string          `json:"id"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	IsPublic    bool            `json:"isPublic"`
	PublishedAt *time.Time      `json:"publishedAt"`
	Revision    int             `json:"revision"`
	Data        json.RawMessage `json:"data"`
	CreatedAt   time.Time       `json:"createdAt"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

func toSongSummary(s *song.Song) openapi.SongSummary {
	return openapi.SongSummary{
		Id: uuid.MustParse(s.ID), Title: s.Title, Description: s.Description, IsPublic: s.IsPublic,
		PublishedAt: s.PublishedAt, Revision: s.Revision, CreatedAt: s.CreatedAt, UpdatedAt: s.UpdatedAt,
	}
}

func toSongResponse(s *song.Song) songResponse {
	return songResponse{
		ID: s.ID, Title: s.Title, Description: s.Description, IsPublic: s.IsPublic, PublishedAt: s.PublishedAt,
		Revision: s.Revision, Data: s.Data, CreatedAt: s.CreatedAt, UpdatedAt: s.UpdatedAt,
	}
}

// songID は URL の {id} を取り出す。UUID の形でなければ、DB に聞かず 404 SONG_NOT_FOUND にする。
func songID(c *echo.Context) (string, error) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return "", apperror.NotFound(song.CodeNotFound)
	}
	return id.String(), nil
}

// List は A-19：自分の曲の一覧と、曲数の上限。
func (h *Songs) List(c *echo.Context) error {
	res, err := h.svc.List(c.Request().Context(), middleware.UserID(c))
	if err != nil {
		return err
	}
	items := make([]openapi.SongSummary, 0, len(res.Songs))
	for _, s := range res.Songs {
		items = append(items, toSongSummary(s))
	}
	return c.JSON(http.StatusOK, openapi.SongList{Songs: items, MaxSongs: res.MaxSongs})
}

type createRequest struct {
	Title string          `json:"title"`
	Data  json.RawMessage `json:"data"`
}

// Create は A-20：曲を作る。
func (h *Songs) Create(c *echo.Context) error {
	var req createRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	if len(req.Data) == 0 {
		return apperror.Validation(apperror.Detail{Field: "data", Reason: apperror.ReasonRequired})
	}
	s, err := h.svc.Create(c.Request().Context(), middleware.UserID(c), req.Title, req.Data)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusCreated, toSongResponse(s))
}

// Get は A-21：曲を 1 つ読む。
func (h *Songs) Get(c *echo.Context) error {
	id, err := songID(c)
	if err != nil {
		return err
	}
	s, err := h.svc.Get(c.Request().Context(), middleware.UserID(c), id)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, toSongResponse(s))
}

type saveRequest struct {
	Data     json.RawMessage `json:"data"`
	Revision int             `json:"revision"`
}

// SaveData は A-22：曲データを保存する。返すのは新しい更新番号と更新日時だけ。
func (h *Songs) SaveData(c *echo.Context) error {
	id, err := songID(c)
	if err != nil {
		return err
	}
	var req saveRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	if len(req.Data) == 0 {
		return apperror.Validation(apperror.Detail{Field: "data", Reason: apperror.ReasonRequired})
	}
	if req.Revision < 1 {
		return apperror.Validation(apperror.Detail{Field: "revision", Reason: apperror.ReasonRequired})
	}
	res, err := h.svc.SaveData(c.Request().Context(), middleware.UserID(c), id, req.Data, req.Revision)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, openapi.SaveSongDataResponse{Revision: res.Revision, UpdatedAt: res.UpdatedAt})
}

// UpdateMeta は A-23：曲名・説明・公開／非公開を変える。
func (h *Songs) UpdateMeta(c *echo.Context) error {
	id, err := songID(c)
	if err != nil {
		return err
	}
	var req openapi.UpdateSongRequest
	if err := bindJSON(c, &req); err != nil {
		return err
	}
	s, err := h.svc.UpdateMeta(c.Request().Context(), middleware.UserID(c), id,
		songuc.MetaInput{Title: req.Title, Description: req.Description, IsPublic: req.IsPublic})
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, toSongSummary(s))
}

// Delete は A-24：曲を消す。
func (h *Songs) Delete(c *echo.Context) error {
	id, err := songID(c)
	if err != nil {
		return err
	}
	if err := h.svc.Delete(c.Request().Context(), middleware.UserID(c), id); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}
