import { describe, expect, it } from "vitest";
import { createInitialSong, type Note, type Part } from "@/lib/song";
import { validateSong } from "@/lib/song/schemaForTest";
import { PART_COLORS } from "../components/PartList";
import { drawPianoRoll, type Ctx, type PianoRollView } from "./drawPianoRoll";
import {
  contentSize,
  initialScrollTop,
  KEYBOARD_WIDTH,
  ROW_HEIGHT,
  rowHeightOf,
  rowsOf,
  RULER_HEIGHT,
} from "./pianoRollLayout";
import { createDenseSong } from "./sampleSongs";

/** 何もしない偽の Canvas。fillText で書いた文字だけ覚える */
function fakeCtx() {
  const texts: string[] = [];
  const noop = () => {};
  const ctx = {
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    setLineDash: noop,
    fillText: (text: string) => texts.push(text),
  } as unknown as Ctx;
  return { ctx, texts };
}

function view(part: Part, over: Partial<PianoRollView> = {}): PianoRollView {
  const song = createInitialSong();
  return {
    width: 680,
    height: 600,
    scrollLeft: 0,
    scrollTop: 0,
    rows: rowsOf(part),
    rowHeight: ROW_HEIGHT,
    bars: song.bars,
    tracks: song.tracks,
    selectedPart: part,
    colors: PART_COLORS,
    ...over,
  };
}

describe("rowsOf（02 の 4.2）", () => {
  it("音域の行だけを、上が高い音の順に並べる", () => {
    const rows = rowsOf("melody");
    expect(rows).toHaveLength(37);
    expect(rows[0].pitch).toBe(84);
    expect(rows.at(-1)!.pitch).toBe(48);
    expect(rowsOf("chord")).toHaveLength(32);
    expect(rowsOf("bass")).toHaveLength(45);
  });

  it("鍵盤には C の行だけ音名を書き、黒鍵を見分ける", () => {
    const rows = rowsOf("melody");
    expect(rows.filter((r) => r.label).map((r) => r.label)).toEqual(["C6", "C5", "C4", "C3"]);
    expect(rows.find((r) => r.pitch === 61)!.black).toBe(true);
    expect(rows.find((r) => r.pitch === 60)!.black).toBe(false);
  });

  it("ドラムは 15 種類の音の名前を並べ、行の高さをピアノロールに合わせて広げる", () => {
    const rows = rowsOf("drums");
    expect(rows).toHaveLength(15);
    expect(rows[0].label).toBe("クラッシュ");
    expect(rows.at(-1)!.label).toBe("キック");
    expect(rowHeightOf("drums", RULER_HEIGHT + 15 * 40)).toBe(40);
    expect(rowHeightOf("drums", 100)).toBe(ROW_HEIGHT);
    expect(rowHeightOf("melody", 1000)).toBe(ROW_HEIGHT);
  });
});

describe("contentSize", () => {
  it("横は小節数（最大 32 小節）、縦は行の数で決まる", () => {
    expect(contentSize(32, 37, 26)).toEqual({
      width: KEYBOARD_WIDTH + 32 * 170,
      height: RULER_HEIGHT + 37 * 26,
    });
  });
});

describe("initialScrollTop（06 の 5.3）", () => {
  const rows = rowsOf("melody");
  const top = (notes: Note[]) => initialScrollTop("melody", notes, rows, 26, 300);
  const rowAtCenter = (scrollTop: number) =>
    rows[Math.floor((scrollTop + 150 - RULER_HEIGHT) / 26)].pitch;

  it("音符が無ければ、02 の 4.2 の中心（メロディは C5）を真ん中に出す", () => {
    expect(rowAtCenter(top([]))).toBe(72);
  });

  it("音符があれば、そのあたりを真ん中に出す", () => {
    const n = (pitch: number): Note => ({ id: "n_00000001", pitch, start: 0, duration: 480, velocity: 100 });
    expect(rowAtCenter(top([n(60), n(64)]))).toBe(62);
  });

  it("はみ出さない", () => {
    const n = (pitch: number): Note => ({ id: "n_00000001", pitch, start: 0, duration: 480, velocity: 100 });
    expect(top([n(84)])).toBe(0);
    expect(top([n(48)])).toBe(RULER_HEIGHT + 37 * 26 - 300);
  });
});

