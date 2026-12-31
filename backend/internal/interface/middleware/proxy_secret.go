package middleware

import (
	"crypto/sha256"
	"crypto/subtle"
	"log/slog"
	"net"
	"net/netip"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// Next.js が転送のときに付けるヘッダー（13 の 4.1）
const (
	HeaderProxySecret = "X-Proxy-Secret"
	HeaderClientIP    = "X-Client-IP"
)

// contextKeyClientIP は、確かめた利用者の IP を echo の Context に入れるときの名前。
const contextKeyClientIP = "middleware.client_ip"

// ProxySecret は、Next.js との合言葉（X-Proxy-Secret）を確かめる（13 の 4.1、16 の 4.2）。
//
//   - secrets のどれかと一致すれば通す（取り替えの間は新旧の 2 つ）。空の値とは一致させない
//   - 一致しなければ 404 NOT_FOUND（API があることも教えない）。セキュリティに関わるので WARN でログに出す（値は出さない）。
//     1 分に 1 回だけ出し、間の回数は skipped に入れる（1 回ごとの記録はアクセスログに残る）
//   - 比べるのにかかる時間から中身を推測されないよう、両方を SHA-256 にして長さをそろえ、
//     subtle.ConstantTimeCompare で比べる。どれかと一致しても、残りとも必ず比べる
//   - 合言葉が正しいときだけ X-Client-IP を信じ、ClientIP で取り出せるようにする
func ProxySecret(secrets []string, logger *slog.Logger) echo.MiddlewareFunc {
	digests := make([][sha256.Size]byte, 0, len(secrets))
	for _, s := range secrets {
		if s != "" {
			digests = append(digests, sha256.Sum256([]byte(s)))
		}
	}

	warn := &warnThrottle{now: time.Now}
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			req := c.Request()
			got := req.Header.Get(HeaderProxySecret)
			// 後ろの処理（ログなど）に合言葉を渡さない
			req.Header.Del(HeaderProxySecret)

			if !matchSecret(got, digests) {
				if skipped, ok := warn.allow(); ok {
					logger.Warn("proxy secret mismatch",
						slog.String("request_id", c.Response().Header().Get(echo.HeaderXRequestID)),
						slog.String("route", c.Path()),
						slog.String("client_ip", remoteIP(c)),
						slog.Int64("skipped", skipped),
					)
				}
				return apperror.NotFound(apperror.CodeNotFound)
			}

			if ip, ok := parseIP(req.Header.Get(HeaderClientIP)); ok {
				c.Set(contextKeyClientIP, ip)
			}
			return next(c)
		}
	}
}

// matchSecret は got が digests のどれかと一致するかを、かかる時間が中身によらない形で確かめる。
func matchSecret(got string, digests [][sha256.Size]byte) bool {
	if got == "" {
		return false
	}
	sum := sha256.Sum256([]byte(got))
	matched := 0
	for i := range digests {
		matched |= subtle.ConstantTimeCompare(sum[:], digests[i][:])
	}
	return matched == 1
}

// ClientIP は利用者の IP を返す。合言葉で確かめた X-Client-IP があればそれ、無ければつないできた相手の IP。
// ログとレート制限に使う（13 の 4.1）。
func ClientIP(c *echo.Context) string {
	if ip, ok := c.Get(contextKeyClientIP).(string); ok && ip != "" {
		return ip
	}
	return remoteIP(c)
}

// remoteIP は、つないできた相手（本番では Vercel）の IP を返す。
func remoteIP(c *echo.Context) string {
	addr := c.Request().RemoteAddr
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	if ip, ok := parseIP(host); ok {
		return ip
	}
	return ""
}

// parseIP は、IP アドレスとして正しい形なら、そろえた書き方で返す（ログやレート制限の key におかしな文字を入れない）。
func parseIP(s string) (string, bool) {
	addr, err := netip.ParseAddr(strings.TrimSpace(s))
	if err != nil {
		return "", false
	}
	return addr.Unmap().WithZone("").String(), true
}
