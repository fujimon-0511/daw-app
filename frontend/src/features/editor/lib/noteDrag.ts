// 音符のドラッグ：位置・高さを動かす、右端をつかんで長さを変える（08 の 3章）、空いた所を横になぞって置く（#75）。画面（PianoRoll）から呼ぶ、DOM を使わない部分
import { DEFAULT_VELOCITY, getPartDefinition, TICKS_PER_BAR, type Note, type Part, type Song } from "@/lib/song";
import type { ActionResult, EditorState } from "../store/editorStore";
import { addNote, moveNote, resizeNote } from "./noteEdit";
import { noteAt, snapToGrid, type Cell, type CellView } from "./noteInput";
import { BAR_WIDTH, GRID_TICKS, KEYBOARD_WIDTH, RULER_HEIGHT } from "./pianoRollLayout";

/** 右端から何 px までを「長さを変える」つかみ所にするか */
export const RESIZE_EDGE_PX = 6;

export type DragMode = "move" | "resize" | "place";

/**
 * ドラッグ中の様子。note は動かす前の音符、preview は今の位置（離すまで曲データは変えない）。
 * 置くとき（place）の note は、まだ曲に無い仮の音符（id は空）
 */
export type NoteDrag = {
  mode: DragMode;
  note: Note;
  from: Cell;
  preview: Note;
  /** 和音のパートの「長さ・置く」で、終わりの上限（同じ高さの次の音符の開始）。無ければ曲の終わりまで */
  maxEnd?: number;
};

const pxPerTick = BAR_WIDTH / TICKS_PER_BAR;
const roundToGrid = (tick: number) => Math.round(tick / GRID_TICKS) * GRID_TICKS;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * 右端の外側の何 px までを「長さを変える」つかみ所にするか（#74）。
 * 端の線をねらうと少し右（音符の外）を押しやすく、16 分音符では内側のつかみ所が 3.5px しかないため。
 * 広くしすぎると、すぐ右のマスに音符を続けて置きにくくなるので 3px にとどめる
 */
export const RESIZE_OUTSIDE_PX = 3;

/** 音符の右端の x（見えている所の座標） */
const rightOf = (note: Note, scrollLeft: number) =>
  KEYBOARD_WIDTH + (note.start + note.duration) * pxPerTick - scrollLeft;

/** つかんだ所が音符のどこか。音符の外なら null（x は見えている所の座標） */
export function grabAt(
  notes: readonly Note[],
  cell: Cell,
  x: number,
  scrollLeft: number,
): { note: Note; mode: DragMode } | null {
  const note = noteAt(notes, cell);
  if (!note) {
    // 音符の無い所でも、同じ行の音符の右端のすぐ外側なら、その音符の長さを変える
    const near = notes.find((n) => {
      if (n.pitch !== cell.pitch) return false;
      const outside = x - rightOf(n, scrollLeft);
      return outside >= 0 && outside <= RESIZE_OUTSIDE_PX;
    });
    return near ? { note: near, mode: "resize" } : null;
  }
  const width = note.duration * pxPerTick;
  // 短い音符でも動かせるよう、内側のつかみ所は音符の幅の 1/3 まで
  const edge = Math.min(RESIZE_EDGE_PX, width / 3);
  return { note, mode: rightOf(note, scrollLeft) - x <= edge ? "resize" : "move" };
}

/**
 * ドラッグ中の座標からマス目を出す。cellAt と違い、行・曲の外は端に寄せる
 * （小節の外・音域の外には動かせないようにするため）
 */
export function dragCellAt(x: number, y: number, v: CellView): Cell {
  const index = Math.floor((y - RULER_HEIGHT + v.scrollTop) / v.rowHeight);
  const tick = ((x - KEYBOARD_WIDTH + v.scrollLeft) * TICKS_PER_BAR) / BAR_WIDTH;
  return {
    pitch: v.rows[clamp(index, 0, v.rows.length - 1)].pitch,
    tick: clamp(tick, 0, v.bars * TICKS_PER_BAR),
  };
}

/**
 * 和音のパートは後ろの音符の手前までに縮めて置けない（V-06 で置かない）ので、同じ高さの次の音符の開始を上限にする（#176）。
 * 単音のパートや、後ろに音符が無いときは undefined
 */
