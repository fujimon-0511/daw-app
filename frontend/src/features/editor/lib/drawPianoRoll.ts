// ピアノロールを Canvas に描く（06 の 5.3）。見えている範囲だけ描くので、音符 4000 個でも軽い（00 の 7.2）
import { PPQ, TICKS_PER_BAR, type Note, type Part, type Track } from "@/lib/song";
import {
  BAR_WIDTH,
  GRID_TICKS,
  KEYBOARD_WIDTH,
  RULER_HEIGHT,
  type Row,
} from "./pianoRollLayout";

export type PianoRollView = {
  /** Canvas の大きさ（CSS ピクセル） */
  width: number;
  height: number;
  scrollLeft: number;
  scrollTop: number;
  rows: readonly Row[];
  rowHeight: number;
  bars: number;
  tracks: readonly Track[];
  selectedPart: Part;
  /** パートの色 */
  colors: Record<Part, string>;
  /** 他のパートの音符を薄く重ねるか（省くと重ねる） */
  showOthers?: boolean;
  /** ドラッグ中の音符（編集中のパート）。元の場所の代わりに、今の位置に黄土の枠で描く */
  dragging?: Note;
  /** 置く途中の仮の音符（編集中のパート）。まだ曲に無いので、薄く黄土の枠で足して描く */
  placing?: Note;
};

/** 描画に使う Canvas の機能（テストで差しかえられるよう、必要なものだけ） */
export type Ctx = Pick<
  CanvasRenderingContext2D,
  | "clearRect"
  | "fillRect"
  | "strokeRect"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "stroke"
  | "fillText"
  | "setLineDash"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "globalAlpha"
  | "font"
  | "textBaseline"
>;

const COLOR = {
  background: "#ffffff",
  blackRow: "#eef0f4",
  rowLine: "#e3e6eb",
  barLine: "#8a919e",
  beatLine: "#a9b1be",
  gridLine: "#e9ecf0",
  whiteKey: "#ffffff",
  blackKey: "#4b5160",
  keyBorder: "#bfc5cf",
  keyText: "#3f4653",
  ruler: "#f6f7f9",
  rulerText: "#3f4653",
  dragging: "#b8860b",
};

/** 縦の線を 1 本引く */
function vLine(ctx: Ctx, x: number, top: number, bottom: number, color: string) {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, top);
  ctx.lineTo(Math.round(x) + 0.5, bottom);
  ctx.stroke();
}

