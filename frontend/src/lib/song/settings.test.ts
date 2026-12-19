import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "./index";
import {
  BARS_RANGE,
  countOverflowNotes,
  isValidBars,
  isValidKey,
  isValidTempo,
  resizeSong,
  TEMPO_RANGE,
  TONICS,
} from "./settings";

describe("曲の設定の範囲（01 の 4.1・4.2。song.schema.json から読む）", () => {
  it("テンポは 40〜240、小節数は 1〜32 の整数だけ", () => {
    expect(TEMPO_RANGE).toEqual({ min: 40, max: 240 });
    expect(BARS_RANGE).toEqual({ min: 1, max: 32 });
    expect([40, 240].map(isValidTempo)).toEqual([true, true]);
    expect([39, 241, 120.5, NaN].map(isValidTempo)).toEqual([false, false, false, false]);
    expect([1, 32].map(isValidBars)).toEqual([true, true]);
    expect([0, 33, 2.5].map(isValidBars)).toEqual([false, false, false]);
  });

  it("キーは 12 の主音（# で表す）と major・minor だけ", () => {
    expect(TONICS).toHaveLength(12);
    expect(isValidKey({ tonic: "F#", mode: "minor" })).toBe(true);
    // @ts-expect-error 範囲外の値を入れたとき
    expect(isValidKey({ tonic: "Gb", mode: "major" })).toBe(false);
    // @ts-expect-error 範囲外の値を入れたとき
    expect(isValidKey({ tonic: "C", mode: "dorian" })).toBe(false);
  });
});

/** 2 小節目の終わり（3840 tick）の前後に音符を置いた曲 */
function song(): Song {
  const s = structuredClone(createInitialSong());
  s.bars = 4;
  s.tracks[0].notes = [
    { id: "n_keep0001", pitch: 72, start: 3360, duration: 480, velocity: 100 }, // ちょうど終わりまで
    { id: "n_cut00001", pitch: 74, start: 3600, duration: 480, velocity: 100 }, // またぐ → 切る
    { id: "n_gone0001", pitch: 76, start: 3840, duration: 480, velocity: 100 }, // 終わりから → 消す
  ];
  s.tracks[1].notes = [
    { id: "n_tiny0001", pitch: 60, start: 3800, duration: 480, velocity: 100 }, // 切ると 40 tick → 消す
  ];
  return s;
}

describe("小節数を減らしたときの音符（08 の 4章）", () => {
  it("始まりが新しい終わり以降と、切ると 60 tick より短くなる音符は消す。またぐ音符は終わりで切る", () => {
    expect(countOverflowNotes(song(), 2)).toEqual({ removed: 2, shortened: 1 });
    const resized = resizeSong(song(), 2);
    expect(resized.bars).toBe(2);
    expect(resized.tracks[0].notes.map((n) => [n.id, n.duration])).toEqual([
      ["n_keep0001", 480],
      ["n_cut00001", 240],
    ]);
    expect(resized.tracks[1].notes).toEqual([]);
  });

  it("はみ出す音符が無ければ数は 0 で、増やすときは音符を変えない", () => {
    expect(countOverflowNotes(song(), 3)).toEqual({ removed: 0, shortened: 0 });
    const s = song();
    expect(resizeSong(s, 8).tracks[0].notes).toEqual(s.tracks[0].notes);
  });
});
