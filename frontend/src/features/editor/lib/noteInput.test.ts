import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import { createEditorStore } from "../store/editorStore";
import { cellAt, keyAt, noteAt, pressCell, snapToGrid, type CellView } from "./noteInput";
import { KEYBOARD_WIDTH, ROW_HEIGHT, rowsOf, RULER_HEIGHT } from "./pianoRollLayout";

const melodyRows = rowsOf("melody");
const view: CellView = { scrollLeft: 0, scrollTop: 0, rows: melodyRows, rowHeight: ROW_HEIGHT, bars: 8 };

const melodyNotes = (song: Song) => song.tracks.find((t) => t.part === "melody")!.notes;

function setup(tool: "draw" | "select" | "erase" = "draw") {
  const store = createEditorStore({ song: createInitialSong(), random: () => 0.5 });
  store.getState().setTool(tool);
  return store;
}

describe("cellAt", () => {
  it("座標から行の高さと tick を出す。スクロール分もずらす", () => {
    expect(cellAt(KEYBOARD_WIDTH, RULER_HEIGHT, view)).toEqual({ pitch: melodyRows[0].pitch, tick: 0 });
    // 1 小節 170px = 1920 tick、1 行 26px
    expect(cellAt(KEYBOARD_WIDTH + 85, RULER_HEIGHT + 26 * 2 + 1, view)).toEqual({
      pitch: melodyRows[2].pitch,
      tick: 960,
    });
    expect(
      cellAt(KEYBOARD_WIDTH, RULER_HEIGHT, { ...view, scrollLeft: 170, scrollTop: 26 }),
    ).toEqual({ pitch: melodyRows[1].pitch, tick: 1920 });
  });

  it("鍵盤・小節番号の上、音域の外（行の下）、曲の外は null", () => {
    expect(cellAt(KEYBOARD_WIDTH - 1, 100, view)).toBeNull();
    expect(cellAt(100, RULER_HEIGHT - 1, view)).toBeNull();
    expect(cellAt(100, RULER_HEIGHT + melodyRows.length * ROW_HEIGHT, view)).toBeNull();
    expect(cellAt(KEYBOARD_WIDTH + 8 * 170, 100, view)).toBeNull();
  });
});

describe("keyAt（左の鍵盤を押したときの音の高さ）", () => {
  it("鍵盤の上なら、その行の高さを返す。縦のスクロール分もずらす", () => {
    expect(keyAt(0, RULER_HEIGHT, view)).toBe(melodyRows[0].pitch);
    expect(keyAt(KEYBOARD_WIDTH - 1, RULER_HEIGHT + 26 * 2 + 1, view)).toBe(melodyRows[2].pitch);
    expect(keyAt(10, RULER_HEIGHT, { ...view, scrollTop: 26, scrollLeft: 500 })).toBe(
      melodyRows[1].pitch,
    );
  });

  it("鍵盤の外（マス目の上）、小節番号の上、行の外は null", () => {
    expect(keyAt(KEYBOARD_WIDTH, 100, view)).toBeNull();
    expect(keyAt(10, RULER_HEIGHT - 1, view)).toBeNull();
    expect(keyAt(10, RULER_HEIGHT + melodyRows.length * ROW_HEIGHT, view)).toBeNull();
  });
});

describe("snapToGrid・noteAt", () => {
  it("1/16（120 tick）の左端に合わせる", () => {
    expect(snapToGrid(0)).toBe(0);
    expect(snapToGrid(119)).toBe(0);
    expect(snapToGrid(250)).toBe(240);
  });

  it("音符の始まりから終わりの手前までが当たり", () => {
    const notes = [{ id: "n1", pitch: 60, start: 240, duration: 120, velocity: 100 }];
    expect(noteAt(notes, { pitch: 60, tick: 240 })?.id).toBe("n1");
    expect(noteAt(notes, { pitch: 60, tick: 359 })?.id).toBe("n1");
    expect(noteAt(notes, { pitch: 60, tick: 360 })).toBeUndefined();
    expect(noteAt(notes, { pitch: 61, tick: 240 })).toBeUndefined();
  });
});

describe("pressCell", () => {
  it("「書く」で空いたマス目を押すと、グリッドに合わせて 1/16 の音符を置く", () => {
    const store = setup("draw");
    const result = pressCell(store.getState(), { pitch: 64, tick: 250 }, "primary");
    expect(result?.ok).toBe(true);
    expect(melodyNotes(store.getState().song)).toEqual([
      expect.objectContaining({ pitch: 64, start: 240, duration: 120, velocity: 100 }),
    ]);
  });

  it("「書く」で音符の上を押しても何もしない", () => {
    const store = setup("draw");
    pressCell(store.getState(), { pitch: 64, tick: 0 }, "primary");
    expect(pressCell(store.getState(), { pitch: 64, tick: 60 }, "primary")).toBeNull();
    expect(melodyNotes(store.getState().song)).toHaveLength(1);
  });

  it("音域の外には置けない", () => {
    const store = setup("draw");
    const result = pressCell(store.getState(), { pitch: 20, tick: 0 }, "primary");
    expect(result).toEqual({ ok: false, error: "PITCH_OUT_OF_RANGE" });
    expect(melodyNotes(store.getState().song)).toHaveLength(0);
  });

  it("「消す」で音符を押すと消える。空いたマス目では何もしない", () => {
    const store = setup("draw");
    pressCell(store.getState(), { pitch: 64, tick: 0 }, "primary");
    store.getState().setTool("erase");
    expect(pressCell(store.getState(), { pitch: 64, tick: 480 }, "primary")).toBeNull();
    expect(pressCell(store.getState(), { pitch: 64, tick: 30 }, "primary")?.ok).toBe(true);
    expect(melodyNotes(store.getState().song)).toHaveLength(0);
  });

  it("右クリックは道具に関係なく音符を消す", () => {
    const store = setup("draw");
    pressCell(store.getState(), { pitch: 64, tick: 0 }, "primary");
    expect(pressCell(store.getState(), { pitch: 64, tick: 0 }, "secondary")?.ok).toBe(true);
    expect(melodyNotes(store.getState().song)).toHaveLength(0);
  });

  it("「選ぶ」の左クリックは何もしない（#10）", () => {
    const store = setup("select");
    expect(pressCell(store.getState(), { pitch: 64, tick: 0 }, "primary")).toBeNull();
  });
});
