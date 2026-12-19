"use client";

// 元に戻す・やり直しのキー操作（#14、F-21 の一部）。編集画面にいる間だけ window で受ける
import { useEffect } from "react";
import { useEditorStoreApi } from "../store/EditorStoreProvider";
import { historyActionOf, isMacPlatform, isTextField } from "./shortcuts";

export function useUndoShortcuts() {
  const store = useEditorStoreApi();

  useEffect(() => {
    const isMac = isMacPlatform();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // テンポなどの入力欄では、ブラウザ標準の「入力の取り消し」にまかせる
      if (isTextField(e.target)) return;
      // ダイアログ（D-04 など）を開いている間は、裏の曲を変えない。
      // フォーカスがダイアログの外にあっても止めるため、キーの対象ではなく「開いているか」で見る（#34）
      if (document.querySelector('[aria-modal="true"]')) return;
      const action = historyActionOf(e, isMac);
      if (!action) return;
      e.preventDefault();
      if (action === "undo") store.getState().undo();
      else store.getState().redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);
}
