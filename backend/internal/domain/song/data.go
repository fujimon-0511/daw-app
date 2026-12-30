package song

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"sort"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// 曲データ（01）のチェック V-01〜V-09 と、保存前の並べ替え（01 の 4.7）。
//
// 形の正解は shared/song.schema.json、音域・ドラムの音は shared/music-codes.json。
// Go からは読み込めない場所（backend の外）にあるので、同じ値をここに書き、
// data_test.go（music-codes.json）と schema_sync_test.go（song.schema.json）が食い違っていないか確かめる。

const (
	// MaxDataBytes は V-08：JSON 全体の大きさ
	MaxDataBytes = 512 * 1024
	// MaxNotesPerPart は V-07：1 パートの音符の数
	MaxNotesPerPart = 1000
	// TicksPerBar は 1 小節の長さ（480 × 4。01 の 2章）
	TicksPerBar = 1920
)

// part 名（tracks はこの順に 1 つずつ並ぶ。V-02）
var partOrder = [4]string{"melody", "chord", "bass", "drums"}

type pitchRange struct{ min, max int }

// V-04：パートごとの音域（drums は drumPitches の 15 種類だけ）
var partRanges = map[string]pitchRange{
	"melody": {48, 84},
	"chord":  {48, 79},
	"bass":   {23, 67},
}

var drumPitches = map[int]bool{49: true, 51: true, 46: true, 42: true, 44: true, 50: true, 47: true, 45: true, 41: true, 54: true, 56: true, 39: true, 37: true, 38: true, 36: true}

// V-09：単音のパート
var monoParts = map[string]bool{"melody": true, "bass": true}

var (
	tonics        = map[string]bool{"C": true, "C#": true, "D": true, "D#": true, "E": true, "F": true, "F#": true, "G": true, "G#": true, "A": true, "A#": true, "B": true}
	instrumentRe  = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)
	noteIDRe      = regexp.MustCompile(`^n_[a-z0-9]{8}$`)
	maxSongTicks  = 32 * TicksPerBar
	maxNoteStart  = maxSongTicks - 60
	minNoteLength = 60
)

// PitchRange は、パートの音域（テスト用。drums は ok=false）。
func PitchRange(part string) (min, max int, ok bool) {
	r, ok := partRanges[part]
	return r.min, r.max, ok
}

// DrumPitches は、ドラムに置ける pitch の一覧（テスト用）。
func DrumPitches() []int {
	out := make([]int, 0, len(drumPitches))
	for p := range drumPitches {
		out = append(out, p)
	}
	return out
}

// 保存用の形。フィールドの順番が、保存する JSON の順番になる。必須の項目は、無いことを見分けるためポインターにする。
type data struct {
	SchemaVersion *int     `json:"schemaVersion"`
	Tempo         *int     `json:"tempo"`
	Key           *key     `json:"key"`
	TimeSignature *timeSig `json:"timeSignature"`
	Bars          *int     `json:"bars"`
	Tracks        []*track `json:"tracks"`
}

type key struct {
	Tonic *string `json:"tonic"`
	Mode  *string `json:"mode"`
}

type timeSig struct {
	Numerator   *int `json:"numerator"`
	Denominator *int `json:"denominator"`
}

type track struct {
	Part       *string  `json:"part"`
	Instrument *string  `json:"instrument"`
	Volume     *float64 `json:"volume"`
	Muted      *bool    `json:"muted"`
	Notes      []*note  `json:"notes"`
}

type note struct {
	ID       *string `json:"id"`
	Pitch    *int    `json:"pitch"`
	Start    *int    `json:"start"`
	Duration *int    `json:"duration"`
	Velocity *int    `json:"velocity"`
}

func fail(reason string) error {
	return apperror.Validation(apperror.Detail{Field: "data", Reason: reason})
}

// ValidateData は曲データの JSON を V-01〜V-09 で確かめ、音符を start → pitch の順に並べ直した JSON を返す。
// 通らなければ、最初に見つかった理由（V-01 など）を入れた VALIDATION_ERROR を返す。
func ValidateData(raw []byte) ([]byte, error) {
	if len(raw) > MaxDataBytes {
		return nil, fail("V-08")
	}
	d, err := decode(raw)
	if err != nil || !shapeOK(d) {
		return nil, fail("V-01")
	}
	for _, t := range d.Tracks {
		if len(t.Notes) > MaxNotesPerPart {
			return nil, fail("V-07")
		}
	}
	// V-02：4 つのパートが、決まった順に 1 つずつ（01 の 5章。数が違うのも V-02）
	if len(d.Tracks) != len(partOrder) {
		return nil, fail("V-02")
	}
	for i, t := range d.Tracks {
		if *t.Part != partOrder[i] {
			return nil, fail("V-02")
		}
	}

	limit := *d.Bars * TicksPerBar
	for _, t := range d.Tracks {
		for _, n := range t.Notes {
			if *n.Start+*n.Duration > limit { // V-03
				return nil, fail("V-03")
			}
			if !pitchAllowed(*t.Part, *n.Pitch) { // V-04
				return nil, fail("V-04")
			}
		}
	}
	seen := map[string]bool{} // V-05
	for _, t := range d.Tracks {
		for _, n := range t.Notes {
			if seen[*n.ID] {
				return nil, fail("V-05")
			}
			seen[*n.ID] = true
		}
	}

	for _, t := range d.Tracks {
		sort.SliceStable(t.Notes, func(i, j int) bool {
			a, b := t.Notes[i], t.Notes[j]
			if *a.Start != *b.Start {
				return *a.Start < *b.Start
			}
			return *a.Pitch < *b.Pitch
		})
		if reason := overlap(*t.Part, t.Notes); reason != "" {
			return nil, fail(reason)
		}
	}

	out, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// 曲データの項目名（shared/song.schema.json と同じ）。Go の json は項目名の大文字小文字を区別しないので、
// 読む前に、項目名がこのとおりか（大文字小文字まで）を確かめる（#112）。
var (
	songKeys  = map[string]bool{"schemaVersion": true, "tempo": true, "key": true, "timeSignature": true, "bars": true, "tracks": true}
	keyKeys   = map[string]bool{"tonic": true, "mode": true}
	timeKeys  = map[string]bool{"numerator": true, "denominator": true}
	trackKeys = map[string]bool{"part": true, "instrument": true, "volume": true, "muted": true, "notes": true}
	noteKeys  = map[string]bool{"id": true, "pitch": true, "start": true, "duration": true, "velocity": true}
)

// exactKeys は、raw が JSON のオブジェクトで、項目名がすべて allowed に（大文字小文字まで同じに）入っているかを見る。
// オブジェクトでない値（null など）は、ここでは見ない（形のチェックは decode・shapeOK で行う）。
func exactKeys(raw json.RawMessage, allowed map[string]bool) (map[string]json.RawMessage, bool) {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, true
	}
	for k := range m {
		if !allowed[k] {
			return nil, false
		}
	}
	return m, true
}

