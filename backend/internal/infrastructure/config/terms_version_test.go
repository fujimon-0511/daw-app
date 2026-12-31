package config

import (
	"os"
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 画面の規約の版（terms.ts）と、Go の版が同じか。違うと、新規登録も規約への同意もできなくなる（#104）
func TestLocalTermsVersion_MatchesFrontend(t *testing.T) {
	src, err := os.ReadFile("../../../../frontend/src/features/legal/terms.ts")
	require.NoError(t, err)

	m := regexp.MustCompile(`(?m)^  version: "([^"]+)",$`).FindAllSubmatch(src, -1)

	require.Len(t, m, 1, "terms.ts に version の行が 1 つだけある")
	assert.Equal(t, string(m[0][1]), localTermsVersion,
		"規約の版を変えたら、config.go の localTermsVersion と、本番（Cloud Run）の TERMS_VERSION も同じ値にする")
}
