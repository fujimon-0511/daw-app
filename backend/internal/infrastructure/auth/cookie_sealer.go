package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
)

// CookieSealer は、Cookie の値に HMAC-SHA256 の署名を付けて確かめる（14 の 3.2）。port.StateSealer を満たす。
// 中身は隠さない（読めるが、書き換えると署名が合わなくなる）。
type CookieSealer struct {
	key     []byte
	purpose string
}

// NewCookieSealer は CookieSealer を作る。key は COOKIE_SIGNING_SECRET。
// purpose は Cookie の種類（oauth など）。別の種類の Cookie の値を使い回せないように、署名に混ぜる。
func NewCookieSealer(key []byte, purpose string) *CookieSealer {
	return &CookieSealer{key: key, purpose: purpose}
}

func (s *CookieSealer) mac(payload []byte) []byte {
	m := hmac.New(sha256.New, s.key)
	m.Write([]byte(s.purpose + "\x00"))
	m.Write(payload)
	return m.Sum(nil)
}

// Seal は「中身.署名」の形にする。
func (s *CookieSealer) Seal(payload []byte) string {
	enc := base64.RawURLEncoding
	return enc.EncodeToString(payload) + "." + enc.EncodeToString(s.mac(payload))
}

// Open は署名を確かめて中身を返す。
func (s *CookieSealer) Open(value string) ([]byte, error) {
	enc := base64.RawURLEncoding
	body, sig, ok := strings.Cut(value, ".")
	if !ok {
		return nil, errors.New("署名付きの値の形ではない")
	}
	payload, err1 := enc.DecodeString(body)
	mac, err2 := enc.DecodeString(sig)
	if err1 != nil || err2 != nil || !hmac.Equal(mac, s.mac(payload)) {
		return nil, errors.New("署名が合わない")
	}
	return payload, nil
}
