"use client";

// ピアノロール（06 の 5.1 の ④、5.3）。Canvas で描く（00 の 7.2）。
// 中身の大きさの「空の箱」をふつうにスクロールさせ、その上に見えている大きさの Canvas を重ねて、
// スクロール位置に合わせて見えている所だけ描き直す。
// クリックは手前の空の箱が受け取り、音符を置く・消す（#9、08 の 2章）。ドラッグは #10、パートの切りかえは #11
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { drawPianoRoll } from "../lib/drawPianoRoll";
import { cellAt, pressCell } from "../lib/noteInput";
import { contentSize, initialScrollTop, rowHeightOf, rowsOf } from "../lib/pianoRollLayout";
import { useEditorStore, useEditorStoreApi } from "../store/EditorStoreProvider";
import { PART_COLORS } from "./PartList";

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
  const dpr = useDevicePixelRatio();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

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
    });
  }, [size, dpr, rows, rowHeight, song, part]);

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

  // 押したマス目で音符を置く・消す。右クリックはブラウザのメニューを出さずに消す
  const press = (e: MouseEvent<HTMLDivElement>, button: "primary" | "secondary") => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // スクロールバーの上（中身の見える所より右・下）では何もしない
    if (x >= el.clientWidth || y >= el.clientHeight) return;
    const cell = cellAt(x, y, {
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      rows,
      rowHeight,
      bars: song.bars,
    });
    if (cell) pressCell(store.getState(), cell, button);
  };

  return (
    <main aria-label="ピアノロール" className="relative min-w-0 flex-1 overflow-hidden bg-white">
      <div
        ref={scrollRef}
        data-testid="piano-roll-scroll"
        className={`absolute inset-0 overflow-auto ${tool === "draw" ? "cursor-crosshair" : ""}`}
        onScroll={onScroll}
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
    </main>
  );
}
