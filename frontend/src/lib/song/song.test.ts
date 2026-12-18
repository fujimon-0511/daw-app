import { describe, expect, it } from "vitest";
import { validateSong as validate } from "./schemaForTest";
import { createInitialSong, createNoteId, sortNotes } from "./song";
import { isPitchAllowed } from "./musicCodes";
import type { Note } from "./types";

describe("createInitialSong（01 の 4.8）", () => {
  it("shared/song.schema.json のチェックに通る（V-01）", () => {
    const song = createInitialSong();
    expect(validate(song), JSON.stringify(validate.errors)).toBe(true);
  });

  it("4 パート・テンポ 120・C メジャー・8 小節になる", () => {
    const song = createInitialSong();
    expect(song.tracks.map((t) => [t.part, t.instrument, t.volume])).toEqual([
      ["melody", "lead", 0.8],
      ["chord", "pad", 0.6],
      ["bass", "bass", 0.8],
      ["drums", "drumkit", 0.8],
    ]);
    expect(song.tempo).toBe(120);
    expect(song.key).toEqual({ tonic: "C", mode: "major" });
    expect(song.bars).toBe(8);
  });

  it("呼ぶたびに別の曲データを返す（片方を変えても、もう片方は変わらない）", () => {
    const a = createInitialSong();
    const b = createInitialSong();
    a.tracks[0].notes.push({ id: "n_aaaaaaaa", pitch: 60, start: 0, duration: 480, velocity: 100 });
    expect(b.tracks[0].notes).toEqual([]);
  });

  it("形が崩れた曲データはチェックで弾かれる", () => {
    const song = { ...createInitialSong(), tempo: 300 };
    expect(validate(song)).toBe(false);
  });
});

describe("sortNotes（01 の 4.7）", () => {
  it("start の小さい順、同じなら pitch の低い順に並べる", () => {
    const n = (id: string, start: number, pitch: number): Note => ({
      id,
      pitch,
      start,
      duration: 120,
      velocity: 100,
    });
    const sorted = sortNotes([n("c", 480, 60), n("b", 0, 67), n("a", 0, 60)]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
});

describe("createNoteId（01 の 4.4）", () => {
  it("n_ ＋ 英小文字・数字 8 文字になる", () => {
    expect(createNoteId(new Set())).toMatch(/^n_[a-z0-9]{8}$/);
  });

  it("使用中の ID と重なったら作り直す（V-05）", () => {
    // 1 回目はすべて 0（a）、2 回目からは 0.99（9）
    let calls = 0;
    const random = () => (calls++ < 8 ? 0 : 0.99);
    expect(createNoteId(new Set(["n_aaaaaaaa"]), random)).toBe("n_99999999");
  });
});

describe("isPitchAllowed（V-04）", () => {
  it("音域は shared/music-codes.json に従う", () => {
    expect(isPitchAllowed("melody", 48)).toBe(true);
    expect(isPitchAllowed("melody", 47)).toBe(false);
    expect(isPitchAllowed("bass", 23)).toBe(true);
    expect(isPitchAllowed("drums", 36)).toBe(true);
    expect(isPitchAllowed("drums", 40)).toBe(false);
  });
});
