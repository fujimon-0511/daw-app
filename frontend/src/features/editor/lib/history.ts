// 元に戻す・やり直しの履歴（#14、09 の 4章）。曲データをまるごと残す（曲データは書きかえずに作り直すので、残すのは参照だけ）
import type { Song } from "@/lib/song";

/** 残す回数の上限。超えたら古いものから捨てる */
export const HISTORY_LIMIT = 100;

export type History = {
  /** 戻す先（古い順） */
  past: readonly Song[];
  /** やり直す先（近い順に後ろから取り出す） */
  future: readonly Song[];
};

export const emptyHistory: History = { past: [], future: [] };

/** 変える前の曲を残す。やり直しの履歴は消す */
export function record(history: History, before: Song): History {
  return { past: [...history.past, before].slice(-HISTORY_LIMIT), future: [] };
}

/** 1 つ前に戻す。戻すものが無ければ null */
export function undo(history: History, current: Song): { history: History; song: Song } | null {
  const song = history.past.at(-1);
  if (!song) return null;
  return {
    song,
    history: { past: history.past.slice(0, -1), future: [...history.future, current] },
  };
}

/** 戻したものをやり直す。やり直すものが無ければ null */
export function redo(history: History, current: Song): { history: History; song: Song } | null {
  const song = history.future.at(-1);
  if (!song) return null;
  return {
    song,
    history: { past: [...history.past, current], future: history.future.slice(0, -1) },
  };
}
