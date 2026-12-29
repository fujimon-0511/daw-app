"use client";

// 編集画面の保存（#64・#65）。曲が変わったら自動保存し、Ctrl+S・保存ボタンですぐ保存する。
// ぶつかったら D-05 を出す。保存できていない変更があるうちに閉じようとしたら、ブラウザの確認を出す。
// 画面の幅が変わっても作り直さないよう、EditorScreen のストアのすぐ内側に置く
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Song } from "@/lib/song";
import { isMacPlatform, isSaveShortcut } from "../lib/shortcuts";
import { useEditorStoreApi } from "../store/EditorStoreProvider";
import { ConflictDialog } from "./ConflictDialog";
import { createSaveController, type SaveController, type SaveState } from "./saveController";
import { toSaveData } from "./toSaveData";

/** 曲を保存する手段（S-03 を /songs/{id} で開いたときに渡す） */
export type SongPersistence = {
  /** 読み込んだときの更新番号 */
  revision: number;
  /** A-22 で保存する */
  save: (data: Song, revision: number) => Promise<{ revision: number }>;
  /** A-21 で読み込み直す（D-05「最新の内容を読み込む」） */
  loadLatest: () => Promise<{ song: Song; revision: number }>;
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
    createSaveController<Song>({ save: (song, rev) => p.save(toSaveData(song), rev), revision: p.revision }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  const [reloadFailed, setReloadFailed] = useState(false);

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
    <SaveContext.Provider value={{ state, saveNow: controller.saveNow }}>
      {children}
      {state.status === "conflict" && (
        <ConflictDialog
          canOverwrite={state.conflictRevision !== null}
          reloadFailed={reloadFailed}
          onReload={reloadLatest}
          onOverwrite={controller.overwrite}
        />
      )}
    </SaveContext.Provider>
  );
}
