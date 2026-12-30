package router

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/ratelimit"
)

// blockingDB は、Ping が詰まる偽物（ctx が切れるまで返ってこない）。
type blockingDB struct{}

func (blockingDB) Ping(ctx context.Context) error {
	<-ctx.Done()
	return ctx.Err()
}

// DB の確認が 2 秒で終わらないときは、待ち続けずに 503 を返す（#80）
func TestHealthDB_DBHangs_TimesOutWithServiceUnavailable(t *testing.T) {
	logs := &bytes.Buffer{}
	e := New(slog.New(slog.NewJSONHandler(logs, nil)), Deps{
		DB:             blockingDB{},
		GeneralLimiter: ratelimit.NewMemory(1000, time.Now),
		ProxySecrets:   []string{testProxySecret},
		AppOrigin:      testAppOrigin,
	})

	start := time.Now()
	rec := serve(e, http.MethodGet, "/api/v1/health/db", nil)
	elapsed := time.Since(start)

	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.GreaterOrEqual(t, elapsed, 1900*time.Millisecond)
	assert.Less(t, elapsed, 6*time.Second)
	assert.Contains(t, logs.String(), "deadline exceeded")
}
