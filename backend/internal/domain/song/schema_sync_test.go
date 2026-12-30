package song_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
)

// 形の正解は shared/song.schema.json（01 の 5章）。Go の ValidateData（data.go に書き写した決まり）が
// スキーマと食い違っていないかを、スキーマから作った境目の値で確かめる（#106）。
// スキーマを変えたのに data.go を直し忘れると、ここが落ちる。
//
// スキーマに反する値は「V-01 で」断られることまで確かめる（ほかの決まり、たとえば V-03 で断られて
// 素通りしないように）。スキーマどおりの値は「V-01 では」断られないことを確かめる（V-03・V-04 など
// スキーマより狭い決まりで断られるのはかまわない）。

// スキーマを読む形。ここに無いキーワードがスキーマに足されたら、読み込みで落とす（黙って無視しない）
type schemaNode struct {
	Schema               string                 `json:"$schema"`
	ID                   string                 `json:"$id"`
	Ref                  string                 `json:"$ref"`
	Title                string                 `json:"title"`
	Description          string                 `json:"description"`
	Type                 string                 `json:"type"`
	Required             []string               `json:"required"`
	Properties           map[string]*schemaNode `json:"properties"`
	AdditionalProperties *bool                  `json:"additionalProperties"`
	Minimum              *float64               `json:"minimum"`
	Maximum              *float64               `json:"maximum"`
	MinItems             *int                   `json:"minItems"`
	MaxItems             *int                   `json:"maxItems"`
	PrefixItems          []*schemaNode          `json:"prefixItems"`
	Items                json.RawMessage        `json:"items"`
	Enum                 []any                  `json:"enum"`
	Const                any                    `json:"const"`
	Pattern              string                 `json:"pattern"`
	Defs                 map[string]*schemaNode `json:"$defs"`
}

func loadSongSchema(t *testing.T) *schemaNode {
	t.Helper()
	raw, err := os.ReadFile("../../../../shared/song.schema.json")
	require.NoError(t, err)
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var s schemaNode
	require.NoError(t, dec.Decode(&s), "スキーマに、このテストが知らないキーワードがある。data.go とこのテストに足す")
	return &s
}

// 境目の確認に使う曲：32 小節、melody に音符 1 つ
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

// validate は曲を確かめ、断られた理由（V-01 など。通れば ""）を返す
func validate(t *testing.T, m map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(m)
	require.NoError(t, err)
	_, err = song.ValidateData(raw)
	if err == nil {
		return ""
	}
	ae, ok := apperror.As(err)
	require.True(t, ok, "apperror のはず: %v", err)
	require.Len(t, ae.Details, 1)
	return ae.Details[0].Reason
}

// checkShape：shapeOK ならスキーマどおり（V-01 では断られない）、そうでなければ V-01 で断られる
func checkShape(t *testing.T, m map[string]any, shapeOK bool, msg string) {
	t.Helper()
	got := validate(t, m)
	if shapeOK {
		assert.NotEqual(t, "V-01", got, "スキーマどおりなのに V-01 で断られた：%s", msg)
	} else {
		assert.Equal(t, "V-01", got, "スキーマに反するのに V-01 で断られない：%s", msg)
	}
}

func TestSchemaSync_BaseIsValid(t *testing.T) {
	assert.Empty(t, validate(t, baseSong()))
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
			checkShape(t, m, false, fmt.Sprintf("%s の %s が無い", o.name, k))
		}
		for k := range sch.Properties {
			_, ok := o.get(baseSong())[k]
			assert.True(t, ok, "スキーマに %s の %s が増えた。data.go と、このテストの baseSong を直す", o.name, k)
		}
		if sch.AdditionalProperties != nil && !*sch.AdditionalProperties {
			m := baseSong()
			o.get(m)["extra"] = 1
			checkShape(t, m, false, o.name+" に知らない項目")
		}
	}
}

// 型・minimum・maximum・enum・const
func TestSchemaSync_TypesRangesEnumsConsts(t *testing.T) {
	s := loadSongSchema(t)
	for _, o := range objects {
		for k, p := range o.schema(s).Properties {
			name := o.name + "." + k
			set := func(v any) map[string]any { m := baseSong(); o.get(m)[k] = v; return m }

			switch p.Type {
			case "integer":
				checkShape(t, set(o.get(baseSong())[k].(int)), true, name+" は整数")
				checkShape(t, set(0.5), false, name+" に小数")
				checkShape(t, set("1"), false, name+" に文字")
			case "number":
				checkShape(t, set("0.5"), false, name+" に文字")
			case "string":
				checkShape(t, set(1), false, name+" に数")
			case "boolean":
				checkShape(t, set(true), true, name+" に true")
				checkShape(t, set("true"), false, name+" に文字")
			}

			step := 1.0
			if p.Type == "number" {
				step = 1e-9
			}
			if p.Minimum != nil {
				checkShape(t, set(*p.Minimum), true, name+" の最小値")
				checkShape(t, set(*p.Minimum-step), false, name+" の最小値より小さい")
			}
			if p.Maximum != nil {
				checkShape(t, set(*p.Maximum), true, name+" の最大値")
				checkShape(t, set(*p.Maximum+step), false, name+" の最大値より大きい")
			}
			for _, v := range p.Enum {
				checkShape(t, set(v), true, fmt.Sprintf("%s の %v", name, v))
			}
			if len(p.Enum) > 0 {
				checkShape(t, set("X"), false, name+" の一覧に無い値")
			}
			if p.Const != nil {
				checkShape(t, set(p.Const), true, name+" の決まった値")
				n, ok := p.Const.(float64)
				require.True(t, ok, "%s の const が数でない。このテストに確かめ方を足す", name)
				checkShape(t, set(n+1), false, name+" の決まった値と違う")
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
				checkShape(t, m, re.MatchString(c), fmt.Sprintf("%s.%s = %q", o.name, k, c))
			}
		}
	}
}

// tracks の並び（prefixItems）と数、1 パートの音符の数。01 の 5章で V-02・V-07 として分けているので、その理由で断る
func TestSchemaSync_Tracks(t *testing.T) {
	s := loadSongSchema(t)
	tracks := s.Properties["tracks"]

	// prefixItems の part の順に並んでいるときだけ通る
	require.Len(t, tracks.PrefixItems, 4)
	for i, item := range tracks.PrefixItems {
		want := item.Properties["part"].Const
		assert.Equal(t, want, baseSong()["tracks"].([]any)[i].(map[string]any)["part"], "スキーマの並びが変わった。data.go の partOrder を直す")
	}
	m := baseSong()
	ts := m["tracks"].([]any)
	ts[0], ts[1] = ts[1], ts[0]
	assert.Equal(t, "V-02", validate(t, m), "並びが違う")

	m = baseSong()
	m["tracks"] = m["tracks"].([]any)[:*tracks.MinItems-1]
	assert.Equal(t, "V-02", validate(t, m), "tracks が少ない")
	m = baseSong()
	m["tracks"] = append(m["tracks"].([]any), m["tracks"].([]any)[3])
	assert.Greater(t, len(m["tracks"].([]any)), *tracks.MaxItems)
	assert.Equal(t, "V-02", validate(t, m), "tracks が多い")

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
	assert.Empty(t, validate(t, withChordNotes(maxNotes)), "音符が上限ちょうど")
	assert.Equal(t, "V-07", validate(t, withChordNotes(maxNotes+1)), "音符が上限より多い")
}
