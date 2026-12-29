"use client";

// 再生の部品を編集画面に 1 つ置き、ツールバーとピアノロールから使えるようにする（10 の 2章）。
// ブラウザは、利用者が操作するまで音を出させない。Tone は画面を開いたときに先に読み込んでおき、
// 「再生」を押したらすぐ（await をはさまずに）Tone.start を呼ぶ（Safari は await の後だと操作の扱いから外れるため。10 の 2章）
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { EditorState } from "../store/editorStore";
import { useEditorStoreApi } from "../store/EditorStoreProvider";
import type { Part } from "@/lib/song";
import type { Tone } from "./instruments";
import { createPlayer, type Player, type PlayerInput } from "./player";
import { previewNoteOf } from "./preview";
import { createPreviewer, type Previewer } from "./previewer";
import { unlockTone } from "./unlock";

export type PlayerControls = {
  /** 止まっている・一時停止なら鳴らし、鳴っていれば一時停止する */
  togglePlay: () => Promise<void>;
  /** 止めて頭に戻す */
  stop: () => void;
  /** 今の再生位置（tick）。再生の部品がまだ無ければ 0 */
  positionTicks: () => number;
  /**
   * part の pitch を短く鳴らす（置いた音・押した鍵盤の試聴）。利用者の操作の中で呼ぶ。
   * 鳴らさないパート（M・ほかのパートの S）や、Tone がまだ読み込めていないときは何もしない
   */
  preview: (part: Part, pitch: number, velocity?: number) => void;
};

/** 再生の部品が無いとき（ピアノロールだけを描くテストなど）の代わり */
const NO_PLAYER: PlayerControls = {
  togglePlay: async () => {},
  stop: () => {},
  positionTicks: () => 0,
  preview: () => {},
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
  /** 試聴の部品。再生の部品とは音色を分ける（再生中に置いてもぶつからないように） */
  const previewerRef = useRef<Previewer | null>(null);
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
    // Safari 対策（#73）：画面の上の最初のクリック・キーで、先に音の出口を動かしておく
    // （「再生」や試聴の 1 回目に、出口が動き出すのが間に合わず音が出ないのを防ぐ）
    const unlockOnGesture = () => {
      if (toneRef.current) unlockTone(toneRef.current);
    };
    window.addEventListener("pointerdown", unlockOnGesture, true);
    window.addEventListener("keydown", unlockOnGesture, true);
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.song !== prev.song || s.soloPart !== prev.soloPart || s.loop !== prev.loop) {
        playerRef.current?.update(inputOf(s));
      }
    });
    return () => {
      mounted.current = false;
      window.removeEventListener("pointerdown", unlockOnGesture, true);
      window.removeEventListener("keydown", unlockOnGesture, true);
      unsubscribe();
      playerRef.current?.dispose();
      playerRef.current = null;
      previewerRef.current?.dispose();
      previewerRef.current = null;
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
        // Safari 対策（#73）：await の前に、音の出口をすぐ動かし、無音を 1 つ鳴らす
        unlockTone(loaded);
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

  const preview = useCallback(
    (part: Part, pitch: number, velocity?: number) => {
      // 先読みが終わっていなければ鳴らさない（クリックの中で await すると Safari で鳴らないため、待たない）
      const tone = toneRef.current;
      if (!tone || !mounted.current) return;
      const { song, soloPart } = store.getState();
      const note = previewNoteOf(song, part, pitch, soloPart, velocity);
      if (!note) return;
      previewerRef.current ??= createPreviewer(tone);
      previewerRef.current.play(note);
    },
    [store],
  );

  const controls = useMemo<PlayerControls>(
    () => ({
      togglePlay,
      stop,
      positionTicks: () => playerRef.current?.positionTicks() ?? 0,
      preview,
    }),
    [togglePlay, stop, preview],
  );

  return <PlayerContext.Provider value={controls}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerControls {
  return useContext(PlayerContext);
}
