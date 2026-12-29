package song_test

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
)

// 01 の 4.8 の初期データ
const initialData = `{"schemaVersion":1,"tempo":120,"key":{"tonic":"C","mode":"major"},"timeSignature":{"numerator":4,"denominator":4},"bars":8,
"tracks":[
{"part":"melody","instrument":"lead","volume":0.8,"muted":false,"notes":[]},
{"part":"chord","instrument":"pad","volume":0.6,"muted":false,"notes":[]},
{"part":"bass","instrument":"bass","volume":0.8,"muted":false,"notes":[]},
{"part":"drums","instrument":"drumkit","volume":0.8,"muted":false,"notes":[]}]}`

func note(id string, pitch, start, duration int) string {
	return fmt.Sprintf(`{"id":%q,"pitch":%d,"start":%d,"duration":%d,"velocity":100}`, id, pitch, start, duration)
}

// withNotes は、初期データの各パートに音符を入れた曲データを作る（引数は melody, chord, bass, drums の順）。
func withNotes(bars int, melody, chord, bass, drums []string) string {
	part := func(name, inst string, notes []string) string {
		return fmt.Sprintf(`{"part":%q,"instrument":%q,"volume":0.5,"muted":false,"notes":[%s]}`, name, inst, strings.Join(notes, ","))
	}
	return fmt.Sprintf(`{"schemaVersion":1,"tempo":100,"key":{"tonic":"A","mode":"minor"},"timeSignature":{"numerator":4,"denominator":4},"bars":%d,"tracks":[%s,%s,%s,%s]}`,
		bars, part("melody", "lead", melody), part("chord", "pad", chord), part("bass", "bass", bass), part("drums", "drumkit", drums))
}

func wantReason(t *testing.T, err error, reason string) {
	t.Helper()
	ae, ok := apperror.As(err)
	require.True(t, ok, "apperror のはず: %v", err)
	assert.Equal(t, apperror.CodeValidation, ae.Code)
	require.Len(t, ae.Details, 1)
	assert.Equal(t, apperror.Detail{Field: "data", Reason: reason}, ae.Details[0])
}

func TestValidateData_OK(t *testing.T) {
	out, err := song.ValidateData([]byte(initialData))
	require.NoError(t, err)
	assert.True(t, json.Valid(out))

	full := withNotes(2,
		[]string{note("n_aaaaaaa1", 60, 0, 480), note("n_aaaaaaa2", 62, 480, 480)}, // 前の音の終わりと次の始まりが同じ＝重ならない
		[]string{note("n_bbbbbbb1", 60, 0, 1920), note("n_bbbbbbb2", 64, 0, 1920), note("n_bbbbbbb3", 67, 0, 1920)},
		[]string{note("n_ccccccc1", 40, 0, 960)},
		[]string{note("n_ddddddd1", 36, 0, 120), note("n_ddddddd2", 42, 0, 120)},
	)
	_, err = song.ValidateData([]byte(full))
	require.NoError(t, err)
}

// 01 の 4.7：音符は start → pitch の順に並べ直して返す
func TestValidateData_SortsNotes(t *testing.T) {
	data := withNotes(2, nil,
		[]string{note("n_bbbbbbb1", 67, 480, 480), note("n_bbbbbbb2", 64, 0, 480), note("n_bbbbbbb3", 60, 0, 480)},
		nil, nil)
	out, err := song.ValidateData([]byte(data))
	require.NoError(t, err)
	var got struct {
		Tracks []struct {
			Notes []struct{ ID string } `json:"notes"`
		} `json:"tracks"`
	}
	require.NoError(t, json.Unmarshal(out, &got))
	ids := []string{}
	for _, n := range got.Tracks[1].Notes {
		ids = append(ids, n.ID)
	}
	assert.Equal(t, []string{"n_bbbbbbb3", "n_bbbbbbb2", "n_bbbbbbb1"}, ids)
}

