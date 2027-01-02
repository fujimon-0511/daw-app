"use client";

// ピアノロール（06 の 5.1 の ④、5.3）。Canvas で描く（00 の 7.2）。
// 中身の大きさの「空の箱」をふつうにスクロールさせ、その上に見えている大きさの Canvas を重ねて、
// スクロール位置に合わせて見えている所だけ描き直す。
// クリックは手前の空の箱が受け取り、音符を置く・消す（#9、08 の 2章）。ドラッグで動かす・長さを変える（#10、08 の 3章）。
// 空いた所は横になぞるとその長さで置く（#75）。置くのは離したとき。
// パートはパート一覧で切りかえる（#11）。再生位置の線は Playhead（#12）。他のパートは薄く重ね、ドラムの行はドラムの音の名前にする（06 の 5.2）
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { drawPianoRoll } from "../lib/drawPianoRoll";
import { addNote } from "../lib/noteEdit";
import {
  dragCellAt,
  dragTo,
  finishDrag,
  grabAt,
  settledPreview,
  startDrag,
  startPlace,
  type DragMode,
  type NoteDrag,
} from "../lib/noteDrag";
import { usePlayer } from "../audio/PlayerProvider";
import { shouldPreviewAgain, type PreviewMark } from "../audio/preview";
import { cellAt, keyAt, pressCell, type CellView } from "../lib/noteInput";
import { historyActionOf, isMacPlatform } from "../lib/shortcuts";
import { contentSize, initialScrollTop, rowHeightOf, rowsOf } from "../lib/pianoRollLayout";
import { useEditorStore, useEditorStoreApi } from "../store/EditorStoreProvider";
import { PART_COLORS } from "./PartList";
import { Playhead } from "./Playhead";

/** 画面の拡大率（devicePixelRatio）。モニタを移して変わったら更新する */
function useDevicePixelRatio() {
  const [dpr, setDpr] = useState(1);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    let query: MediaQueryList | null = null;
    let current = 0;
    const watch = () => {
      const next = window.devicePixelRatio || 1;
      if (next === current) return;
      current = next;
      setDpr(next);
      // 今の値から変わったときに知らせが来るよう、見張る条件を付けかえる
      query?.removeEventListener("change", watch);
      query = window.matchMedia(`(resolution: ${next}dppx)`);
      query.addEventListener("change", watch);
    };
    watch();
    return () => query?.removeEventListener("change", watch);
  }, []);
  return dpr;
}

