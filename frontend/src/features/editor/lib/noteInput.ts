// ピアノロールでのクリック → 音符を置く・消す（08 の 2章）。画面（PianoRoll）から呼ぶ、DOM を使わない部分
import { TICKS_PER_BAR, type Note } from "@/lib/song";
import type { ActionResult, EditorState } from "../store/editorStore";
import { BAR_WIDTH, GRID_TICKS, KEYBOARD_WIDTH, RULER_HEIGHT, type Row } from "./pianoRollLayout";

/** マス目の 1 つ（行の高さと、グリッドに合わせる前の tick） */
export type Cell = { pitch: number; tick: number };

export type CellView = {
  scrollLeft: number;
  scrollTop: number;
  rows: readonly Row[];
  rowHeight: number;
  bars: number;
};

/**
 * ピアノロールの見えている所の座標（左上が 0,0）から、マス目を探す。
 * 鍵盤・小節番号の上、行の外（＝パートの音域の外）、曲の外なら null
 */
export function cellAt(x: number, y: number, v: CellView): Cell | null {
  if (x < KEYBOARD_WIDTH || y < RULER_HEIGHT) return null;
  const index = Math.floor((y - RULER_HEIGHT + v.scrollTop) / v.rowHeight);
  const tick = Math.floor(((x - KEYBOARD_WIDTH + v.scrollLeft) * TICKS_PER_BAR) / BAR_WIDTH);
  if (index < 0 || index >= v.rows.length || tick < 0 || tick >= v.bars * TICKS_PER_BAR) {
    return null;
  }
  return { pitch: v.rows[index].pitch, tick };
}

/**
 * 左の鍵盤（横にスクロールしても動かない）の上なら、その行の高さ。鍵盤の外・小節番号の上・行の外なら null
 */
export function keyAt(x: number, y: number, v: CellView): number | null {
  if (x < 0 || x >= KEYBOARD_WIDTH || y < RULER_HEIGHT) return null;
  const index = Math.floor((y - RULER_HEIGHT + v.scrollTop) / v.rowHeight);
  return index >= 0 && index < v.rows.length ? v.rows[index].pitch : null;
}

/** tick をグリッドの左端に合わせる（S1 は 1/16 固定） */
export const snapToGrid = (tick: number) => Math.floor(tick / GRID_TICKS) * GRID_TICKS;

/** そのマス目にかかっている音符 */
export function noteAt(notes: readonly Note[], cell: Cell): Note | undefined {
  return notes.find(
    (n) => n.pitch === cell.pitch && n.start <= cell.tick && cell.tick < n.start + n.duration,
  );
}

/**
 * マス目を押したときの操作。
 * - 左クリック：「書く」は空いたマス目にグリッド 1 つ分の音符を置く（音符の上なら何もしない）、
 *   「消す」は音符を消す、「選ぶ」は #10 で決める
 * - 右クリック：道具に関係なく音符を消す
 * 何もしなかったら null
 */
export function pressCell(
  state: EditorState,
  cell: Cell,
  button: "primary" | "secondary",
): ActionResult | null {
  const notes = state.song.tracks.find((t) => t.part === state.selectedPart)?.notes ?? [];
  const hit = noteAt(notes, cell);

  if (button === "secondary" || state.tool === "erase") {
    return hit ? state.deleteNote(hit.id) : null;
  }
  if (state.tool === "draw" && !hit) {
    return state.addNote({ pitch: cell.pitch, start: snapToGrid(cell.tick), duration: GRID_TICKS });
  }
  return null;
}
