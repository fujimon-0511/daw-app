// 曲データの共通処理：tick の定数・初期データ・並び順・音符 ID（01 の 2章・4章）
import { getPartDefinition } from "./musicCodes";
import { PARTS, type Note, type Song, type Track } from "./types";

/** 4 分音符 1 つ分の tick 数 */
export const PPQ = 480;
/** 1 小節（4/4）の tick 数 */
export const TICKS_PER_BAR = PPQ * 4;
/** 音符のいちばん短い長さ（32 分音符） */
export const MIN_DURATION = 60;
/** 1 パートに置ける音符の数の上限（V-07） */
export const MAX_NOTES_PER_TRACK = 1000;
/** 新しい音符の音の強さ */
export const DEFAULT_VELOCITY = 100;

/** パートごとの初期の音量（01 の 4.8） */
const DEFAULT_VOLUME: Record<Track["part"], number> = {
  melody: 0.8,
  chord: 0.6,
  bass: 0.8,
  drums: 0.8,
};

/** 新しく曲を作ったときの初期データ（01 の 4.8） */
export function createInitialSong(): Song {
  const tracks = PARTS.map(
    (part): Track => ({
      part,
      instrument: getPartDefinition(part).defaultInstrument,
      volume: DEFAULT_VOLUME[part],
      muted: false,
      notes: [],
    }),
  ) as Song["tracks"];

  return {
    schemaVersion: 1,
    tempo: 120,
    key: { tonic: "C", mode: "major" },
    timeSignature: { numerator: 4, denominator: 4 },
    bars: 8,
    tracks,
  };
}

/** 曲の長さ（tick） */
export function songLengthTicks(song: Song): number {
  return song.bars * TICKS_PER_BAR;
}

/** 並び順（01 の 4.7）：start の小さい順 → 同じなら pitch の低い順 */
export function sortNotes(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * 音符の ID を作る（`n_` ＋ 英小文字・数字 8 文字。01 の 4.4）。
 * 使用中の ID と重ならないまで作り直す（V-05）。random はテストで差し替える
 */
export function createNoteId(
  usedIds: ReadonlySet<string>,
  random: () => number = Math.random,
): string {
  for (;;) {
    let id = "n_";
    for (let i = 0; i < 8; i++) {
      id += ID_CHARS[Math.floor(random() * ID_CHARS.length)];
    }
    if (!usedIds.has(id)) return id;
  }
}

/** 曲の中で使っている音符 ID */
export function collectNoteIds(song: Song): Set<string> {
  return new Set(song.tracks.flatMap((t) => t.notes.map((n) => n.id)));
}
