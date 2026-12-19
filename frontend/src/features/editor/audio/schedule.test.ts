import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import {
  buildSchedule,
  loopRange,
  midiToFrequency,
  outputGain,
  partGain,
  ticksToSeconds,
} from "./schedule";

/** 初期データに音符を足した曲 */
function songWith(change: (song: Song) => void): Song {
  const song = structuredClone(createInitialSong());
  change(song);
  return song;
}

const note = (id: string, pitch: number, start: number, duration = 480, velocity = 127) => ({
  id,
  pitch,
  start,
  duration,
  velocity,
});

describe("ticksToSeconds（01 の 2章）", () => {
  it("テンポ 120 では 1 拍（480 tick）が 0.5 秒", () => {
    expect(ticksToSeconds(480, 120)).toBe(0.5);
    expect(ticksToSeconds(1920, 120)).toBe(2);
  });
  it("テンポを変えると秒も変わる", () => {
    expect(ticksToSeconds(480, 60)).toBe(1);
    expect(ticksToSeconds(480, 240)).toBe(0.25);
  });
});

describe("loopRange", () => {
  it("曲の頭から終わり（小節数 × 1920 tick）まで", () => {
    expect(loopRange(songWith((s) => (s.bars = 32)))).toEqual({ startTick: 0, endTick: 61440 });
    expect(loopRange(songWith((s) => (s.bars = 4)))).toEqual({ startTick: 0, endTick: 7680 });
  });
});

describe("midiToFrequency", () => {
  it("69（A4）は 440Hz、1 オクターブ上は 2 倍", () => {
    expect(midiToFrequency(69)).toBe(440);
    expect(midiToFrequency(81)).toBe(880);
  });
});

describe("音量", () => {
  const melody = createInitialSong().tracks[0];
  it("track.volume をそのまま使う", () => {
    expect(partGain({ ...melody, volume: 0.6 })).toBe(0.6);
  });
  it("鳴らさないパート（M・ほかのパートの S）は 0", () => {
    expect(outputGain({ ...melody, volume: 0.6 }, null)).toBe(0.6);
    expect(outputGain({ ...melody, muted: true }, null)).toBe(0);
    expect(outputGain(melody, "chord")).toBe(0);
    expect(outputGain({ ...melody, muted: true }, "melody")).toBe(0);
  });
});

describe("buildSchedule", () => {
  const song = songWith((s) => {
    s.bars = 2;
    s.tracks[0].notes = [note("n_mel00001", 72, 960), note("n_mel00002", 74, 3600, 960)];
    s.tracks[1].notes = [note("n_chd00001", 60, 0, 1920, 64)];
    s.tracks[3].notes = [note("n_drm00001", 36, 0, 120)];
  });

  it("4 パートの音符を開始の早い順に並べ、velocity を 0〜1 にする", () => {
    const notes = buildSchedule(song, null);
    expect(notes.map((n) => [n.part, n.startTick, n.pitch])).toEqual([
      ["drums", 0, 36],
      ["chord", 0, 60],
      ["melody", 960, 72],
      ["melody", 3600, 74],
    ]);
    expect(notes[1]).toMatchObject({ instrument: "pad", velocity: 64 / 127 });
    expect(notes[0].instrument).toBe("drumkit");
  });

  it("曲の終わり（ループの終わり）をはみ出す音は終わりで切る", () => {
    const last = buildSchedule(song, null).at(-1)!;
    expect(last.durationTicks).toBe(3840 - 3600);
  });

  it("曲の終わりより後ろの音は入れない", () => {
    const shorter = { ...song, bars: 1 };
    expect(buildSchedule(shorter, null).map((n) => n.startTick)).toEqual([0, 0, 960]);
  });

  it("M のパートは入れない", () => {
    const muted = songWith((s) => {
      Object.assign(s, structuredClone(song));
      s.tracks[0].muted = true;
    });
    expect(buildSchedule(muted, null).some((n) => n.part === "melody")).toBe(false);
  });

  it("S のときはそのパートだけ。M は S より優先", () => {
    expect(new Set(buildSchedule(song, "melody").map((n) => n.part))).toEqual(new Set(["melody"]));
    const muted = songWith((s) => {
      Object.assign(s, structuredClone(song));
      s.tracks[0].muted = true;
    });
    expect(buildSchedule(muted, "melody")).toEqual([]);
  });
});
