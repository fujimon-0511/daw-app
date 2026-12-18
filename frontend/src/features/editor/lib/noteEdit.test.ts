import { describe, expect, it } from "vitest";
import { createInitialSong, type Note, type Part, type Song } from "@/lib/song";
import { addNote, deleteNote, moveNote, resizeNote, type EditResult } from "./noteEdit";

const note = (id: string, pitch: number, start: number, duration: number): Note => ({
  id,
  pitch,
  start,
  duration,
  velocity: 100,
});

/** 成功を確かめて曲データを取り出す */
function ok(result: EditResult): Song {
  if (!result.ok) throw new Error(`失敗しました：${result.error}`);
  return result.song;
}

const notesOf = (song: Song, part: Part) => song.tracks.find((t) => t.part === part)!.notes;

/** 指定したパートに音符を並べた曲 */
function songWith(part: Part, notes: Note[]): Song {
  return notes.reduce((s, n) => ok(addNote(s, part, n)), createInitialSong());
}

describe("addNote", () => {
  it("音符を足し、並び順（start → pitch）に並べる", () => {
    const song = songWith("chord", [note("n_00000002", 64, 480, 480), note("n_00000001", 60, 0, 480)]);
    expect(notesOf(song, "chord").map((n) => n.id)).toEqual(["n_00000001", "n_00000002"]);
  });

  it("start・duration・pitch が整数でないときは置かない", () => {
    const song = createInitialSong();
    for (const bad of [
      note("n_00000001", 72.5, 0, 480),
      note("n_00000001", 72, 0.5, 480),
      note("n_00000001", 72, 0, 480.5),
      note("n_00000001", 72, Number.NaN, 480),
    ]) {
      expect(addNote(song, "melody", bad)).toEqual({ ok: false, error: "INVALID_VALUE" });
    }
  });

  it("velocity が 1〜127 の整数でないときは置かない", () => {
    const song = createInitialSong();
    for (const velocity of [0, 128, 64.5, Number.NaN]) {
      const bad = { ...note("n_00000001", 72, 0, 480), velocity };
      expect(addNote(song, "melody", bad)).toEqual({ ok: false, error: "INVALID_VALUE" });
    }
    const good = { ...note("n_00000001", 72, 0, 480), velocity: 1 };
    expect(addNote(song, "melody", good).ok).toBe(true);
  });

  it("元の曲データは書きかえない", () => {
    const before = createInitialSong();
    ok(addNote(before, "melody", note("n_00000001", 72, 0, 480)));
    expect(notesOf(before, "melody")).toEqual([]);
  });

  it("単音のパートでは、前の音符を新しい音符の開始位置までに短くする（01 の 4.5）", () => {
    const song = songWith("melody", [note("n_00000001", 72, 0, 960), note("n_00000002", 74, 480, 480)]);
    expect(notesOf(song, "melody")).toEqual([
      note("n_00000001", 72, 0, 480),
      note("n_00000002", 74, 480, 480),
    ]);
  });

  it("単音のパートで、ほかの音符と同じ開始位置には置かない（ほかの音符を消さない）", () => {
    const song = songWith("bass", [note("n_00000001", 36, 0, 480)]);
    expect(addNote(song, "bass", note("n_00000002", 40, 0, 480))).toEqual({
      ok: false,
      error: "NOTE_OVERLAP",
    });
    expect(notesOf(song, "bass")).toEqual([note("n_00000001", 36, 0, 480)]);
  });

  it("単音のパートで、前の音符が 32 分音符より短くなる所には置かない", () => {
    const song = songWith("melody", [note("n_00000001", 72, 0, 480)]);
    expect(addNote(song, "melody", note("n_00000002", 74, 30, 480))).toEqual({
      ok: false,
      error: "NOTE_OVERLAP",
    });
  });

  it("単音のパートで後ろの音符にぶつかるときは、新しい音符を手前までに短くする", () => {
    const song = songWith("melody", [note("n_00000001", 72, 480, 480), note("n_00000002", 74, 0, 960)]);
    expect(notesOf(song, "melody")).toEqual([
      note("n_00000002", 74, 0, 480),
      note("n_00000001", 72, 480, 480),
    ]);
  });

  it("単音のパートで、短くすると 32 分音符より短くなるときは置かない", () => {
    const song = songWith("melody", [note("n_00000001", 72, 30, 480)]);
    expect(addNote(song, "melody", note("n_00000002", 74, 0, 480))).toEqual({
      ok: false,
      error: "TOO_SHORT",
    });
  });

  it("和音のパートでは違う高さの音符を重ねて置ける", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 1920), note("n_00000002", 64, 0, 1920)]);
    expect(notesOf(song, "chord")).toHaveLength(2);
  });

  it("和音のパートで同じ高さの音符が重なるときは置かない（V-06）", () => {
    const song = songWith("drums", [note("n_00000001", 36, 0, 120)]);
    expect(addNote(song, "drums", note("n_00000002", 36, 60, 120))).toEqual({
      ok: false,
      error: "SAME_PITCH_OVERLAP",
    });
  });

  it("音域の外には置かない（V-04）", () => {
    const song = createInitialSong();
    expect(addNote(song, "melody", note("n_00000001", 40, 0, 480))).toEqual({
      ok: false,
      error: "PITCH_OUT_OF_RANGE",
    });
    expect(addNote(song, "drums", note("n_00000001", 40, 0, 120))).toEqual({
      ok: false,
      error: "PITCH_OUT_OF_RANGE",
    });
  });

  it("曲の外にはみ出す音符は置かない（V-03）", () => {
    const song = createInitialSong(); // 8 小節 = 15360 tick
    expect(addNote(song, "melody", note("n_00000001", 72, 15360 - 240, 480))).toEqual({
      ok: false,
      error: "OUT_OF_SONG",
    });
    expect(addNote(song, "melody", note("n_00000001", 72, -1, 480))).toEqual({
      ok: false,
      error: "OUT_OF_SONG",
    });
  });

  it("32 分音符より短い音符は置かない", () => {
    expect(addNote(createInitialSong(), "melody", note("n_00000001", 72, 0, 59))).toEqual({
      ok: false,
      error: "TOO_SHORT",
    });
  });

  it("1 パート 1000 個を超えては置かない（V-07）", () => {
    const base = createInitialSong();
    base.bars = 32;
    const notes = Array.from({ length: 1000 }, (_, i) =>
      note(`n_${String(i).padStart(8, "0")}`, 36, i * 60, 60),
    );
    base.tracks[3] = { ...base.tracks[3], notes };
    expect(addNote(base, "drums", note("n_zzzzzzzz", 38, 0, 120))).toEqual({
      ok: false,
      error: "TOO_MANY_NOTES",
    });
  });
});