export function PianoRoll() {
  const store = useEditorStoreApi();
  const song = useEditorStore((s) => s.song);
  const part = useEditorStore((s) => s.selectedPart);
  const tool = useEditorStore((s) => s.tool);
  const showOthers = useEditorStore((s) => s.showOtherParts);
  const dpr = useDevicePixelRatio();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<NoteDrag | null>(null);
  // マウスの知らせ（window）から今のドラッグを読むため、ref にも同じものを持つ
  const dragRef = useRef<NoteDrag | null>(null);
  const updateDrag = useCallback((next: NoteDrag | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);
  /** マウスが音符のどこに乗っているか（カーソルの形を変えるため） */
  const [hover, setHover] = useState<DragMode | null>(null);
  /** 置いた音・押した鍵盤を短く鳴らす（#32、08 の 2章） */
  const { preview } = usePlayer();
  /** ドラッグ中に前に鳴らした高さと時刻（鳴らしすぎないため） */
  const previewMark = useRef<PreviewMark | null>(null);

  // ドラッグ中の枠は、離したときに置かれる形で描く（後ろの音符の手前までに縮むなど）
  const dragShown = useMemo(
    () => (drag ? settledPreview(song, part, drag) : undefined),
    [drag, song, part],
  );

  const rows = useMemo(() => rowsOf(part), [part]);
  const rowHeight = rowHeightOf(part, size.height);
  const content = contentSize(song.bars, rows.length, rowHeight);

  // 見えている大きさを追いかける
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const el = scrollRef.current;
    if (!canvas || !el || size.width === 0 || size.height === 0) return;
    const w = Math.round(size.width * dpr);
    const h = Math.round(size.height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPianoRoll(ctx, {
      width: size.width,
      height: size.height,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      rows,
      rowHeight,
      bars: song.bars,
      tracks: song.tracks,
      selectedPart: part,
      colors: PART_COLORS,
      showOthers,
      dragging: drag?.mode === "place" ? undefined : dragShown,
      placing: drag?.mode === "place" ? dragShown : undefined,
    });
  }, [size, dpr, rows, rowHeight, song, part, showOthers, drag, dragShown]);

  // 曲データ・パート・大きさ・拡大率が変わったら描き直す
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
    draw();
  }, [draw]);

  // パートを開いたとき、そのパートの音符のあたりを表示する（06 の 5.3）
  const scrolledPart = useRef<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || size.height === 0 || scrolledPart.current === part) return;
    scrolledPart.current = part;
    const notes = song.tracks.find((t) => t.part === part)?.notes ?? [];
    el.scrollTop = initialScrollTop(part, notes, rows, rowHeight, size.height);
  }, [part, song, rows, rowHeight, size.height]);

  // スクロール中は 1 コマに 1 回だけ描く
  const frame = useRef(0);
  const onScroll = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      drawRef.current();
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** マウスの位置を、見えている所の座標（左上が 0,0）に直す */
  const pointOf = (e: { clientX: number; clientY: number }) => {
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    const view: CellView = {
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      rows,
      rowHeight,
      bars: song.bars,
    };
    return { el, x: e.clientX - rect.left, y: e.clientY - rect.top, view };
  };

  // 押したマス目で音符を消す。音符の上なら動かす・長さを変える、空いた所なら置くドラッグを始める。右クリックはブラウザのメニューを出さずに消す
  const press = (e: MouseEvent<HTMLDivElement>, button: "primary" | "secondary") => {
    const { el, x, y, view } = pointOf(e);
    // スクロールバーの上（中身の見える所より右・下）では何もしない
    if (x >= el.clientWidth || y >= el.clientHeight) return;
    // 左の鍵盤を押したら、その高さを鳴らすだけ（置かない）
    const key = button === "primary" ? keyAt(x, y, view) : null;
    if (key !== null) {
      preview(part, key);
      return;
    }
    const cell = cellAt(x, y, view);
    if (!cell) return;
    const state = store.getState();
    if (button === "primary") {
      const started = startDrag(state, cell, x, view.scrollLeft);
      if (started) {
        e.preventDefault(); // 文字の選択が始まらないように
        previewMark.current = { pitch: started.note.pitch, at: -Infinity };
        updateDrag(started);
        return;
      }
      const placing = startPlace(state, cell);
      if (placing) {
        e.preventDefault();
        previewMark.current = { pitch: cell.pitch, at: -Infinity };
        updateDrag(placing);
        // 置けるときだけ、押した時点でその音を短く鳴らす
        if (addNote(state.song, part, placing.preview).ok) preview(part, cell.pitch);
        return;
      }
    }
    pressCell(state, cell, button);
  };

  // 音符の上ではカーソルの形を変える（右端は長さ、ほかは移動）
  const onHover = (e: MouseEvent<HTMLDivElement>) => {
    if (drag) return;
    const { x, y, view } = pointOf(e);
    const cell = tool === "erase" ? null : cellAt(x, y, view);
    const notes = song.tracks.find((t) => t.part === part)?.notes ?? [];
    const next = cell ? (grabAt(notes, cell, x, view.scrollLeft)?.mode ?? null) : null;
    if (next !== hover) setHover(next);
  };

  // ドラッグ中は、ピアノロールの外に出てもマウスを追いかける。離したら曲データに反映する
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    /** ドラッグ中の高さを鳴らし、鳴らした高さと時刻を覚える */
    const sound = (d: NoteDrag, now: number) => {
      previewMark.current = { pitch: d.preview.pitch, at: now };
      preview(part, d.preview.pitch, d.note.velocity);
    };
    const move = (e: globalThis.MouseEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const { x, y, view } = pointOf(e);
      const next = dragTo(current, dragCellAt(x, y, view), song.bars);
      updateDrag(next);
      // 上下に動かして高さが変わったら鳴らす。続けて鳴らすときは間をあける（shouldPreviewAgain）
      const now = performance.now();
      if (next.mode === "move" && shouldPreviewAgain(previewMark.current, next.preview.pitch, now)) {
        sound(next, now);
      }
    };
    const up = () => {
      const current = dragRef.current;
      if (current) {
        // 速く動かして、最後の高さを鳴らしそびれていたら、離したときに鳴らす（#34）
        if (current.mode === "move" && current.preview.pitch !== previewMark.current?.pitch) {
          sound(current, performance.now());
        }
        finishDrag(store.getState(), current);
      }
      updateDrag(null);
    };
    // Esc キー・ほかの画面への切りかえ（blur）では、曲データを変えずにドラッグを取り消す
    const cancel = () => updateDrag(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cancel();
        return;
      }
      // ドラッグ中は元に戻す・やり直しを無視する（#34）。useUndoShortcuts より先に受け取るため
      // capture で登録し、preventDefault で「もう扱った」と知らせる（useUndoShortcuts は見て何もしない）
      if (historyActionOf(e, isMacPlatform())) e.preventDefault();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
    };
    // pointOf は rows・rowHeight・song.bars が変わると作り直されるので、それらを見張る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, rows, rowHeight, song.bars, store, updateDrag, part, preview]);

  const mode = drag?.mode ?? hover;
  const cursor =
    mode === "resize"
      ? "cursor-ew-resize"
      : mode === "move"
        ? drag
          ? "cursor-grabbing"
          : "cursor-grab"
        : tool === "draw"
          ? "cursor-crosshair"
          : "";

  return (
    <main aria-label="ピアノロール" className="relative min-w-0 flex-1 overflow-hidden bg-surface">
      <div
        ref={scrollRef}
        data-testid="piano-roll-scroll"
        className={`absolute inset-0 overflow-auto ${cursor}`}
        onScroll={onScroll}
        onMouseMove={onHover}
        onMouseDown={(e) => {
          if (e.button === 0) press(e, "primary");
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          press(e, "secondary");
        }}
      >
        <div style={{ width: content.width, height: content.height }} />
      </div>
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0"
        style={{ width: size.width, height: size.height }}
      />
      <Playhead scrollRef={scrollRef} height={size.height} />
    </main>
  );
}