// eachExactKeys は、raw が配列なら、その中のオブジェクトすべてを exactKeys で見る。
func eachExactKeys(raw json.RawMessage, allowed map[string]bool) ([]map[string]json.RawMessage, bool) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, true
	}
	out := make([]map[string]json.RawMessage, 0, len(items))
	for _, item := range items {
		m, ok := exactKeys(item, allowed)
		if !ok {
			return nil, false
		}
		out = append(out, m)
	}
	return out, true
}

// namesExact は、曲データの項目名がすべて仕様どおり（大文字小文字まで同じ）かを見る。
func namesExact(raw []byte) bool {
	top, ok := exactKeys(raw, songKeys)
	if !ok {
		return false
	}
	if _, ok := exactKeys(top["key"], keyKeys); !ok {
		return false
	}
	if _, ok := exactKeys(top["timeSignature"], timeKeys); !ok {
		return false
	}
	tracks, ok := eachExactKeys(top["tracks"], trackKeys)
	if !ok {
		return false
	}
	for _, t := range tracks {
		if _, ok := eachExactKeys(t["notes"], noteKeys); !ok {
			return false
		}
	}
	return true
}

// decode は、知らない項目があれば失敗する形で JSON を読む。後ろに余計な文字があっても失敗にする。
// 項目名の大文字小文字が違うときも失敗にする。
func decode(raw []byte) (*data, error) {
	if !namesExact(raw) {
		return nil, errors.New("項目名が仕様と違う")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var d data
	if err := dec.Decode(&d); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, io.ErrUnexpectedEOF
	}
	return &d, nil
}

// shapeOK は V-01：必須の項目がそろい、値が範囲に入っているか（shared/song.schema.json と同じ決まり）。
func shapeOK(d *data) bool {
	if d.SchemaVersion == nil || *d.SchemaVersion != 1 ||
		d.Tempo == nil || *d.Tempo < 40 || *d.Tempo > 240 ||
		d.Bars == nil || *d.Bars < 1 || *d.Bars > 32 ||
		d.Key == nil || d.Key.Tonic == nil || !tonics[*d.Key.Tonic] ||
		d.Key.Mode == nil || (*d.Key.Mode != "major" && *d.Key.Mode != "minor") ||
		d.TimeSignature == nil || d.TimeSignature.Numerator == nil || *d.TimeSignature.Numerator != 4 ||
		d.TimeSignature.Denominator == nil || *d.TimeSignature.Denominator != 4 ||
		d.Tracks == nil {
		return false
	}
	for _, t := range d.Tracks {
		if t == nil || t.Part == nil || !isPart(*t.Part) ||
			t.Instrument == nil || !instrumentRe.MatchString(*t.Instrument) ||
			t.Volume == nil || *t.Volume < 0 || *t.Volume > 1 ||
			t.Muted == nil || t.Notes == nil {
			return false
		}
		for _, n := range t.Notes {
			if n == nil || n.ID == nil || !noteIDRe.MatchString(*n.ID) ||
				n.Pitch == nil || *n.Pitch < 0 || *n.Pitch > 127 ||
				n.Start == nil || *n.Start < 0 || *n.Start > maxNoteStart ||
				n.Duration == nil || *n.Duration < minNoteLength || *n.Duration > maxSongTicks ||
				n.Velocity == nil || *n.Velocity < 1 || *n.Velocity > 127 {
				return false
			}
		}
	}
	return true
}

func isPart(p string) bool {
	for _, name := range partOrder {
		if p == name {
			return true
		}
	}
	return false
}

func pitchAllowed(part string, pitch int) bool {
	if part == "drums" {
		return drumPitches[pitch]
	}
	r := partRanges[part]
	return pitch >= r.min && pitch <= r.max
}

// overlap は、並べ替えたあとの音符で、V-06（同じ高さの重なり）と V-09（単音のパートの重なり）を探す。
// 音符の終わりと次の始まりが同じ位置なら、重なっていない。
func overlap(part string, notes []*note) string {
	endByPitch := map[int]int{}
	lastEnd := 0
	for _, n := range notes {
		start, end := *n.Start, *n.Start+*n.Duration
		if monoParts[part] && start < lastEnd {
			return "V-09"
		}
		if e, ok := endByPitch[*n.Pitch]; ok && start < e {
			return "V-06"
		}
		endByPitch[*n.Pitch] = end
		if end > lastEnd {
			lastEnd = end
		}
	}
	return ""
}
