// ピアノロールの寸法と行の並び（06 の 5.3、02 の 4.2）。描画（drawPianoRoll）と画面（PianoRoll）で使う
import {
  drumSounds,
  getPartDefinition,
  pitchName,
  type Note,
  type Part,
} from "@/lib/song";

/** 1 行の高さ（標準。拡大・縮小は後の Issue） */
export const ROW_HEIGHT = 26;
/** 1 小節の幅（標準） */
export const BAR_WIDTH = 170;
/** 左の鍵盤の幅（06 の 5.1） */
export const KEYBOARD_WIDTH = 44;
/** 上の小節番号の高さ */
export const RULER_HEIGHT = 20;
/** グリッドの細かさ（1/16）。切りかえは #9 */
export const GRID_TICKS = 120;

/** ピアノロールの 1 行 */
export type Row = {
  pitch: number;
  /** 鍵盤に書く文字。C の行（C4 など）とドラムの音の名前だけ */
  label: string | null;
  black: boolean;
};

const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

/** パートの行。上が高い音。ドラムは 02 の 4.3 の並び（02 の 4.2：音域の行だけ） */
export function rowsOf(part: Part): Row[] {
  if (part === "drums") {
    return drumSounds.map((s) => ({ pitch: s.pitch, label: s.label, black: false }));
  }
  const range = getPartDefinition(part).range!;
  const rows: Row[] = [];
  for (let pitch = range.max; pitch >= range.min; pitch--) {
    rows.push({
      pitch,
      label: pitch % 12 === 0 ? pitchName(pitch) : null,
      black: BLACK_KEYS.has(pitch % 12),
    });
  }
  return rows;
}

/** 行の高さ。ドラムは行が少ないので、ピアノロールの高さに合わせて広げる（06 の 5.3） */
export function rowHeightOf(part: Part, viewportHeight: number): number {
  if (part !== "drums") return ROW_HEIGHT;
  return Math.max(ROW_HEIGHT, Math.floor((viewportHeight - RULER_HEIGHT) / drumSounds.length));
}

/** スクロールする中身の大きさ（最大 32 小節） */
export function contentSize(bars: number, rowCount: number, rowHeight: number) {
  return {
    width: KEYBOARD_WIDTH + bars * BAR_WIDTH,
    height: RULER_HEIGHT + rowCount * rowHeight,
  };
}

/**
 * 開いたときの縦のスクロール位置（06 の 5.3）。
 * そのパートの音符があるあたり（最低音と最高音の真ん中）、無ければ 02 の 4.2 の「最初に表示する中心」
 */
export function initialScrollTop(
  part: Part,
  notes: readonly Note[],
  rows: readonly Row[],
  rowHeight: number,
  viewportHeight: number,
): number {
  let center: number;
  if (notes.length > 0) {
    const pitches = notes.map((n) => n.pitch);
    center = Math.round((Math.min(...pitches) + Math.max(...pitches)) / 2);
  } else {
    const range = getPartDefinition(part).range;
    if (!range) return 0;
    center = range.center;
  }
  const index = Math.max(
    0,
    rows.findIndex((r) => r.pitch === center),
  );
  const top = RULER_HEIGHT + index * rowHeight + rowHeight / 2 - viewportHeight / 2;
  const max = RULER_HEIGHT + rows.length * rowHeight - viewportHeight;
  return Math.max(0, Math.min(top, max));
}
