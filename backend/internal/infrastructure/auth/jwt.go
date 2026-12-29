package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// JWT は、アクセストークンを HS256 で作り、確かめる（14 の 3.1）。port.AccessTokenIssuer を満たす。
type JWT struct {
	key []byte
	ttl time.Duration
}

// NewJWT は JWT を作る。key は JWT_SIGNING_KEY（32 バイト以上。config で確かめる）。
func NewJWT(key []byte, ttl time.Duration) *JWT {
	return &JWT{key: key, ttl: ttl}
}

// accessClaims は JWT の中身。sub・sid・iat・exp だけを入れる。
type accessClaims struct {
	SessionID string `json:"sid"`
	jwt.RegisteredClaims
}

// Issue はアクセストークンを作る。
func (j *JWT) Issue(userID, sessionID string, now time.Time) (string, error) {
	claims := accessClaims{
		SessionID: sessionID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(j.ttl)),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(j.key)
	if err != nil {
		return "", fmt.Errorf("JWT の署名: %w", err)
	}
	return signed, nil
}

// Verify は署名と期限を確かめる。
func (j *JWT) Verify(token string, now time.Time) (port.AccessClaims, error) {
	return j.parse(token, jwt.WithTimeFunc(func() time.Time { return now }), jwt.WithExpirationRequired())
}

// VerifyIgnoringExpiry は署名だけを確かめる（ログアウト用。14 の 3.4）。
func (j *JWT) VerifyIgnoringExpiry(token string) (port.AccessClaims, error) {
	return j.parse(token, jwt.WithoutClaimsValidation())
}

func (j *JWT) parse(token string, opts ...jwt.ParserOption) (port.AccessClaims, error) {
	// HS256 以外（alg: none や公開鍵の方式）は受け付けない
	opts = append(opts, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	var claims accessClaims
	_, err := jwt.ParseWithClaims(token, &claims, func(*jwt.Token) (any, error) { return j.key, nil }, opts...)
	if err != nil {
		return port.AccessClaims{}, fmt.Errorf("アクセストークンが使えない: %w", err)
	}
	if claims.Subject == "" || claims.SessionID == "" || claims.ExpiresAt == nil || claims.IssuedAt == nil {
		return port.AccessClaims{}, errors.New("アクセストークンの中身が足りない")
	}
	return port.AccessClaims{
		UserID:    claims.Subject,
		SessionID: claims.SessionID,
		IssuedAt:  claims.IssuedAt.UTC(),
		ExpiresAt: claims.ExpiresAt.UTC(),
	}, nil
}
