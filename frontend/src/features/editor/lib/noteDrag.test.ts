import { describe, expect, it } from "vitest";
import { createInitialSong, type Song } from "@/lib/song";
import { createEditorStore } from "../store/editorStore";
import { dragCellAt, dragTo, finishDrag, grabAt, settledPreview, startDrag, startPlace } from "./noteDrag";
import type { CellView } from "./noteInput";
import { KEYBOARD_WIDTH, ROW_HEIGHT, rowsOf } from "./pianoRollLayout";

const rows = rowsOf("melody");
const view: CellView = { scrollLeft: 0, scrollTop: 0, rows, rowHeight: ROW_HEIGHT, bars: 8 };
const melodyNotes = (song: Song) => song.tracks.find((t) => t.part === "melody")!.notes;
const pitch = rows[5].pitch;

/** 毎回ちがう乱数（音符 ID が重ならないように） */
const seq = () => {
  let seed = 0;
  return () => (seed += 0.13) % 1;
};

/** 2 拍目（480 tick）から 4 分音符（480 tick = 42.5px）の音符が 1 つある状態 */
function setup(tool: "draw" | "select" | "erase" = "draw") {
  const store = createEditorStore({ song: createInitialSong(), random: seq() });
  store.getState().setTool(tool);
  const added = store.getState().addNote({ pitch, start: 480, duration: 480 });
  if (!added.ok) throw new Error(added.error);
  return { store, id: added.id };
}
// 音符の左端は 44 + 42.5 = 86.5px、右端は 129px
const NOTE_RIGHT = KEYBOARD_WIDTH + 85;

describe("grabAt", () => {
  it("右端の内側 6px は長さ、ほかは移動、音符から離れた所は null", () => {
    const { store } = setup();
    const notes = melodyNotes(store.getState().song);
    expect(grabAt(notes, { pitch, tick: 700 }, NOTE_RIGHT - 20, 0)?.mode).toBe("move");
    expect(grabAt(notes, { pitch, tick: 950 }, NOTE_RIGHT - 3, 0)?.mode).toBe("resize");
    expect(grabAt(notes, { pitch, tick: 1060 }, NOTE_RIGHT + 6, 0)).toBeNull();
  });

  // #74：端の線をねらうと、少し右（音符の外）を押しやすい。外側の少しも「長さ」のつかみ所にする
  it("右端のすぐ外側（3px まで）も長さのつかみ所になり、つかんだ音符を返す", () => {
    const { store, id } = setup();
    const notes = melodyNotes(store.getState().song);
    const grab = grabAt(notes, { pitch, tick: 1000 }, NOTE_RIGHT + 3, 0);
    expect(grab?.mode).toBe("resize");
    expect(grab?.note.id).toBe(id);
    // 別の高さの行では反応しない
    expect(grabAt(notes, { pitch: pitch - 1, tick: 1000 }, NOTE_RIGHT + 3, 0)).toBeNull();
  });

  it("すぐ後ろに音符がつながっているときは、後ろの音符の上は移動のまま", () => {
    const next = { id: "n_b", pitch, start: 960, duration: 480, velocity: 100 };
    const { store } = setup();
    const notes = [...melodyNotes(store.getState().song), next];
    const grab = grabAt(notes, { pitch, tick: 1000 }, NOTE_RIGHT + 3, 0);
    expect(grab?.note.id).toBe("n_b");
    expect(grab?.mode).toBe("move");
  });

  it("短い音符は、つかみ所を幅の 1/3 にする", () => {
    const note = { id: "n_a", pitch, start: 0, duration: 120, velocity: 100 }; // 幅 10.6px
    expect(grabAt([note], { pitch, tick: 60 }, KEYBOARD_WIDTH + 5, 0)?.mode).toBe("move");
    expect(grabAt([note], { pitch, tick: 110 }, KEYBOARD_WIDTH + 9, 0)?.mode).toBe("resize");
    // 外側の 3px も使えるので、16 分音符でも合わせて 6px ほどつかめる
    expect(grabAt([note], { pitch, tick: 150 }, KEYBOARD_WIDTH + 13, 0)?.mode).toBe("resize");
    // それより右（すぐ右のマスの残り）は null ＝ 続けて音符を置ける
    expect(grabAt([note], { pitch, tick: 170 }, KEYBOARD_WIDTH + 15, 0)).toBeNull();
  });
});

