package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

// DB につなぐ前に断る場合（DB は要らない）
func TestRun_Rejects(t *testing.T) {
	dsn := "postgres://app:pass@127.0.0.1:1/daw?sslmode=disable"
	tests := []struct {
		name string
		args []string
		env  map[string]string
		want string
	}{
		{"引数が無い", nil, map[string]string{"DATABASE_URL": dsn}, "使い方"},
		{"知らない命令", []string{"reset"}, map[string]string{"DATABASE_URL": dsn}, "使い方"},
		{"DATABASE_URL が無い", []string{"up"}, nil, "DATABASE_URL"},
		{"本番で down", []string{"down"}, map[string]string{"DATABASE_URL": dsn, "APP_ENV": "production"}, "本番"},
		{"APP_ENV の入れ忘れで down", []string{"down"}, map[string]string{"DATABASE_URL": dsn}, "本番"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := run(tt.args, env(tt.env))

			assert.ErrorContains(t, err, tt.want)
		})
	}
}
