package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// A-09 の返事までの時間（#148、14 の 6.3）のテスト。synctest の中では時計が作り物なので、実際には待たない。

// newWaitEnv は、待つ時間を本番と同じ（初期値）にした env。
func newWaitEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t)
	e.svc.cfg.ForgotPasswordWait = DefaultForgotPasswordWait
	return e
}

// forgotElapsed は、A-09 の返事までにかかった時間を返す。
func forgotElapsed(t *testing.T, e *env, ctx context.Context, email, ip string) time.Duration {
	t.Helper()
	start := time.Now()
	require.NoError(t, e.svc.ForgotPassword(ctx, email, ip))
	return time.Since(start)
}

// 登録の有無・送信の成否・送信にかかった時間・アドレスの上限で、返事の速さも中身も変わらない
func TestForgotPassword_AlwaysTakesSameTime(t *testing.T) {
	sub := "google-sub"
	tests := map[string]func(t *testing.T, e *env){
		"登録なし":  func(*testing.T, *env) {},
		"メールの人": func(t *testing.T, e *env) { seedUser(t, e, nil) },
		"Google の人": func(t *testing.T, e *env) {
			seedUser(t, e, func(u *user.User) { u.PasswordHash = nil; u.GoogleSub = &sub })
		},
		"送信に失敗": func(t *testing.T, e *env) {
			seedUser(t, e, nil)
			e.mailer.err = errors.New("smtp down")
		},
		"送信に 3 秒": func(t *testing.T, e *env) {
			seedUser(t, e, nil)
			e.mailer.delay = 3 * time.Second
		},
		"送信が待つ時間を超える": func(t *testing.T, e *env) {
			seedUser(t, e, nil)
			e.mailer.delay = DefaultForgotPasswordWait + 3*time.Second
		},
		"アドレスの上限を超えている": func(t *testing.T, e *env) {
			seedUser(t, e, nil)
			e.limiter.counts[mailKey("user@example.com")] = 3
		},
	}
	for name, setup := range tests {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				e := newWaitEnv(t)
				setup(t, e)

				assert.Equal(t, DefaultForgotPasswordWait, forgotElapsed(t, e, context.Background(), "user@example.com", testIP))
				e.svc.Wait()
			})
		})
	}
}

// ふつうは、返事の前にメールを送り終わる（Cloud Run は返事のあとの処理が止まることがあるため）
func TestForgotPassword_MailSentBeforeReply(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := newWaitEnv(t)
		seedUser(t, e, nil)
		e.mailer.delay = 3 * time.Second

		require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))

		assert.Equal(t, 1, e.mailer.count())
	})
}

// 待つ時間を超えたら先に返し、残りはできるところまで続ける。申込みの ctx が終わっても止めない
func TestForgotPassword_SlowMailContinuesAfterReply(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := newWaitEnv(t)
		seedUser(t, e, nil)
		e.mailer.delay = DefaultForgotPasswordWait + 3*time.Second
		ctx, cancel := context.WithCancel(context.Background())

		require.NoError(t, e.svc.ForgotPassword(ctx, "user@example.com", testIP))
		cancel()

		assert.Equal(t, 0, e.mailer.count())
		e.svc.Wait()
		assert.Equal(t, 1, e.mailer.count())
	})
}

// 相手が接続を切っても、同じ時間だけ席を使う（席の空く早さで登録の有無を知られないため）。メールも送る
func TestForgotPassword_KeepsWaitingWhenCanceled(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := newWaitEnv(t)
		seedUser(t, e, nil)
		e.mailer.delay = 3 * time.Second
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()

		assert.Equal(t, DefaultForgotPasswordWait, forgotElapsed(t, e, ctx, "user@example.com", testIP))
		e.svc.Wait()
		assert.Equal(t, 1, e.mailer.count())
	})
}

// IP の上限を超えた申込みは待たせずに返す（待つリクエストを積み上げさせない。アドレスのことは何も分からない）
func TestForgotPassword_IPLimitRepliesAtOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := newWaitEnv(t)
		e.limiter.counts["mail:ip:"+testIP] = 10

		assert.Zero(t, forgotElapsed(t, e, context.Background(), "user@example.com", testIP))
	})
}

// 待っている申込みの数には上限がある。登録の有無に関係なく同じだけ席を使い、返事をしたら空く。
// あふれた申込みは、送らず・アドレスの回数も数えず、すぐに同じ返事をする
func TestForgotPassword_InFlightLimit(t *testing.T) {
	for name, registered := range map[string]bool{"登録あり": true, "登録なし": false} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				e := newWaitEnv(t)
				if registered {
					seedUser(t, e, nil)
				}
				first := make(chan error, 1)
				go func() { first <- e.svc.ForgotPassword(context.Background(), "user@example.com", testIP) }()
				synctest.Wait() // メールの処理は終わり、返事を待っているところ
				assert.Len(t, e.svc.bgSlots, 1)

				for len(e.svc.bgSlots) < cap(e.svc.bgSlots) {
					e.svc.bgSlots <- struct{}{}
				}
				assert.Zero(t, forgotElapsed(t, e, context.Background(), "other@example.com", testIP))
				assert.Zero(t, e.limiter.counts[mailKey("other@example.com")])

				require.NoError(t, <-first)
				synctest.Wait()
				assert.Len(t, e.svc.bgSlots, cap(e.svc.bgSlots)-1, "返事をしたら 1 つ空く")
			})
		})
	}
}

// 回数を数えられない（DB の不調）ときはエラーを返し、席も空ける
func TestForgotPassword_LimiterErrorFreesSlot(t *testing.T) {
	e := newWaitEnv(t)
	e.svc.d.Limiter = failOnMailKey{}

	require.Error(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))

	assert.Empty(t, e.svc.bgSlots)
}

// failOnMailKey は、IP の回数は通し、アドレスの回数でエラーを返す。
type failOnMailKey struct{}

func (failOnMailKey) Hit(_ context.Context, key string, _ int, _ time.Duration) (port.RateResult, error) {
	if strings.HasPrefix(key, "mail:email:") {
		return port.RateResult{}, errors.New("db down")
	}
	return port.RateResult{Allowed: true}, nil
}
