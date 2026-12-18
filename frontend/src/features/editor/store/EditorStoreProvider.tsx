"use client";

// 編集画面のストアを画面ごとに 1 つ作り、中の部品から読めるようにする（09 の 1章）
import { createContext, useContext, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { Song } from "@/lib/song";
import { createEditorStore, type EditorState, type EditorStore } from "./editorStore";

const EditorStoreContext = createContext<EditorStore | null>(null);

export function EditorStoreProvider({ song, children }: { song?: Song; children: ReactNode }) {
  const [store] = useState(() => createEditorStore({ song }));
  return <EditorStoreContext.Provider value={store}>{children}</EditorStoreContext.Provider>;
}

/** ストアそのもの。描き直しを起こさずに、操作の時点の状態を読むときに使う */
export function useEditorStoreApi(): EditorStore {
  const store = useContext(EditorStoreContext);
  if (!store) throw new Error("EditorStoreProvider の中で使ってください");
  return store;
}

/** ストアの一部を読む。EditorStoreProvider の中でだけ使える */
export function useEditorStore<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStoreApi(), selector);
}
