"use client";

// 画面の幅が 1024px 以上かどうか（06 の 6.3）。窓の幅を変えると、読み込み直さずに切りかわる
import { useSyncExternalStore } from "react";

/** これより狭いと「編集はパソコンで」を出す */
export const MIN_EDITOR_WIDTH = 1024;

const QUERY = `(min-width: ${MIN_EDITOR_WIDTH}px)`;

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** サーバーで描くときは幅がわからないので null */
export function useIsWideScreen(): boolean | null {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => null,
  );
}
