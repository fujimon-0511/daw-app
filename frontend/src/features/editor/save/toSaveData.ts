// 保存する前に曲データを整える（11 の A-22：音符を start → pitch の順に並べ直す）。元の曲は変えない
import { sortNotes, type Song } from "@/lib/song";

export function toSaveData(song: Song): Song {
  const tracks = song.tracks.map((t) => ({ ...t, notes: sortNotes(t.notes) }));
  return { ...song, tracks: tracks as Song["tracks"] };
}
