"use client";

// 再生の部品を編集画面に 1 つ置き、ツールバーとピアノロールから使えるようにする（10 の 2章）。
// ブラウザは、利用者が操作するまで音を出させないので、Tone は最初に「再生」を押したときに読み込んで始める（Tone.start）
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { EditorState } from "../store/editorStore";
import { useEditorStoreApi } from "../store/EditorStoreProvider";
import type { Tone } from "./instruments";
import { createPlayer, type Player, type PlayerInput } from "./player";

export type PlayerControls = {
  /** 止まっている・一時停止なら鳴らし、鳴っていれば一時停止する */
  togglePlay: () => Promise<void>;
  /** 止めて頭に戻す */
  stop: () => void;
  /** 今の再生位置（tick）。再生の部品がまだ無ければ 0 */
  positionTicks: () => number;
};

/** 再生の部品が無いとき（ピアノロールだけを描くテストなど）の代わり */
const NO_PLAYER: PlayerControls = {
  togglePlay: async () => {},
  stop: () => {},
  positionTicks: () => 0,
};

const PlayerContext = createContext<PlayerControls>(NO_PLAYER);

const inputOf = (s: EditorState): PlayerInput => ({
  song: s.song,
  soloPart: s.soloPart,
  loop: s.loop,
});

export function PlayerProvider({ children }: { children: ReactNode }) {
  const store = useEditorStoreApi();
  const toneRef = useRef<Tone | null>(null);
  const playerRef = useRef<Player | null>(null);
  const mounted = useRef(false);

  // 曲データ・ソロ・ループが変わったら、鳴らす予定を入れ直す（M・S・音量・テンポもすぐ反映する）
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.song !== prev.song || s.soloPart !== prev.soloPart || s.loop !== prev.loop) {
        playerRef.current?.update(inputOf(s));
      }
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      playerRef.current?.dispose();
      playerRef.current = null;
      store.getState().setPlayback("stopped");
    };
  }, [store]);

  const togglePlay = useCallback(async () => {
    if (store.getState().playback === "playing") {
      playerRef.current?.pause();
      store.getState().setPlayback("paused");
      return;
    }
    try {
      toneRef.current ??= await import("tone");
      await toneRef.current.start();
    } catch {
      // 音が出せない（読み込めない・ブラウザが許さない）ときは、止まったままにする
      return;
    }
    if (!mounted.current) return;
    playerRef.current ??= createPlayer(toneRef.current, inputOf(store.getState()), () =>
      store.getState().setPlayback("stopped"),
    );
    playerRef.current.play();
    store.getState().setPlayback("playing");
  }, [store]);

  const stop = useCallback(() => {
    playerRef.current?.stop();
    store.getState().setPlayback("stopped");
  }, [store]);

  const controls = useMemo<PlayerControls>(
    () => ({ togglePlay, stop, positionTicks: () => playerRef.current?.positionTicks() ?? 0 }),
    [togglePlay, stop],
  );

  return <PlayerContext.Provider value={controls}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerControls {
  return useContext(PlayerContext);
}