describe("dragCellAt", () => {
  it("行・曲の外は端に寄せる", () => {
    expect(dragCellAt(0, 0, view)).toEqual({ pitch: rows[0].pitch, tick: 0 });
    expect(dragCellAt(5000, 5000, view)).toEqual({ pitch: rows.at(-1)!.pitch, tick: 8 * 1920 });
  });
});

describe("ドラッグで動かす", () => {
  it("動かした分だけずらし、グリッドに合わせて、離すと曲データに反映する", () => {
    const { store, id } = setup();
    const drag = startDrag(store.getState(), { pitch, tick: 600 }, NOTE_RIGHT - 30, 0)!;
    expect(drag.mode).toBe("move");
    // 右に 250 tick → 240 tick（グリッド 2 つ分）、2 行下へ
    const moved = dragTo(drag, { pitch: rows[7].pitch, tick: 850 }, 8);
    expect(moved.preview).toMatchObject({ start: 720, pitch: rows[7].pitch, duration: 480 });
    // 離すまでは曲データを変えない
    expect(melodyNotes(store.getState().song)[0].start).toBe(480);

    expect(finishDrag(store.getState(), moved)).toEqual({ ok: true, id });
    expect(melodyNotes(store.getState().song)[0]).toMatchObject({ start: 720, pitch: rows[7].pitch });
  });

  it("小節の外には動かせない（曲の頭と終わりで止める）", () => {
    const { store } = setup();
    const drag = startDrag(store.getState(), { pitch, tick: 600 }, NOTE_RIGHT - 30, 0)!;
    expect(dragTo(drag, { pitch, tick: 0 }, 8).preview.start).toBe(0);
    expect(dragTo(drag, { pitch, tick: 8 * 1920 }, 8).preview.start).toBe(8 * 1920 - 480);
  });

  it("動いていなければ何もしない。「選ぶ」でも動かせ、「消す」では始めない", () => {
    const { store } = setup("select");
    const drag = startDrag(store.getState(), { pitch, tick: 600 }, NOTE_RIGHT - 30, 0)!;
    expect(finishDrag(store.getState(), dragTo(drag, { pitch, tick: 620 }, 8))).toBeNull();

    store.getState().setTool("erase");
    expect(startDrag(store.getState(), { pitch, tick: 600 }, NOTE_RIGHT - 30, 0)).toBeNull();
  });

  it("同じ高さの音符と重なるなど、置けないときは元のまま", () => {
    // 音符 ID が重ならないよう、乱数を毎回変える
    let seed = 0;
    const store = createEditorStore({ song: createInitialSong(), random: () => (seed += 0.13) % 1 });
    store.getState().selectPart("chord");
    const chordPitch = rowsOf("chord")[3].pitch;
    store.getState().addNote({ pitch: chordPitch, start: 0, duration: 480 });
    const second = store.getState().addNote({ pitch: chordPitch, start: 960, duration: 480 });
    if (!second.ok) throw new Error();
    const note = store.getState().song.tracks.find((t) => t.part === "chord")!.notes[1];
    const drag = { mode: "move" as const, note, from: { pitch: chordPitch, tick: 1000 }, preview: note };
    const result = finishDrag(store.getState(), dragTo(drag, { pitch: chordPitch, tick: 200 }, 8));
    expect(result).toEqual({ ok: false, error: "SAME_PITCH_OVERLAP" });
  });
});

