// 保存する前の曲データの整え方のテスト（11 の A-22：音符を start → pitch の順に並べ直す）
import { describe, expect, it } from "vitest";
import { createInitialSong, type Note } from "@/lib/song";
import { toSaveData } from "./toSaveData";

const n = (id: string, start: number, pitch: number): Note => ({ id, pitch, start, duration: 240, velocity: 100 });

describe("toSaveData", () => {
  it("どのパートの音符も start → pitch の順に並べ直す。元の曲は変えない", () => {
    const song = createInitialSong();
    const notes = [n("n_cccccccc", 480, 60), n("n_bbbbbbbb", 0, 67), n("n_aaaaaaaa", 0, 60)];
    song.tracks[0].notes = notes;

    const data = toSaveData(song);

    expect(data.tracks[0].notes.map((x) => x.id)).toEqual(["n_aaaaaaaa", "n_bbbbbbbb", "n_cccccccc"]);
    expect(song.tracks[0].notes).toBe(notes);
    expect(notes[0].id).toBe("n_cccccccc");
  });
});