func TestValidateData_Errors(t *testing.T) {
	longNotes := make([]string, 1001)
	for i := range longNotes {
		longNotes[i] = note(fmt.Sprintf("n_%08d", i), 60, 0, 60) // 同じ高さが重なるが、V-07 を先に見る
	}
	cases := []struct {
		name, data, reason string
	}{
		{"壊れた JSON", `{`, "V-01"},
		{"オブジェクトでない", `[]`, "V-01"},
		{"知らない項目", strings.Replace(initialData, `"tempo":120,`, `"tempo":120,"extra":1,`, 1), "V-01"},
		{"テンポが範囲外", strings.Replace(initialData, `"tempo":120`, `"tempo":300`, 1), "V-01"},
		{"テンポが小数", strings.Replace(initialData, `"tempo":120`, `"tempo":120.5`, 1), "V-01"},
		{"bars が 33", strings.Replace(initialData, `"bars":8`, `"bars":33`, 1), "V-01"},
		{"必須の項目が無い", strings.Replace(initialData, `"tempo":120,`, ``, 1), "V-01"},
		{"キーの主音が違う", strings.Replace(initialData, `"tonic":"C"`, `"tonic":"H"`, 1), "V-01"},
		{"音色の形が違う", strings.Replace(initialData, `"instrument":"lead"`, `"instrument":"Lead!"`, 1), "V-01"},
		{"音符 id の形が違う", withNotes(1, []string{note("x1", 60, 0, 480)}, nil, nil, nil), "V-01"},
		{"duration が 60 未満", withNotes(1, []string{note("n_aaaaaaa1", 60, 0, 59)}, nil, nil, nil), "V-01"},
		{"パートが 3 つ（V-02）", strings.Replace(initialData, `,
{"part":"drums","instrument":"drumkit","volume":0.8,"muted":false,"notes":[]}`, ``, 1), "V-02"},
		{"パートの順番が違う", strings.Replace(strings.Replace(initialData, `"part":"melody"`, `"part":"X"`, 1), `"part":"chord"`, `"part":"melody"`, 1), "V-01"},
		{"パートの順番が違う（V-02）", strings.Replace(strings.Replace(strings.Replace(initialData, `"part":"melody"`, `"part":"TMP"`, 1), `"part":"chord"`, `"part":"melody"`, 1), `"part":"TMP"`, `"part":"chord"`, 1), "V-02"},
		{"曲の長さを超える音符", withNotes(1, []string{note("n_aaaaaaa1", 60, 1900, 60)}, nil, nil, nil), "V-03"},
		{"melody の音域より低い", withNotes(1, []string{note("n_aaaaaaa1", 47, 0, 480)}, nil, nil, nil), "V-04"},
		{"melody の音域より高い", withNotes(1, []string{note("n_aaaaaaa1", 85, 0, 480)}, nil, nil, nil), "V-04"},
		{"bass の音域より高い", withNotes(1, nil, nil, []string{note("n_aaaaaaa1", 68, 0, 480)}, nil), "V-04"},
		{"chord の音域より高い", withNotes(1, nil, []string{note("n_aaaaaaa1", 80, 0, 480)}, nil, nil), "V-04"},
		{"ドラムにない音", withNotes(1, nil, nil, nil, []string{note("n_aaaaaaa1", 60, 0, 120)}), "V-04"},
		{"id の重複（パートをまたぐ）", withNotes(1, []string{note("n_aaaaaaa1", 60, 0, 480)}, []string{note("n_aaaaaaa1", 60, 0, 480)}, nil, nil), "V-05"},
		{"同じ高さの重なり（chord）", withNotes(1, nil, []string{note("n_aaaaaaa1", 60, 0, 960), note("n_aaaaaaa2", 60, 480, 480)}, nil, nil), "V-06"},
		{"同じドラムの重なり", withNotes(1, nil, nil, nil, []string{note("n_aaaaaaa1", 36, 0, 240), note("n_aaaaaaa2", 36, 120, 120)}), "V-06"},
		{"melody の重なり", withNotes(1, []string{note("n_aaaaaaa1", 60, 0, 960), note("n_aaaaaaa2", 62, 480, 480)}, nil, nil, nil), "V-09"},
		{"bass の重なり", withNotes(1, nil, nil, []string{note("n_aaaaaaa1", 40, 0, 960), note("n_aaaaaaa2", 41, 480, 480)}, nil), "V-09"},
		{"1 パート 1001 個", withNotes(32, nil, longNotes, nil, nil), "V-07"},
		// 項目名は大文字小文字まで同じでないと断る（#112。Go の json は区別しないため、自前で確かめる）
		{"項目名の大文字小文字が違う（一番上）", strings.Replace(initialData, `"tempo":120`, `"Tempo":120`, 1), "V-01"},
		{"項目名の大文字小文字が違う（key の中）", strings.Replace(initialData, `"tonic":"C"`, `"TONIC":"C"`, 1), "V-01"},
		{"項目名の大文字小文字が違う（拍子の中）", strings.Replace(initialData, `"numerator":4`, `"Numerator":4`, 1), "V-01"},
		{"項目名の大文字小文字が違う（パート）", strings.Replace(initialData, `"muted":false,"notes":[]},
{"part":"chord"`, `"Muted":false,"notes":[]},
{"part":"chord"`, 1), "V-01"},
		{"項目名の大文字小文字が違う（音符）", withNotes(1, []string{`{"id":"n_aaaaaaa1","Pitch":60,"start":0,"duration":480,"velocity":100}`}, nil, nil, nil), "V-01"},
		{"同じ項目が大文字小文字違いで 2 つ", strings.Replace(initialData, `"tempo":120`, `"tempo":120,"TEMPO":100`, 1), "V-01"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := song.ValidateData([]byte(tc.data))
			wantReason(t, err, tc.reason)
		})
	}
}

