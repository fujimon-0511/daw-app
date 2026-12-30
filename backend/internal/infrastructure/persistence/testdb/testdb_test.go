package testdb

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 表を空にするテストが、間違って本番などの DB につながらないように、自分のパソコンの DB だけを許す（#96）
func TestIsLocalDSN(t *testing.T) {
	for dsn, want := range map[string]bool{
		"postgres://app:x@localhost:5432/daw_test?sslmode=disable": true,
		"postgres://app:x@127.0.0.1:55432/daw_test":                true,
		"postgres://app:x@[::1]:5432/daw_test":                     true,
		"postgres://app:x@ep-example.aws.neon.example/daw":         false,
		"postgres://app:x@localhost.example.com/daw":               false,
		"postgres://app:x@localhost/daw?host=db.example.com":       false,
		"host=localhost dbname=daw":                                false,
		"":                                                         false,
	} {
		assert.Equal(t, want, isLocalDSN(dsn), dsn)
	}
}
