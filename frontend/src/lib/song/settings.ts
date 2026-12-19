// 曲の設定（テンポ・キー・小節数）の範囲と、小節数を変えたときの音符の扱い（01 の 4.1・4.2・5章）。
// 範囲は shared/song.schema.json だけが正解で、ここに書き写さない
import schema from "../../../../shared/song.schema.json";
import { MIN_DURATION, TICKS_PER_BAR } from "./song";
import type { Mode, Note, Song, SongKey, Tonic, Track } from "./types";

const props = schema.properties;

/** テンポ（BPM）の範囲 */
export const TEMPO_RANGE = { min: props.tempo.minimum, max: props.tempo.maximum } as const;
/** 小節数の範囲 */
export const BARS_RANGE = { min: props.bars.minimum, max: props.bars.maximum } as const;
/** 主音の一覧（C から半音ずつ） */
export const TONICS = props.key.properties.tonic.enum as readonly Tonic[];
export const MODES = props.key.properties.mode.enum as readonly Mode[];

/** 整数で範囲の中か */
const inRange = (n: number, r: { min: number; max: number }) =>
  Number.isInteger(n) && n >= r.min && n <= r.max;

export const isValidTempo = (tempo: number) => inRange(tempo, TEMPO_RANGE);
export const isValidBars = (bars: number) => inRange(bars, BARS_RANGE);
export const isValidKey = (key: SongKey) => TONICS.includes(key.tonic) && MODES.includes(key.mode);

/** 小節数を変えたとき、はみ出す音符がどうなるか */
type Fate = "keep" | "shorten" | "remove";

/**
 * 新しい曲の終わり（end tick）に対して、音符がどうなるか（08 の 4章）。
 * 始まりが終わり以降なら消す。終わりをまたぐなら終わりで切る。切ると 60 tick より短くなるなら消す
 */
function fateOf(note: Note, end: number): Fate {
  if (note.start + note.duration <= end) return "keep";
  if (end - note.start < MIN_DURATION) return "remove";
  return "shorten";
}

/** 小節数を bars にしたときに、消える音符と短くなる音符の数 */
export function countOverflowNotes(song: Song, bars: number): { removed: number; shortened: number } {
  const end = bars * TICKS_PER_BAR;
  let removed = 0;
  let shortened = 0;
  for (const track of song.tracks) {
    for (const note of track.notes) {
      const fate = fateOf(note, end);
      if (fate === "remove") removed++;
      if (fate === "shorten") shortened++;
    }
  }
  return { removed, shortened };
}

/** 小節数を bars に変えた曲を返す。はみ出す音符は消すか、終わりで切る（V-03 を守る） */
export function resizeSong(song: Song, bars: number): Song {
  const end = bars * TICKS_PER_BAR;
  const tracks = song.tracks.map((track): Track => {
    const notes: Note[] = [];
    for (const note of track.notes) {
      const fate = fateOf(note, end);
      if (fate === "keep") notes.push(note);
      if (fate === "shorten") notes.push({ ...note, duration: end - note.start });
    }
    return { ...track, notes };
  });
  return { ...song, bars, tracks: tracks as Song["tracks"] };
}