describe("右端をつかんで長さを変える", () => {
  it("終わりをグリッドに合わせ、離すと曲データに反映する", () => {
    const { store, id } = setup();
    const drag = startDrag(store.getState(), { pitch, tick: 950 }, NOTE_RIGHT - 2, 0)!;
    expect(drag.mode).toBe("resize");
    const resized = dragTo(drag, { pitch: rows[0].pitch, tick: 1430 }, 8);
    // 高さは変えない
    expect(resized.preview).toMatchObject({ start: 480, duration: 960, pitch });
    expect(finishDrag(store.getState(), resized)).toEqual({ ok: true, id });
    expect(melodyNotes(store.getState().song)[0].duration).toBe(960);
  });

  it("グリッド 1 つ分より短く・曲の終わりより長くはしない", () => {
    const { store } = setup();
    const drag = startDrag(store.getState(), { pitch, tick: 950 }, NOTE_RIGHT - 2, 0)!;
    expect(dragTo(drag, { pitch, tick: 0 }, 8).preview.duration).toBe(120);
    expect(dragTo(drag, { pitch, tick: 8 * 1920 }, 8).preview.duration).toBe(8 * 1920 - 480);
  });
});

describe("settledPreview（ドラッグ中の枠）", () => {
  it("単音のパートでは、後ろの音符の手前までに縮めた形で見せる（離したあとと同じ）", () => {
    const { store } = setup();
    store.getState().addNote({ pitch, start: 1440, duration: 480 });
    const drag = startDrag(store.getState(), { pitch, tick: 950 }, NOTE_RIGHT - 2, 0)!;
    const resized = dragTo(drag, { pitch, tick: 1920 }, 8);
    expect(resized.preview.duration).toBe(1440);
    const shown = settledPreview(store.getState().song, "melody", resized);
    expect(shown).toMatchObject({ start: 480, duration: 960 });
    finishDrag(store.getState(), resized);
    expect(melodyNotes(store.getState().song)[0].duration).toBe(shown.duration);
  });

  it("置けないときは、マウスの位置の形のまま", () => {
    const { store } = setup();
    store.getState().addNote({ pitch, start: 0, duration: 240 });
    const drag = startDrag(store.getState(), { pitch, tick: 500 }, KEYBOARD_WIDTH + 50, 0)!;
    const moved = dragTo(drag, { pitch, tick: 20 }, 8); // 0 tick ＝ ほかの音符と同じ開始位置
    expect(settledPreview(store.getState().song, "melody", moved)).toEqual(moved.preview);
  });
});

describe("空いた所を押したまま横にドラッグして置く（#75）", () => {
  // 空いた所：5 拍目（tick 1920 から）
  const begin = (tick = 1930) => {
    const { store } = setup();
    const drag = startPlace(store.getState(), { pitch, tick })!;
    return { store, drag };
  };

  it("押した所をグリッドに合わせて始点にし、動かさなければ 1 グリッド", () => {
    const { drag } = begin(2030);
    expect(drag.preview).toMatchObject({ pitch, start: 1920, duration: 120 });
    expect(dragTo(drag, { pitch, tick: 2030 }, 8).preview.duration).toBe(120);
  });

  it("長さは離した位置までをグリッドに合わせる。高さは変えず、曲の終わりまで", () => {
    const { drag } = begin();
    expect(dragTo(drag, { pitch: pitch - 1, tick: 2410 }, 8).preview).toMatchObject({
      pitch,
      start: 1920,
      duration: 480,
    });
    expect(dragTo(drag, { pitch, tick: 8 * 1920 }, 8).preview.duration).toBe(7 * 1920);
  });

  it("左へドラッグしたときは、始点そのままで 1 グリッド", () => {
    const { drag } = begin();
    expect(dragTo(drag, { pitch, tick: 100 }, 8).preview).toMatchObject({
      start: 1920,
      duration: 120,
    });
  });

  it("離すと音符を置き、元に戻す 1 回で消える。動かしている間は曲データを変えない", () => {
    const { store, drag } = begin();
    const moved = dragTo(drag, { pitch, tick: 2400 }, 8);
    expect(melodyNotes(store.getState().song)).toHaveLength(1);
    expect(finishDrag(store.getState(), moved)?.ok).toBe(true);
    expect(melodyNotes(store.getState().song)[1]).toMatchObject({
      pitch,
      start: 1920,
      duration: 480,
      velocity: 100,
    });
    store.getState().undo();
    expect(melodyNotes(store.getState().song)).toHaveLength(1);
  });

  it("「書く」以外や、音符の上では始めない", () => {
    expect(startPlace(setup("select").store.getState(), { pitch, tick: 1930 })).toBeNull();
    expect(startPlace(setup("erase").store.getState(), { pitch, tick: 1930 })).toBeNull();
    expect(startPlace(setup().store.getState(), { pitch, tick: 500 })).toBeNull();
  });

  it("単音のパートで後ろの音符を越えると、ドラッグ中の形は手前までに縮む", () => {
    const { store } = setup();
    const drag = startPlace(store.getState(), { pitch, tick: 0 })!;
    const moved = dragTo(drag, { pitch, tick: 960 }, 8);
    expect(settledPreview(store.getState().song, "melody", moved).duration).toBe(480);
  });
});