function maxEndOf(part: Part, notes: readonly Note[], note: Note): number | undefined {
  if (getPartDefinition(part).polyphony === "mono") return undefined;
  const starts = notes
    .filter((n) => n.id !== note.id && n.pitch === note.pitch && n.start > note.start)
    .map((n) => n.start);
  return starts.length ? Math.min(...starts) : undefined;
}

/** ドラッグを始める。「消す」のときや音符の外なら null */
export function startDrag(
  state: EditorState,
  cell: Cell,
  x: number,
  scrollLeft: number,
): NoteDrag | null {
  if (state.tool === "erase") return null;
  const notes = state.song.tracks.find((t) => t.part === state.selectedPart)?.notes ?? [];
  const grab = grabAt(notes, cell, x, scrollLeft);
  if (!grab) return null;
  const maxEnd = maxEndOf(state.selectedPart, notes, grab.note);
  return { mode: grab.mode, note: grab.note, from: cell, preview: grab.note, maxEnd };
}

/**
 * 空いた所を押して、置くドラッグを始める。始点はグリッドの左端、長さは最短の 1 グリッド。
 * 「書く」以外や、音符の上なら null
 */
export function startPlace(state: EditorState, cell: Cell): NoteDrag | null {
  if (state.tool !== "draw") return null;
  const notes = state.song.tracks.find((t) => t.part === state.selectedPart)?.notes ?? [];
  if (noteAt(notes, cell)) return null;
  const note: Note = {
    id: "",
    pitch: cell.pitch,
    start: snapToGrid(cell.tick),
    duration: GRID_TICKS,
    velocity: DEFAULT_VELOCITY,
  };
  const maxEnd = maxEndOf(state.selectedPart, notes, note);
  return { mode: "place", note, from: cell, preview: note, maxEnd };
}

/**
 * マウスを動かしたときの、音符の新しい位置・長さ（グリッドに合わせる）。
 * - 動かす：動かした分だけずらし、開始位置をグリッドに合わせる。曲の外にははみ出さない
 * - 長さ・置く：終わりをグリッドに合わせる。グリッド 1 つ分より短く・曲より長くはしない。和音のパートは maxEnd も越えない
 */
export function dragTo(drag: NoteDrag, cell: Cell, bars: number): NoteDrag {
  const { note } = drag;
  const songEnd = bars * TICKS_PER_BAR;
  if (drag.mode === "move") {
    const start = clamp(
      roundToGrid(note.start + cell.tick - drag.from.tick),
      0,
      songEnd - note.duration,
    );
    return { ...drag, preview: { ...note, start, pitch: cell.pitch } };
  }
  const end = clamp(roundToGrid(cell.tick), note.start + GRID_TICKS, songEnd);
  const duration = Math.min(end, drag.maxEnd ?? songEnd) - note.start;
  return { ...drag, preview: { ...note, duration } };
}

/** 離したとき、曲データに反映する。動いていなければ何もしない（null） */
export function finishDrag(state: EditorState, drag: NoteDrag): ActionResult | null {
  const { note, preview } = drag;
  if (drag.mode === "place") {
    // 動かさなくても置く（ふつうのクリック）。履歴に積むのはこの 1 回だけ
    const { pitch, start, duration } = preview;
    return state.addNote({ pitch, start, duration });
  }
  if (drag.mode === "move") {
    if (preview.start === note.start && preview.pitch === note.pitch) return null;
    return state.moveNote(note.id, { start: preview.start, pitch: preview.pitch });
  }
  if (preview.duration === note.duration) return null;
  return state.resizeNote(note.id, preview.duration);
}

/**
 * 離したときに置かれる形（単音のパートで後ろの音符の手前までに縮むなど）。ドラッグ中の枠に使い、見た目と結果をそろえる。
 * 置けないときは preview のまま
 */
export function settledPreview(song: Song, part: Part, drag: NoteDrag): Note {
  const { note, preview } = drag;
  const result =
    drag.mode === "move"
      ? moveNote(song, part, note.id, { start: preview.start, pitch: preview.pitch })
      : drag.mode === "resize"
        ? resizeNote(song, part, note.id, preview.duration)
        : addNote(song, part, preview);
  if (!result.ok) return preview;
  const placed = result.song.tracks.find((t) => t.part === part)?.notes.find((n) => n.id === note.id);
  return placed ?? preview;
}
