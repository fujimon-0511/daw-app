package auth

import (
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// テスト用の鍵（本物ではない）
var testKey = []byte("test-jwt-signing-key-0123456789abcdef")

var now = time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)

// ---- アクセストークン（14 の 3.1） ----

func TestJWT_IssueAndVerify(t *testing.T) {
	j := NewJWT(testKey, 15*time.Minute)

	token, err := j.Issue("user-1", "family-1", now)
	require.NoError(t, err)

	claims, err := j.Verify(token, now.Add(14*time.Minute))
	require.NoError(t, err)
	assert.Equal(t, "user-1", claims.UserID)
	assert.Equal(t, "family-1", claims.SessionID)
	assert.Equal(t, now, claims.IssuedAt)
	assert.Equal(t, now.Add(15*time.Minute), claims.ExpiresAt)

	// 中身に規約・メール確認・管理者は入れない（3.1）。sub・sid・iat・exp だけ
	parsed, _, err := jwt.NewParser().ParseUnverified(token, jwt.MapClaims{})
	require.NoError(t, err)
	keys := []string{}
	for k := range parsed.Claims.(jwt.MapClaims) {
		keys = append(keys, k)
	}
	assert.ElementsMatch(t, []string{"sub", "sid", "iat", "exp"}, keys)
	assert.Equal(t, "HS256", parsed.Header["alg"])
}

func TestJWT_Expired(t *testing.T) {
	j := NewJWT(testKey, 15*time.Minute)
	token, err := j.Issue("user-1", "family-1", now)
	require.NoError(t, err)

	_, err = j.Verify(token, now.Add(15*time.Minute))
	assert.Error(t, err, "15 分を過ぎたら使えない")

	// ログアウトでは期限切れでも sid を読む（署名は確かめる。3.4）
	claims, err := j.VerifyIgnoringExpiry(token)
	require.NoError(t, err)
	assert.Equal(t, "family-1", claims.SessionID)
}

func TestJWT_Rejects(t *testing.T) {
	j := NewJWT(testKey, 15*time.Minute)
	token, err := j.Issue("user-1", "family-1", now)
	require.NoError(t, err)

	other := NewJWT([]byte("other-jwt-signing-key-0123456789abcd"), 15*time.Minute)
	otherToken, err := other.Issue("user-1", "family-1", now)
	require.NoError(t, err)

	// alg: none（署名なし）で作ったもの
	none := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.MapClaims{"sub": "user-1", "sid": "f", "iat": now.Unix(), "exp": now.Add(time.Hour).Unix()})
	noneToken, err := none.SignedString(jwt.UnsafeAllowNoneSignatureType)
	require.NoError(t, err)

	// 中身を書き換えたもの
	parts := strings.Split(token, ".")
	tampered := parts[0] + "." + strings.ReplaceAll(parts[1], "a", "b") + "." + parts[2]

	// sub が無いもの
	noSub := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"sid": "f", "iat": now.Unix(), "exp": now.Add(time.Hour).Unix()})
	noSubToken, err := noSub.SignedString(testKey)
	require.NoError(t, err)

	for name, tk := range map[string]string{
		"違う鍵":     otherToken,
		"署名なし":    noneToken,
		"書き換え":    tampered,
		"空":       "",
		"でたらめ":    "abc.def.ghi",
		"sub が無い": noSubToken,
	} {
		_, err := j.Verify(tk, now)
		assert.Error(t, err, name)
		_, err = j.VerifyIgnoringExpiry(tk)
		assert.Error(t, err, name+"（ログアウト用でも署名は確かめる）")
	}
}

// ---- パスワード（14 の 6.1） ----

func TestBcrypt(t *testing.T) {
	b := NewBcrypt(4) // テストは速さのため強さを下げる（本番は 12）

	hash, err := b.Hash("password1")
	require.NoError(t, err)
	assert.NotContains(t, hash, "password1")
	assert.True(t, strings.HasPrefix(hash, "$2a$04$"))
	assert.True(t, b.Compare(hash, "password1"))
	assert.False(t, b.Compare(hash, "password2"))
	assert.False(t, b.Compare("not-a-hash", "password1"))

	// 同じパスワードでも毎回違うハッシュ（ソルト）
	hash2, err := b.Hash("password1")
	require.NoError(t, err)
	assert.NotEqual(t, hash, hash2)

	// ダミーの計算は、何を入れても失敗する（時間をそろえるためだけ）
	b.DummyCompare("password1")
}

func TestBcrypt_DefaultCost(t *testing.T) {
	assert.Equal(t, 12, DefaultBcryptCost)
}
