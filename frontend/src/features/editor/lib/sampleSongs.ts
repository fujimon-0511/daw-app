// 確認用の曲。音符 4000 個（1000 個 × 4 パート・32 小節）でも重くならないかを見る（#8）
import {
  createInitialSong,
  drumSounds,
  getPartDefinition,
  MAX_NOTES_PER_TRACK,
  MIN_DURATION,
  type Note,
  type Song,
  type Track,
} from "@/lib/song";

/** 各パートに上限（1000 個）まで、32 分音符を並べた 32 小節の曲 */
export function createDenseSong(): Song {
  const base = createInitialSong();
  const tracks = base.tracks.map((track): Track => {
    const range = getPartDefinition(track.part).range;
    const pitches = range
      ? Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i)
      : drumSounds.map((s) => s.pitch);
    const notes = Array.from(
      { length: MAX_NOTES_PER_TRACK },
      (_, i): Note => ({
        id: `n_${track.part[0]}${String(i).padStart(7, "0")}`,
        pitch: pitches[i % pitches.length],
        start: i * MIN_DURATION,
        duration: MIN_DURATION,
        velocity: 100,
      }),
    );
    return { ...track, notes };
  }) as Song["tracks"];
  return { ...base, bars: 32, tracks };
}
