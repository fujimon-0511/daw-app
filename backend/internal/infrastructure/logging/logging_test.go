package logging

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNew_JSONInUTC(t *testing.T) {
	buf := &bytes.Buffer{}
	logger := New(buf, slog.LevelInfo)

	logger.Info("started", slog.String("app_env", "local"))

	var line map[string]any
	require.NoError(t, json.Unmarshal(buf.Bytes(), &line))
	assert.Equal(t, "started", line["msg"])
	assert.Equal(t, "INFO", line["level"])
	assert.True(t, strings.HasSuffix(line["time"].(string), "Z"), "時刻は UTC")
}

// 決めた重さより軽いログは出ない
func TestNew_Level(t *testing.T) {
	buf := &bytes.Buffer{}
	logger := New(buf, slog.LevelInfo)

	logger.Debug("hidden")

	assert.Empty(t, buf.String())
}
