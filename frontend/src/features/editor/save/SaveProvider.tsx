"use client";

// 編集画面の保存（#64・#65）。曲が変わったら自動保存し、Ctrl+S・保存ボタンですぐ保存する。
// ぶつかったら D-05、ログインの期限が切れたら D-06 を出す。保存できていない変更があるうちに閉じようとしたら、ブラウザの確認を出す。
// 送れなかった変更はブラウザに残す（backup）。保存ボタン・Ctrl+S で保存できたとき・失敗したときはトーストで知らせる。
// 画面の幅が変わっても作り直さないよう、EditorScreen のストアのすぐ内側に置く
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useToast } from "@/components/Toast";
import type { Song } from "@/lib/song";
import { isMacPlatform, isSaveShortcut } from "../lib/shortcuts";
import { useEditorStoreApi } from "../store/EditorStoreProvider";
import { ConflictDialog } from "./ConflictDialog";
import { ExpiredDialog } from "./ExpiredDialog";
import { createSaveController, type SaveController, type SaveState, type SaveStatus } from "./saveController";
import { toSaveData } from "./toSaveData";

/** 曲を保存する手段（S-03 を /songs/{id} で開いたときに渡す） */
export type SongPersistence = {
  /** 読み込んだときの更新番号 */
  revision: number;
  /** A-22 で保存する */
  save: (data: Song, revision: number) => Promise<{ revision: number }>;
  /** A-21 で読み込み直す（D-05「最新の内容を読み込む」） */
  loadLatest: () => Promise<{ song: Song; revision: number }>;
  /** 渡した曲がブラウザに残っていた「まだ保存していない」中身か（開いたらすぐ自動保存を続ける） */
  unsaved?: boolean;
  /** 保存できていない変更をブラウザに残す・消す（D-06） */
  backup?: { write: (data: Song, revision: number) => void; clear: () => void };
  /** D-06「ログインする」：戻り先を付けてログイン画面へ */
  relogin?: () => void;
};

type SaveContextValue = { state: SaveState; saveNow: () => void };

const SaveContext = createContext<SaveContextValue | null>(null);

/** 保存の状態とすぐ保存する手段。保存しない画面（お試し）では null */
export function useSave(): SaveContextValue | null {
  return useContext(SaveContext);
}

export function SaveProvider({ persistence, children }: { persistence?: SongPersistence; children: ReactNode }) {
  if (!persistence) return children;
  return <ActiveSaveProvider persistence={persistence}>{children}</ActiveSaveProvider>;
}

function ActiveSaveProvider({ persistence, children }: { persistence: SongPersistence; children: ReactNode }) {
  const store = useEditorStoreApi();
  // 最初に渡されたものを使い続ける（曲が変わるときは、上で key を変えて作り直す）
  const [p] = useState(persistence);
  const [controller] = useState<SaveController<Song>>(() =>
    createSaveController<Song>({
      save: (song, rev) => p.save(toSaveData(song), rev),
      revision: p.revision,
      backup: p.backup,
      initialData: p.unsaved ? store.getState().song : undefined,
    }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  const [reloadFailed, setReloadFailed] = useState(false);
  const toast = useToast();
  /** 保存ボタン・Ctrl+S で頼まれた保存を待っている（できたら「保存しました」と知らせる） */
  const manual = useRef(false);
  const prevStatus = useRef<SaveStatus>(state.status);
  /** やり直し待ちの失敗をもう知らせた（やり直すたびに知らせない。保存できたら戻す） */
  const failureShown = useRef(false);

  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = state.status;
    if (prev === state.status) return;
    if (state.status === "saved") {
      failureShown.current = false;
      if (manual.current) toast("保存しました");
      manual.current = false;
    } else if ((state.status === "error" || state.status === "offline") && !failureShown.current) {
      failureShown.current = true;
      toast("保存できませんでした。もう一度試します", "error");
    } else if (state.status === "failed") {
      manual.current = false;
      toast("保存できませんでした", "error");
    }
  }, [state.status, toast]);

  /** 保存ボタン・Ctrl+S：送れる状態のときだけ「保存しました」を待つ（D-05・D-06 の間は送らない） */
  const requestSave = () => {
    const { status } = controller.getState();
    manual.current = controller.hasUnsavedChanges() && status !== "conflict" && status !== "expired";
    controller.saveNow();
  };

  useEffect(() => {
    controller.start();
    // 曲データが変わったら自動保存を待ち直す
    const offStore = store.subscribe((s, prev) => {
      if (s.song !== prev.song) controller.change(s.song);
    });
    const isMac = isMacPlatform();
    const onKey = (e: KeyboardEvent) => {
      if (!isSaveShortcut(e, isMac)) return;
      e.preventDefault(); // ブラウザの「ページを保存」を出さない
      const { status } = controller.getState();
      manual.current = controller.hasUnsavedChanges() && status !== "conflict" && status !== "expired";
      controller.saveNow();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!controller.hasUnsavedChanges()) return;
      e.preventDefault();
      e.returnValue = ""; // 古いブラウザ向け
    };
    const onOnline = () => controller.online();
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("online", onOnline);
    return () => {
      offStore();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("online", onOnline);
      // 画面を離れる（← マイページ など）ときは、待っている変更をすぐ送ってから片付ける
      controller.saveNow();
      controller.dispose();
    };
  }, [store, controller]);

  const reloadLatest = async () => {
    setReloadFailed(false);
    try {
      const latest = await p.loadLatest();
      store.getState().loadSong(latest.song);
      controller.reset(latest.revision);
    } catch {
      setReloadFailed(true);
    }
  };

  return (
    <SaveContext.Provider value={{ state, saveNow: requestSave }}>
      {children}
      {state.status === "conflict" && (
        <ConflictDialog
          canOverwrite={state.conflictRevision !== null}
          reloadFailed={reloadFailed}
          onReload={reloadLatest}
          onOverwrite={controller.overwrite}
        />
      )}
      {state.status === "expired" && <ExpiredDialog onLogin={() => p.relogin?.()} />}
    </SaveContext.Provider>
  );
}