// #176：和音のパートは縮めて置く仕組みが無いので、同じ高さの次の音符の開始で長さを止める
describe("和音のパートで、同じ高さの次の音符をまたぐドラッグ（#176）", () => {
  const chordRows = rowsOf("chord");
  const chordPitch = chordRows[3].pitch;
  const chordNotes = (song: Song) => song.tracks.find((t) => t.part === "chord")!.notes;

  /** コードのパートの 1440 tick に、4 分音符が 1 つある状態 */
  function setupChord() {
    const store = createEditorStore({ song: createInitialSong(), random: seq() });
    store.getState().selectPart("chord");
    const added = store.getState().addNote({ pitch: chordPitch, start: 1440, duration: 480 });
    if (!added.ok) throw new Error(added.error);
    return store;
  }

  it("置くときは次の同じ高さの音符の開始で止まり、離すと曲に反映する", () => {
    const store = setupChord();
    const drag = startPlace(store.getState(), { pitch: chordPitch, tick: 480 })!;
    const moved = dragTo(drag, { pitch: chordPitch, tick: 2880 }, 8);
    expect(moved.preview).toMatchObject({ start: 480, duration: 960 });
    expect(settledPreview(store.getState().song, "chord", moved)).toMatchObject({ duration: 960 });
    expect(finishDrag(store.getState(), moved)?.ok).toBe(true);
    expect(chordNotes(store.getState().song)[0]).toMatchObject({ start: 480, duration: 960 });
  });

  it("長さを変えるときも次の同じ高さの音符の開始で止まり、離すと曲に反映する", () => {
    const store = setupChord();
    const added = store.getState().addNote({ pitch: chordPitch, start: 0, duration: 480 });
    if (!added.ok) throw new Error(added.error);
    const note = chordNotes(store.getState().song)[0];
    const drag = startDrag(
      store.getState(),
      { pitch: chordPitch, tick: 470 },
      KEYBOARD_WIDTH + 41,
      0,
    )!;
    expect(drag).toMatchObject({ mode: "resize", note });
    const resized = dragTo(drag, { pitch: chordPitch, tick: 2880 }, 8);
    expect(resized.preview.duration).toBe(1440);
    expect(finishDrag(store.getState(), resized)).toEqual({ ok: true, id: added.id });
    expect(chordNotes(store.getState().song)[0].duration).toBe(1440);
  });

  it("違う高さの音符では止まらない", () => {
    const store = setupChord();
    const drag = startPlace(store.getState(), { pitch: chordRows[4].pitch, tick: 480 })!;
    const moved = dragTo(drag, { pitch: chordRows[4].pitch, tick: 2880 }, 8);
    expect(moved.preview.duration).toBe(2400);
    expect(finishDrag(store.getState(), moved)?.ok).toBe(true);
  });
});
