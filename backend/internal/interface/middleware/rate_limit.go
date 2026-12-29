package middleware

import (
	"log/slog"
	"net/netip"

	"github.com/labstack/echo/v5"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// RateLimit は、一般の API のレート制限（13 の 7.2、4.3 の 7 番）。
// 上限を超えたら 429 RATE_LIMITED と Retry-After を返し、WARN でログに出す（13 の 5.5）。
// 数える単位は rateLimitKey（ログイン中ならユーザー、そうでなければ IP）。
func RateLimit(limiter port.GeneralLimiter, logger *slog.Logger) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			res := limiter.Hit(rateLimitKey(c))
			if !res.Allowed {
				logger.Warn("rate limited",
					slog.String("request_id", c.Response().Header().Get(echo.HeaderXRequestID)),
					slog.String("route", c.Path()),
					slog.String("client_ip", ClientIP(c)),
					slog.String("limit", "general"),
				)
				return apperror.RateLimitedFor(res.RetryAfter)
			}
			return next(c)
		}
	}
}

// rateLimitKey は、一般のレート制限で数える単位。ログイン中ならユーザー、そうでなければ IP（13 の 7.2）。
// IPv6 は 1 人（1 つの回線）が /64 の範囲のアドレスをいくつも使えるので、先頭 64 ビットにそろえて数える。
func rateLimitKey(c *echo.Context) string {
	if id := UserID(c); id != "" {
		return "user:" + id
	}
	return "ip:" + RateLimitIP(ClientIP(c))
}

// RateLimitIP は、レート制限で数える単位の IP を返す（IPv6 は /64 にそろえる）。DB で数える key にも使う。
func RateLimitIP(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil || addr.Is4() {
		return ip
	}
	prefix, err := addr.Prefix(64)
	if err != nil {
		return ip
	}
	return prefix.String()
}
