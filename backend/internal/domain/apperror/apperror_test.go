package apperror

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 理由を足して包んだエラーからでも取り出せる
func TestAs_Wrapped(t *testing.T) {
	err := fmt.Errorf("曲の読み込み: %w", NotFound("SONG_NOT_FOUND"))

	appErr, ok := As(err)

	require.True(t, ok)
	assert.Equal(t, "SONG_NOT_FOUND", appErr.Code)
	assert.Equal(t, KindNotFound, appErr.Kind)
}

// ふつうのエラーからは取り出せない
func TestAs_PlainError(t *testing.T) {
	_, ok := As(fmt.Errorf("DB の接続が切れた"))

	assert.False(t, ok)
}

// 入力チェックのエラーは、項目と理由を持つ
func TestValidation(t *testing.T) {
	err := Validation(Detail{Field: "displayName", Reason: ReasonTooLong})

	assert.Equal(t, CodeValidation, err.Code)
	assert.Equal(t, KindInvalid, err.Kind)
	assert.Equal(t, []Detail{{Field: "displayName", Reason: "TOO_LONG"}}, err.Details)
}

func TestError_String(t *testing.T) {
	assert.Equal(t, "SONG_NOT_FOUND", NotFound("SONG_NOT_FOUND").Error())
	assert.Equal(t, "SONG_LIMIT_REACHED: 曲数の上限", Invalid("SONG_LIMIT_REACHED", "曲数の上限").Error())
}
