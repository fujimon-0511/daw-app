"use client";

// 再生位置の赤い縦線（06 の 5.1 の ④）。再生中・一時停止中だけ出す。
// 1 コマごとに位置が変わるので、React で描き直さずに線の style を直接動かす
import { useEffect, useRef, type RefObject } from "react";
import { TICKS_PER_BAR } from "@/lib/song";
import { usePlayer } from "../audio/PlayerProvider";
import { BAR_WIDTH, KEYBOARD_WIDTH } from "../lib/pianoRollLayout";
import { useEditorStore } from "../store/EditorStoreProvider";

/** 再生位置（tick）を、見えている所の x（px）に直す */
export function playheadX(tick: number, scrollLeft: number): number {
  return KEYBOARD_WIDTH + (tick * BAR_WIDTH) / TICKS_PER_BAR - scrollLeft;
}

export function Playhead({
  scrollRef,
  height,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  height: number;
}) {
  const playback = useEditorStore((s) => s.playback);
  const { positionTicks } = usePlayer();
  const lineRef = useRef<HTMLDivElement>(null);
  const shown = playback !== "stopped";

  useEffect(() => {
    if (!shown) return;
    let id = 0;
    const move = () => {
      const el = scrollRef.current;
      const line = lineRef.current;
      if (el && line) {
        const x = playheadX(positionTicks(), el.scrollLeft);
        line.style.transform = `translateX(${x}px)`;
        // 鍵盤の上と、見えている所の外には出さない
        line.style.visibility = x >= KEYBOARD_WIDTH && x < el.clientWidth ? "visible" : "hidden";
      }
      id = requestAnimationFrame(move);
    };
    move();
    return () => cancelAnimationFrame(id);
  }, [shown, positionTicks, scrollRef]);

  if (!shown) return null;
  return (
    <div
      ref={lineRef}
      data-testid="playhead"
      aria-hidden
      className="pointer-events-none absolute top-0 left-0 w-0.5 bg-red-600"
      style={{ height }}
    />
  );
}
