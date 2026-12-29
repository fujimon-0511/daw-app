// Package httperr は、エラーを HTTP の返事（13 の 5.1 の形）に変える。
// HTTP の番号を決めるのはこのパッケージだけ（13 の 5.5）。
package httperr

import (
	"log/slog"
	"math"
	"net/http"
	"strconv"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// Body はエラーの返事の本文。
type Body struct {
	Error BodyError `json:"error"`
}

// BodyError は 13 の 5.1 の error の中身。
type BodyError struct {
	Code      string            `json:"code"`
	Message   string            `json:"message"`
	Details   []apperror.Detail `json:"details,omitempty"`
	RequestID string            `json:"requestId"`
}

// kindToStatus は、エラーの種類を HTTP の番号に変える表（13 の 5.2）。
var kindToStatus = map[apperror.Kind]int{
	apperror.KindInternal:        http.StatusInternalServerError,
	apperror.KindInvalid:         http.StatusBadRequest,
	apperror.KindUnauthenticated: http.StatusUnauthorized,
	apperror.KindForbidden:       http.StatusForbidden,
	apperror.KindNotFound:        http.StatusNotFound,
	apperror.KindConflict:        http.StatusConflict,
	apperror.KindTooLarge:        http.StatusRequestEntityTooLarge,
	apperror.KindRateLimited:     http.StatusTooManyRequests,
	apperror.KindUnavailable:     http.StatusServiceUnavailable,
}

// Resolve は、エラーから HTTP の番号と返事の中身を決める。
// apperror でも Echo のエラーでもないものは 500 INTERNAL_ERROR にする（中身は返さない）。
func Resolve(err error) (int, BodyError) {
	if appErr, ok := apperror.As(err); ok {
		status, found := kindToStatus[appErr.Kind]
		if !found {
			status = http.StatusInternalServerError
		}
		return status, BodyError{Code: appErr.Code, Message: appErr.Message, Details: appErr.Details}
	}

	// Echo が自分で返すエラー（URL が無い、本文が大きすぎる など）
	switch echo.StatusCode(err) {
	case http.StatusNotFound, http.StatusMethodNotAllowed:
		// 405 も 404 にそろえる（API があることを教えない。13 の 5.2）
		return http.StatusNotFound, BodyError{Code: apperror.CodeNotFound, Message: "見つかりません"}
	case http.StatusRequestEntityTooLarge:
		return http.StatusRequestEntityTooLarge, BodyError{Code: apperror.CodeRequestTooLarge, Message: "本文が大きすぎます"}
	case http.StatusTooManyRequests:
		return http.StatusTooManyRequests, BodyError{Code: apperror.CodeRateLimited, Message: "回数の制限を超えました"}
	case http.StatusBadRequest:
		return http.StatusBadRequest, BodyError{Code: apperror.CodeValidation, Message: "入力内容を確認してください"}
	}

	return http.StatusInternalServerError, BodyError{Code: apperror.CodeInternal, Message: "予期しないエラーです"}
}

// retryAfterSeconds は、待つ時間を秒（切り上げ、1 秒以上）の文字列にする。
func retryAfterSeconds(err error) string {
	secs := int64(1)
	if appErr, ok := apperror.As(err); ok && appErr.RetryAfter > 0 {
		secs = int64(math.Ceil(appErr.RetryAfter.Seconds()))
	}
	return strconv.FormatInt(max(secs, 1), 10)
}

// NewErrorHandler は Echo の HTTPErrorHandler を作る。
// 500・503 は ERROR でログに出す（4xx はアクセスログだけ。13 の 5.5）。
func NewErrorHandler(logger *slog.Logger) echo.HTTPErrorHandler {
	return func(c *echo.Context, err error) {
		if res, _ := echo.UnwrapResponse(c.Response()); res != nil && res.Committed {
			return
		}

		status, body := Resolve(err)
		body.RequestID = c.Response().Header().Get(echo.HeaderXRequestID)

		if status == http.StatusTooManyRequests {
			c.Response().Header().Set(echo.HeaderRetryAfter, retryAfterSeconds(err))
		}

		if status >= http.StatusInternalServerError {
			logger.Error("request failed",
				slog.String("request_id", body.RequestID),
				slog.String("route", c.Path()),
				slog.String("error_code", body.Code),
				slog.String("error", err.Error()),
			)
		}

		if writeErr := c.JSON(status, Body{Error: body}); writeErr != nil {
			logger.Error("write error response", slog.String("request_id", body.RequestID), slog.String("error", writeErr.Error()))
		}
	}
}
