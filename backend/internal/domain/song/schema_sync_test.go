package song_test

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
)

// 形の正解は shared/song.schema.json（01 の 5章）。Go の ValidateData（data.go に書き写した決まり）が
// スキーマと食い違っていないかを、スキーマから作った境目の値で確かめる（#106）。
// スキーマを変えたのに data.go を直し忘れると、ここが落ちる。

type schemaNode struct {
	Type                 any                    `json:"type"`
	Required             []string               `json:"required"`
	Properties           map[string]*schemaNode `json:"properties"`
	AdditionalProperties *bool                  `json:"additionalProperties"`
	Minimum              *float64               `json:"minimum"`
	Maximum              *float64               `json:"maximum"`
	MinItems             *int                   `json:"minItems"`
	MaxItems             *int                   `json:"maxItems"`
	Enum                 []any                  `json:"enum"`
	Const                any                    `json:"const"`
	Pattern              string                 `json:"pattern"`
	Defs                 map[string]*schemaNode `json:"$defs"`
}

func loadSongSchema(t *testing.T) *schemaNode {
	t.Helper()
	raw, err := os.ReadFile("../../../../shared/song.schema.json")
	require.NoError(t, err)
	var s schemaNode
	require.NoError(t, json.Unmarshal(raw, &s))
	return &s
}

// 境目の確認に使う曲：32 小節、melody に音符 1 つ（どの範囲の端の値を入れても、ほかの決まりに引っかからない形）
func baseSong() map[string]any {
	track := func(part, inst string, notes []any) map[string]any {
		return map[string]any{"part": part, "instrument": inst, "volume": 0.8, "muted": false, "notes": notes}
	}
	return map[string]any{
		"schemaVersion": 1, "tempo": 120,
		"key":           map[string]any{"tonic": "C", "mode": "major"},
		"timeSignature": map[string]any{"numerator": 4, "denominator": 4},
		"bars":          32,
		"tracks": []any{
			track("melody", "lead", []any{map[string]any{"id": "n_aaaaaaa1", "pitch": 60, "start": 0, "duration": 480, "velocity": 100}}),
			track("chord", "pad", []any{}),
			track("bass", "bass", []any{}),
			track("drums", "drumkit", []any{}),
		},
	}
}

// 曲の中で、スキーマの各オブジェクトに当たる場所
type objectAt struct {
	name   string
	schema func(s *schemaNode) *schemaNode
	get    func(song map[string]any) map[string]any
}

var objects = []objectAt{
	{"曲", func(s *schemaNode) *schemaNode { return s }, func(m map[string]any) map[string]any { return m }},
	{"key", func(s *schemaNode) *schemaNode { return s.Properties["key"] }, func(m map[string]any) map[string]any { return m["key"].(map[string]any) }},
	{"timeSignature", func(s *schemaNode) *schemaNode { return s.Properties["timeSignature"] }, func(m map[string]any) map[string]any { return m["timeSignature"].(map[string]any) }},
	{"track", func(s *schemaNode) *schemaNode { return s.Defs["track"] }, func(m map[string]any) map[string]any { return m["tracks"].([]any)[0].(map[string]any) }},
	{"note", func(s *schemaNode) *schemaNode { return s.Defs["note"] }, func(m map[string]any) map[string]any {
		return m["tracks"].([]any)[0].(map[string]any)["notes"].([]any)[0].(map[string]any)
	}},
}

func check(t *testing.T, m map[string]any, wantOK bool, msg string) {
	t.Helper()
	raw, err := json.Marshal(m)
	require.NoError(t, err)
	_, err = song.ValidateData(raw)
	if wantOK {
		assert.NoError(t, err, msg)
	} else {
		assert.Error(t, err, msg)
	}
}

func TestSchemaSync_BaseIsValid(t *testing.T) {
	check(t, baseSong(), true, "境目の確認に使う曲")
}

// required の項目を消すと断り、スキーマに無い項目を足すと断る（additionalProperties: false）
func TestSchemaSync_RequiredAndExtraKeys(t *testing.T) {
	s := loadSongSchema(t)
	for _, o := range objects {
		sch := o.schema(s)
		require.NotNil(t, sch, o.name)
		for _, k := range sch.Required {
			m := baseSong()
			delete(o.get(m), k)
			check(t, m, false, fmt.Sprintf("%s の %s が無い", o.name, k))
		}
		// スキーマの項目は、どれも Go が受け付ける（ベースの曲に全部入っている）
		for k := range sch.Properties {
			_, ok := o.get(baseSong())[k]
			assert.True(t, ok, "ベースの曲に %s の %s が無い（テストを直す）", o.name, k)
		}
		if sch.AdditionalProperties != nil && !*sch.AdditionalProperties {
			m := baseSong()
			o.get(m)["extra"] = 1
			check(t, m, false, o.name+" に知らない項目")
		}
	}
}

