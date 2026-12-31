// Package router は、ミドルウェアとハンドラーを Echo に登録する。
package router

import (
	"log/slog"
	"time"

	"github.com/labstack/echo/v5"
	echomw "github.com/labstack/echo/v5/middleware"

	"github.com/fujimon-0511/daw-app/backend/internal/interface/handler"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// Deps は、ハンドラーが使う部品と設定。cmd/api で本物を、テストでは偽物を入れる。
type Deps struct {
	DB             port.HealthChecker  // health/db で DB につながるかを確かめる
	GeneralLimiter port.GeneralLimiter // 一般の API のレート制限（メモリ。13 の 7.2）

	Auth           handler.AuthService       // 登録・ログイン・ログアウト・自分の情報（usecase/auth）
	Songs          handler.SongService       // 曲の作成・一覧・保存・削除（usecase/song。持ち主の確認もここ）
	AccessVerifier middleware.AccessVerifier // アクセストークンを確かめる（infrastructure/auth の JWT）
	CookieSecure   bool                      // 本番は true（Cookie に Secure と __Host- などを付ける。14 の 3.2）

	ProxySecrets []string // Next.js との合言葉（新旧。13 の 4.1）
	AppOrigin    string   // 画面の URL（Origin の確認に使う）
}

// New は API の Echo を作る。
func New(logger *slog.Logger, deps Deps) *echo.Echo {
	if deps.GeneralLimiter == nil {
		panic("router: GeneralLimiter がありません（レート制限なしでは動かさない）")
	}
	e := echo.New()
	e.Logger = logger
	e.HTTPErrorHandler = httperr.NewErrorHandler(logger)

	// ミドルウェアの順番は 13 の 4.3 のとおり。
	// 8 番（ログイン）は、一般のレート制限でユーザーごとに数えられるよう、確かめるだけを 7 番より前に行い、
	// 止める（RequireLogin）のはログインが要る API ごとに付ける。9 番（利用条件）は usecase で確かめる。
	cookies := handler.Cookies{Secure: deps.CookieSecure}
	e.Use(echomw.RecoverWithConfig(middleware.RecoverConfig()))                        // 1. 復旧
	e.Use(middleware.RequestID())                                                      // 2. リクエストID
	e.Use(middleware.SecurityHeaders())                                                //    共通のヘッダー（断った返事にも付ける。13 の 9章）
	e.Use(middleware.AccessLog(logger))                                                // 3. アクセスログ
	e.Use(middleware.ProxySecret(deps.ProxySecrets, logger))                           // 4. 合言葉
	e.Use(middleware.BodyLimit())                                                      // 5. 本文の大きさ
	e.Use(middleware.Origin(deps.AppOrigin))                                           // 6. Origin の確認
	e.Use(middleware.Authenticate(deps.AccessVerifier, cookies.AccessToken, time.Now)) // 8. ログイン（確かめるだけ）
	e.Use(middleware.RateLimit(deps.GeneralLimiter, logger))                           // 7. 一般のレート制限

	v1 := e.Group("/api/v1")
	v1.GET("/health", handler.Health())
	v1.GET("/health/db", handler.HealthDB(deps.DB))

	authH := handler.NewAuth(deps.Auth, cookies)
	v1.POST("/auth/register", authH.Register)
	v1.POST("/auth/login", authH.Login)
	v1.POST("/auth/refresh", authH.Refresh)
	v1.POST("/auth/logout", authH.Logout)
	v1.GET("/auth/google/start", authH.StartGoogle)
	v1.GET("/auth/google/callback", authH.GoogleCallback)
	v1.POST("/auth/email/verify", authH.VerifyEmail)
	v1.POST("/auth/password/forgot", authH.ForgotPassword)
	v1.POST("/auth/password/reset", authH.ResetPassword)

	// ここから下はログインが要る API（14 の 8.1）。ルートごとに RequireLogin を付ける
	// （空のグループに付けると、無い URL まで 401 になり 404 を返せないため）
	requireLogin := middleware.RequireLogin()
	v1.GET("/me", authH.GetMe, requireLogin)
	v1.PATCH("/me", authH.UpdateMe, requireLogin)
	v1.DELETE("/me", authH.DeleteMe, requireLogin)
	v1.POST("/auth/reauth", authH.Reauth, requireLogin)
	v1.POST("/me/terms-agreement", authH.AgreeToTerms, requireLogin)
	v1.POST("/auth/email/verify/resend", authH.ResendVerification, requireLogin)

	// 曲（A-19〜A-24）。持ち主の確認は usecase（14 の 8.2）
	songH := handler.NewSongs(deps.Songs)
	v1.GET("/songs", songH.List, requireLogin)
	v1.POST("/songs", songH.Create, requireLogin)
	v1.GET("/songs/:id", songH.Get, requireLogin)
	v1.PUT("/songs/:id/data", songH.SaveData, requireLogin)
	v1.PATCH("/songs/:id", songH.UpdateMeta, requireLogin)
	v1.DELETE("/songs/:id", songH.Delete, requireLogin)

	return e
}
