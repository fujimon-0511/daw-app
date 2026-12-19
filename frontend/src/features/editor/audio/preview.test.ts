import { describe, expect, it } from "vitest";
import { createInitialSong, type Part, type Song } from "@/lib/song";
import { createPlayer } from "./player";
import {
  PREVIEW_INTERVAL_MS,
  PREVIEW_SECONDS,
  previewNoteOf,
  shouldPreviewAgain,
} from "./preview";
import { createPreviewer } from "./previewer";
import { midiToFrequency } from "./schedule";
import { createToneForTest } from "./toneForTest";

function song(): Song {
  return structuredClone(createInitialSong());
}

const trackOf = (s: Song, part: Part) => s.tracks.find((t) => t.part === part)!;

describe("previewNoteOf（置いた音・押した鍵盤の音を何で鳴らすか）", () => {
  it("そのパートの音色で、押した高さを短く（PREVIEW_SECONDS）鳴らす。音量はパートの音量", () => {
    const s = song();
    trackOf(s, "bass").volume = 0.5;
    expect(previewNoteOf(s, "bass", 40, null)).toEqual({
      part: "bass",
      instrument: trackOf(s, "bass").instrument,
      pitch: 40,
      seconds: PREVIEW_SECONDS,
      velocity: 100 / 127,
      gain: 0.5,
    });
  });

  it("velocity を渡せば、その強さで鳴らす", () => {
    expect(previewNoteOf(song(), "melody", 72, null, 64)?.velocity).toBe(64 / 127);
  });

  it("鳴らす長さは短い（0.5 秒以下）", () => {
    expect(PREVIEW_SECONDS).toBeGreaterThan(0);
    expect(PREVIEW_SECONDS).toBeLessThanOrEqual(0.5);
  });

  it("M（消音）のパートは鳴らさない", () => {
    const s = song();
    trackOf(s, "melody").muted = true;
    expect(previewNoteOf(s, "melody", 72, null)).toBeNull();
  });

  it("ほかのパートが S（ソロ）なら鳴らさない。M は S より優先（isAudible と同じ）", () => {
    const s = song();
    expect(previewNoteOf(s, "melody", 72, "drums")).toBeNull();
    expect(previewNoteOf(s, "melody", 72, "melody")).not.toBeNull();
    trackOf(s, "melody").muted = true;
    expect(previewNoteOf(s, "melody", 72, "melody")).toBeNull();
  });

  it("ドラムはドラムの音色（打楽器の音）で、押した行の音を鳴らす", () => {
    const s = song();
    expect(previewNoteOf(s, "drums", 36, null)).toMatchObject({
      instrument: "drumkit",
      pitch: 36,
    });
  });
});

describe("shouldPreviewAgain（ドラッグ中に鳴らしすぎない）", () => {
  it("まだ鳴らしていなければ鳴らす", () => {
    expect(shouldPreviewAgain(null, 60, 0)).toBe(true);
  });

  it("前に鳴らしたのと同じ高さなら鳴らさない（横に動かしただけ）", () => {
    expect(shouldPreviewAgain({ pitch: 60, at: 0 }, 60, 10_000)).toBe(false);
  });

  it("高さが変わっても、前に鳴らしてから PREVIEW_INTERVAL_MS たっていなければ鳴らさない", () => {
    const last = { pitch: 60, at: 1000 };
    expect(shouldPreviewAgain(last, 61, 1000 + PREVIEW_INTERVAL_MS - 1)).toBe(false);
    expect(shouldPreviewAgain(last, 61, 1000 + PREVIEW_INTERVAL_MS)).toBe(true);
  });
});

describe("createPreviewer（Tone は偽物）", () => {
  it("今の時刻に、パートの音色で鳴らす", () => {
    const { T, nodes } = createToneForTest();
    const previewer = createPreviewer(T);
    previewer.play(previewNoteOf(song(), "melody", 69, null)!);
    const played = nodes.flatMap((n) => n.played);
    expect(played).toEqual([
      { note: midiToFrequency(69), duration: PREVIEW_SECONDS, time: 0, velocity: 100 / 127 },
    ]);
  });

  it("ドラムは打楽器の音（キックは 50Hz の膜の音）で鳴らす", () => {
    const { T, nodes } = createToneForTest();
    createPreviewer(T).play(previewNoteOf(song(), "drums", 36, null)!);
    const played = nodes.flatMap((n) => n.played);
    expect(played).toHaveLength(1);
    expect(played[0].note).toBe(50);
  });

  it("再生の部品とは別の音色を使い、Transport（再生の予定）には触らない", () => {
    const { T, nodes, transport, events } = createToneForTest();
    const s = song();
    trackOf(s, "melody").notes = [
      { id: "n_mel00001", pitch: 72, start: 0, duration: 480, velocity: 100 },
    ];
    const player = createPlayer(T, { song: s, soloPart: null, loop: true }, () => {});
    player.play();
    const playerNodes = [...nodes];
    const scheduled = events.length;

    createPreviewer(T).play(previewNoteOf(s, "melody", 72, null)!);

    expect(playerNodes.every((n) => n.played.length === 0)).toBe(true);
    expect(nodes.slice(playerNodes.length).some((n) => n.played.length === 1)).toBe(true);
    expect(events).toHaveLength(scheduled);
    expect(transport.state).toBe("started");
  });

  it("音を出せない状態（start 前）なら、その場で Tone.start を呼ぶ。出せる状態なら呼ばない", () => {
    const { T, tone } = createToneForTest();
    const previewer = createPreviewer(T);
    previewer.play(previewNoteOf(song(), "melody", 72, null)!);
    expect(tone.startCalls).toBe(1);
    tone.contextState = "running";
    previewer.play(previewNoteOf(song(), "melody", 74, null)!);
    expect(tone.startCalls).toBe(1);
  });

  it("Tone.start が失敗しても、エラーにしない", async () => {
    const { T, tone } = createToneForTest();
    tone.start = () => Promise.reject(new Error("not allowed"));
    expect(() => createPreviewer(T).play(previewNoteOf(song(), "melody", 72, null)!)).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  it("音色は使い回す（同じパートを 2 回鳴らしても作り直さない）。dispose で片づける", () => {
    const { T, nodes } = createToneForTest();
    const previewer = createPreviewer(T);
    previewer.play(previewNoteOf(song(), "melody", 72, null)!);
    const count = nodes.length;
    previewer.play(previewNoteOf(song(), "melody", 74, null)!);
    expect(nodes).toHaveLength(count);
    expect(() => previewer.dispose()).not.toThrow();
  });
});