// minimum・maximum の端は受け付け、1 つ外は断る。enum・const は値の一覧どおり
func TestSchemaSync_RangesEnumsConsts(t *testing.T) {
	s := loadSongSchema(t)
	for _, o := range objects {
		for k, p := range o.schema(s).Properties {
			name := o.name + "." + k
			set := func(v any) map[string]any { m := baseSong(); o.get(m)[k] = v; return m }
			step := 1.0
			if p.Type == "number" {
				step = 0.01
			}
			if k == "pitch" {
				continue // pitch はパートごとの音域（V-04、music-codes.json）でさらに狭い。TestRangesMatchSharedMusicCodes で確かめる
			}
			if p.Minimum != nil {
				check(t, set(*p.Minimum), true, name+" の最小値")
				check(t, set(*p.Minimum-step), false, name+" の最小値より小さい")
			}
			if p.Maximum != nil {
				if k == "start" { // 終わりが曲の長さに収まるよう、長さを最小にする
					m := set(*p.Maximum)
					o.get(m)["duration"] = 60
					check(t, m, true, name+" の最大値")
				} else {
					check(t, set(*p.Maximum), true, name+" の最大値")
				}
				check(t, set(*p.Maximum+step), false, name+" の最大値より大きい")
			}
			for _, v := range p.Enum {
				if k == "part" {
					continue // part は並び順が決まっている（prefixItems）ので、下の TestSchemaSync_Tracks で確かめる
				}
				check(t, set(v), true, fmt.Sprintf("%s の %v", name, v))
			}
			if len(p.Enum) > 0 {
				check(t, set("X"), false, name+" の一覧に無い値")
			}
			if p.Const != nil {
				check(t, set(p.Const), true, name+" の決まった値")
				if n, ok := p.Const.(float64); ok {
					check(t, set(n+1), false, name+" の決まった値と違う")
				}
			}
		}
	}
}

// pattern：いくつかの文字列で、Go の判定とスキーマの正規表現の判定が同じか
func TestSchemaSync_Patterns(t *testing.T) {
	s := loadSongSchema(t)
	candidates := []string{
		"a", "lead", "drumkit", "a-1", "A", "1a", "-a", "a_b", "a b", "",
		"a" + strings.Repeat("b", 31), "a" + strings.Repeat("b", 32),
		"n_aaaaaaa1", "n_abcdefgh", "n_ABCDEFGH", "n_aaaaaaa", "n_aaaaaaaa1", "x_aaaaaaa1", "n-aaaaaaa1",
	}
	for _, o := range objects {
		for k, p := range o.schema(s).Properties {
			if p.Pattern == "" {
				continue
			}
			re := regexp.MustCompile(p.Pattern)
			for _, c := range candidates {
				m := baseSong()
				o.get(m)[k] = c
				check(t, m, re.MatchString(c), fmt.Sprintf("%s.%s = %q", o.name, k, c))
			}
		}
	}
}

// tracks の数（minItems・maxItems）と、1 パートの音符の数（notes の maxItems）
func TestSchemaSync_Tracks(t *testing.T) {
	s := loadSongSchema(t)
	tracks := s.Properties["tracks"]
	require.NotNil(t, tracks.MinItems)
	require.NotNil(t, tracks.MaxItems)
	m := baseSong()
	m["tracks"] = m["tracks"].([]any)[:*tracks.MinItems-1]
	check(t, m, false, "tracks が少ない")
	m = baseSong()
	m["tracks"] = append(m["tracks"].([]any), m["tracks"].([]any)[3])
	assert.Greater(t, len(m["tracks"].([]any)), *tracks.MaxItems)
	check(t, m, false, "tracks が多い")

	// chord（和音が置ける）に、重ならないよう 60 tick ずつ並べる
	maxNotes := *s.Defs["track"].Properties["notes"].MaxItems
	withChordNotes := func(n int) map[string]any {
		m := baseSong()
		notes := make([]any, n)
		for i := range notes {
			notes[i] = map[string]any{"id": fmt.Sprintf("n_c%07d", i), "pitch": 60, "start": i * 60, "duration": 60, "velocity": 100}
		}
		m["tracks"].([]any)[1].(map[string]any)["notes"] = notes
		return m
	}
	check(t, withChordNotes(maxNotes), true, "音符が上限ちょうど")
	check(t, withChordNotes(maxNotes+1), false, "音符が上限より多い")
}