describe("drawPianoRoll", () => {
  it("小節番号と鍵盤の音名を書く", () => {
    const { ctx, texts } = fakeCtx();
    drawPianoRoll(ctx, view("melody", { scrollTop: 10 * 26 }));
    expect(texts).toEqual(expect.arrayContaining(["1", "2", "3", "4", "C5", "C4"]));
  });

  it("確認用の曲（音符 4000 個）はスキーマに通る", () => {
    const song = createDenseSong();
    expect(song.tracks.flatMap((t) => t.notes)).toHaveLength(4000);
    expect(validateSong(song)).toBe(true);
  });

  it("音符 4000 個でも、見えている音符だけを描く", () => {
    const song = createDenseSong();
    const { ctx } = fakeCtx();
    const base = { bars: song.bars, tracks: song.tracks };
    const drawn = drawPianoRoll(ctx, view("melody", { ...base, scrollLeft: 170 * 10 }));
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(200);

    // 1 回の描画が十分に速い（目安：60 回描いても 1 秒かからない）
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) {
      drawPianoRoll(ctx, view("chord", { ...base, scrollLeft: i * 90, scrollTop: i * 5 }));
    }
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("ドラムを編集しているときは、ほかのパートの音符を重ねない（06 の 5.2）", () => {
    const song = createDenseSong();
    const { ctx } = fakeCtx();
    const drumsOnly = { ...song, tracks: song.tracks.map((t) => (t.part === "drums" ? t : { ...t, notes: [] })) };
    const v = { bars: song.bars, rowHeight: 40 };
    expect(drawPianoRoll(ctx, view("drums", { ...v, tracks: song.tracks }))).toBe(
      drawPianoRoll(ctx, view("drums", { ...v, tracks: drumsOnly.tracks })),
    );
  });

  it("「他のパートを薄く表示」を外すと、編集中のパートだけ描く", () => {
    const song = createDenseSong();
    const { ctx } = fakeCtx();
    const melodyOnly = song.tracks.map((t) => (t.part === "melody" ? t : { ...t, notes: [] }));
    const v = { bars: song.bars, scrollTop: 300 };
    const all = drawPianoRoll(ctx, view("melody", { ...v, tracks: song.tracks }));
    const hidden = drawPianoRoll(ctx, view("melody", { ...v, tracks: song.tracks, showOthers: false }));
    expect(hidden).toBe(drawPianoRoll(ctx, view("melody", { ...v, tracks: melodyOnly })));
    expect(hidden).toBeLessThan(all);
  });
});

describe("drawPianoRoll のドラッグ中（#10）と行の線", () => {
  it("ドラッグ中の音符は元の場所に描かず、今の位置に黄土の枠で描く", () => {
    const note: Note = { id: "n_drag0001", pitch: 72, start: 0, duration: 480, velocity: 100 };
    const song = createInitialSong();
    const tracks = song.tracks.map((t) => (t.part === "melody" ? { ...t, notes: [note] } : t));
    const rects: { x: number; color: string }[] = [];
    const { ctx } = fakeCtx();
    const recorder = ctx as unknown as Record<string, unknown>;
    recorder.strokeRect = (x: number) => rects.push({ x, color: String(recorder.strokeStyle) });

    const drawn = drawPianoRoll(ctx, view("melody", { tracks, dragging: { ...note, start: 960 } }));
    expect(drawn).toBe(1);
    const noteRects = rects.filter((r) => r.x > KEYBOARD_WIDTH);
    expect(noteRects).toEqual([{ x: KEYBOARD_WIDTH + 85 + 0.5, color: "#b8860b" }]);
  });

  it("曲が見えている所より左にあっても、行の線を鍵盤より左に引かない", () => {
    const xs: number[] = [];
    const { ctx } = fakeCtx();
    (ctx as unknown as Record<string, unknown>).lineTo = (x: number) => xs.push(x);
    drawPianoRoll(ctx, view("melody", { scrollLeft: 8 * 170 + 500 }));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(KEYBOARD_WIDTH - 1);
  });
});


describe("drawPianoRoll の置く途中の音符（#75）", () => {
  it("曲に無い仮の音符を、薄く 1 つ足して描く", () => {
    const note = { id: "", pitch: 64, start: 0, duration: 480, velocity: 100 };
    const ctx = fakeCtx().ctx;
    const v = view("melody");
    expect(drawPianoRoll(ctx, { ...v, placing: note })).toBe(drawPianoRoll(ctx, v) + 1);
  });
});
