"use client";

// 再生の部品を編集画面に 1 つ置き、ツールバーとピアノロールから使えるようにする（10 の 2章）。
// ブラウザは、利用者が操作するまで音を出させない。Tone は画面を開いたときに先に読み込んでおき、
// 「再生」を押したらすぐ（await をはさまずに）Tone.start を呼ぶ（Safari は await の後だと操作の扱いから外れるため。10 の 2章）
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
  /** 「再生」を押して、鳴り始めるまでの間か（その間にもう一度押されても無視する） */
  const starting = useRef(false);

  // 曲データ・ソロ・ループが変わったら、鳴らす予定を入れ直す（M・S・音量・テンポ・小節数もすぐ反映する）
  useEffect(() => {
    mounted.current = true;
    // Tone を先に読み込んでおく（読み込めなければ、押したときにもう一度試す）
    import("tone").then(
      (tone) => {
        toneRef.current ??= tone;
      },
      () => {},
    );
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
    if (starting.current) return;
    starting.current = true;
    try {
      // 読み込み済みなら、押した操作の中ですぐ start する。まだなら読み込んでから（その場合 Safari では鳴らないことがある）
      const loaded = toneRef.current;
      if (loaded) {
        await loaded.start();
      } else {
        toneRef.current = await import("tone");
        await toneRef.current.start();
      }
    } catch {
      // 音が出せない（読み込めない・ブラウザが許さない）ときは、止まったままにする
      return;
    } finally {
      starting.current = false;
    }
    if (!mounted.current || !toneRef.current) return;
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