// V-08：JSON 全体は 512KB まで
func TestValidateData_TooBig(t *testing.T) {
	pad := strings.Repeat(" ", song.MaxDataBytes)
	_, err := song.ValidateData([]byte(initialData + pad))
	wantReason(t, err, "V-08")

	_, err = song.ValidateData([]byte(initialData + strings.Repeat(" ", song.MaxDataBytes-len(initialData))))
	require.NoError(t, err, "ちょうど 512KB は通す")
}

func TestValidateTitleAndDescription(t *testing.T) {
	assert.Equal(t, "曲", song.NormalizeTitle("  曲 "))
	require.NoError(t, song.ValidateTitle("あ"))
	require.NoError(t, song.ValidateTitle(strings.Repeat("あ", 50)))
	for _, bad := range []string{"", strings.Repeat("あ", 51)} {
		ae, ok := apperror.As(song.ValidateTitle(bad))
		require.True(t, ok)
		assert.Equal(t, apperror.CodeValidation, ae.Code)
		assert.Equal(t, "title", ae.Details[0].Field)
	}
	require.NoError(t, song.ValidateDescription(""))
	require.NoError(t, song.ValidateDescription(strings.Repeat("あ", 200)))
	ae, ok := apperror.As(song.ValidateDescription(strings.Repeat("あ", 201)))
	require.True(t, ok)
	assert.Equal(t, "description", ae.Details[0].Field)
}

// 音域・ドラムの音は shared/music-codes.json が正解。Go に書き写した値がずれていないか確かめる
func TestRangesMatchSharedMusicCodes(t *testing.T) {
	raw, err := os.ReadFile("../../../../shared/music-codes.json")
	require.NoError(t, err)
	var codes struct {
		Parts []struct {
			Part  string
			Range *struct{ Min, Max int }
		}
		Drums struct{ Sounds []struct{ Pitch int } }
	}
	require.NoError(t, json.Unmarshal(raw, &codes))
	for _, p := range codes.Parts {
		min, max, ok := song.PitchRange(p.Part)
		if p.Range == nil {
			assert.False(t, ok, p.Part)
			continue
		}
		assert.True(t, ok, p.Part)
		assert.Equal(t, p.Range.Min, min, p.Part)
		assert.Equal(t, p.Range.Max, max, p.Part)
	}
	var pitches []int
	for _, s := range codes.Drums.Sounds {
		pitches = append(pitches, s.Pitch)
	}
	assert.ElementsMatch(t, pitches, song.DrumPitches())
}