/** 描いた音符の数を返す（テスト用） */
export function drawPianoRoll(ctx: Ctx, v: PianoRollView): number {
  const { width, height, scrollLeft, scrollTop, rows, rowHeight } = v;
  const pxPerTick = BAR_WIDTH / TICKS_PER_BAR;
  const songEnd = v.bars * TICKS_PER_BAR;
  // 中身の座標 → Canvas の座標
  const toX = (tick: number) => KEYBOARD_WIDTH + tick * pxPerTick - scrollLeft;
  const toY = (index: number) => RULER_HEIGHT + index * rowHeight - scrollTop;

  // 見えている行と tick の範囲
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight));
  const lastRow = Math.min(rows.length - 1, Math.floor((scrollTop + height - RULER_HEIGHT) / rowHeight));
  const firstTick = Math.max(0, scrollLeft / pxPerTick);
  const lastTick = Math.min(songEnd, (scrollLeft + width - KEYBOARD_WIDTH) / pxPerTick);
  const gridBottom = Math.min(height, toY(rows.length));

  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  ctx.fillStyle = COLOR.background;
  ctx.fillRect(0, 0, width, height);

  // 行（黒鍵の行は薄い灰色）。曲の終わりより右の余白には描かない
  const gridRight = Math.min(width, toX(songEnd));
  for (let i = firstRow; i <= lastRow; i++) {
    const y = toY(i);
    if (rows[i].black) {
      ctx.fillStyle = COLOR.blackRow;
      ctx.fillRect(KEYBOARD_WIDTH, y, Math.max(0, gridRight - KEYBOARD_WIDTH), rowHeight);
    }
    ctx.strokeStyle = COLOR.rowLine;
    ctx.beginPath();
    ctx.moveTo(KEYBOARD_WIDTH, Math.round(y + rowHeight) - 0.5);
    ctx.lineTo(Math.max(KEYBOARD_WIDTH, gridRight), Math.round(y + rowHeight) - 0.5);
    ctx.stroke();
  }

  // 縦の線：小節は濃く、拍・グリッドは薄く
  for (let t = Math.floor(firstTick / GRID_TICKS) * GRID_TICKS; t <= lastTick; t += GRID_TICKS) {
    const color =
      t % TICKS_PER_BAR === 0 ? COLOR.barLine : t % PPQ === 0 ? COLOR.beatLine : COLOR.gridLine;
    vLine(ctx, toX(t), RULER_HEIGHT, gridBottom, color);
  }

  // 音符：他のパートを薄く・点線で先に、編集中のパートを上に描く
  // ドラムとほかのパートは重ねない（06 の 5.2）
  const rowIndex = new Map(rows.map((r, i) => [r.pitch, i]));
  const editingDrums = v.selectedPart === "drums";
  const others =
    v.showOthers === false
      ? []
      : v.tracks.filter((t) => t.part !== v.selectedPart && !editingDrums && t.part !== "drums");
  const current = v.tracks.filter((t) => t.part === v.selectedPart);
  const { dragging, placing } = v;
  let drawn = 0;

  for (const [list, faded] of [
    [others, true],
    [current, false],
  ] as const) {
    ctx.setLineDash(faded ? [3, 2] : []);
    for (const track of list) {
      const color = v.colors[track.part];
      // ドラッグ中の音符は、元の場所に描かず今の位置に描く
      let notes: readonly Note[] = track.notes;
      if (!faded && dragging) notes = [...notes.filter((n) => n.id !== dragging.id), dragging];
      if (!faded && placing) notes = [...notes, placing];
      for (const note of notes) {
        const index = rowIndex.get(note.pitch);
        if (index === undefined || index < firstRow || index > lastRow) continue;
        if (note.start > lastTick || note.start + note.duration < firstTick) continue;
        const x = toX(note.start);
        const y = toY(index) + 1;
        const w = Math.max(2, note.duration * pxPerTick - 1);
        const h = rowHeight - 2;
        const isPlacing = !faded && note === placing;
        ctx.globalAlpha = faded ? 0.3 : isPlacing ? 0.4 : 1;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = faded ? 0.7 : 1;
        const isDragging = isPlacing || (!faded && note === dragging);
        ctx.strokeStyle = isDragging ? COLOR.dragging : faded ? color : "rgba(0,0,0,0.35)";
        ctx.lineWidth = isDragging ? 2 : 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.lineWidth = 1;
        drawn++;
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  // 左の鍵盤（横にスクロールしても動かない）
  ctx.fillStyle = COLOR.whiteKey;
  ctx.fillRect(0, RULER_HEIGHT, KEYBOARD_WIDTH, height - RULER_HEIGHT);
  ctx.font = "10px sans-serif";
  ctx.textBaseline = "middle";
  for (let i = firstRow; i <= lastRow; i++) {
    const row = rows[i];
    const y = toY(i);
    ctx.fillStyle = row.black ? COLOR.blackKey : COLOR.whiteKey;
    ctx.fillRect(0, y, KEYBOARD_WIDTH, rowHeight);
    ctx.strokeStyle = COLOR.keyBorder;
    ctx.strokeRect(0.5, Math.round(y) + 0.5, KEYBOARD_WIDTH - 1, rowHeight);
    if (row.label) {
      ctx.fillStyle = COLOR.keyText;
      ctx.fillText(row.label, 3, y + rowHeight / 2, KEYBOARD_WIDTH - 6);
    }
  }

  // 上の小節番号（縦にスクロールしても動かない）
  ctx.fillStyle = COLOR.ruler;
  ctx.fillRect(0, 0, width, RULER_HEIGHT);
  ctx.fillStyle = COLOR.rulerText;
  for (let bar = Math.floor(firstTick / TICKS_PER_BAR); bar < v.bars; bar++) {
    const x = toX(bar * TICKS_PER_BAR);
    if (x > width) break;
    vLine(ctx, x, 0, RULER_HEIGHT, COLOR.barLine);
    ctx.fillText(String(bar + 1), x + 4, RULER_HEIGHT / 2);
  }
  // 左上の角
  ctx.fillStyle = COLOR.ruler;
  ctx.fillRect(0, 0, KEYBOARD_WIDTH, RULER_HEIGHT);
  vLine(ctx, KEYBOARD_WIDTH - 1, 0, height, COLOR.keyBorder);

  return drawn;
}