describe("moveNote", () => {
  it("位置と高さを変え、並び順を直す", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 480), note("n_00000002", 64, 480, 480)]);
    const moved = ok(moveNote(song, "chord", "n_00000001", { start: 960, pitch: 67 }));
    expect(notesOf(moved, "chord")).toEqual([
      note("n_00000002", 64, 480, 480),
      note("n_00000001", 67, 960, 480),
    ]);
  });

  it("単音のパートでは、動かした先でも重なりのルールを守る", () => {
    const song = songWith("melody", [note("n_00000001", 72, 0, 960), note("n_00000002", 74, 1920, 480)]);
    const moved = ok(moveNote(song, "melody", "n_00000002", { start: 480, pitch: 74 }));
    expect(notesOf(moved, "melody")).toEqual([
      note("n_00000001", 72, 0, 480),
      note("n_00000002", 74, 480, 480),
    ]);
  });

  it("動かせないときは失敗を返す（元の曲データはそのまま）", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 480), note("n_00000002", 64, 480, 480)]);
    expect(moveNote(song, "chord", "n_00000002", { start: 0, pitch: 60 })).toEqual({
      ok: false,
      error: "SAME_PITCH_OVERLAP",
    });
    expect(moveNote(song, "chord", "n_00000001", { start: 0, pitch: 90 })).toEqual({
      ok: false,
      error: "PITCH_OUT_OF_RANGE",
    });
  });

  it("無い音符は動かせない", () => {
    expect(moveNote(createInitialSong(), "melody", "n_xxxxxxxx", { start: 0, pitch: 72 })).toEqual({
      ok: false,
      error: "NOTE_NOT_FOUND",
    });
  });
});

describe("resizeNote", () => {
  it("長さを変える", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 480)]);
    const resized = ok(resizeNote(song, "chord", "n_00000001", 1920));
    expect(notesOf(resized, "chord")[0].duration).toBe(1920);
  });

  it("単音のパートで後ろの音符にぶつかるときは、その手前までにする", () => {
    const song = songWith("bass", [note("n_00000001", 36, 0, 480), note("n_00000002", 40, 960, 480)]);
    const resized = ok(resizeNote(song, "bass", "n_00000001", 1920));
    expect(notesOf(resized, "bass")[0].duration).toBe(960);
  });

  it("32 分音符より短くはできない", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 480)]);
    expect(resizeNote(song, "chord", "n_00000001", 30)).toEqual({ ok: false, error: "TOO_SHORT" });
  });

  it("曲の外にははみ出せない", () => {
    const song = songWith("chord", [note("n_00000001", 60, 0, 480)]);
    expect(resizeNote(song, "chord", "n_00000001", 15361)).toEqual({
      ok: false,
      error: "OUT_OF_SONG",
    });
  });

  it("無い音符は変えられない", () => {
    expect(resizeNote(createInitialSong(), "chord", "n_xxxxxxxx", 480)).toEqual({
      ok: false,
      error: "NOTE_NOT_FOUND",
    });
  });
});

describe("deleteNote", () => {
  it("音符を消す", () => {
    const song = songWith("drums", [note("n_00000001", 36, 0, 120), note("n_00000002", 38, 480, 120)]);
    const deleted = ok(deleteNote(song, "drums", "n_00000001"));
    expect(notesOf(deleted, "drums").map((n) => n.id)).toEqual(["n_00000002"]);
  });

  it("無い音符は消せない", () => {
    expect(deleteNote(createInitialSong(), "drums", "n_xxxxxxxx")).toEqual({
      ok: false,
      error: "NOTE_NOT_FOUND",
    });
  });
});
