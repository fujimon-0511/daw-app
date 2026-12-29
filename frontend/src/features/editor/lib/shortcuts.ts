// キー操作の判定（F-21 の一部、#14）。元に戻す・やり直し・保存（#64）

/** 判定に使うキーの情報（KeyboardEvent の一部） */
export type KeyLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/**
 * 元に戻す（Ctrl/Cmd+Z）・やり直し（Ctrl+Y、Ctrl/Cmd+Shift+Z、Cmd+Y）か。
 * Mac は Cmd、それ以外は Ctrl を使う。Alt も押しているときは何もしない
 */
export function historyActionOf(e: KeyLike, isMac: boolean): "undo" | "redo" | null {
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y" && !e.shiftKey) return "redo";
  return null;
}

/** 保存（Ctrl+S、Mac は Cmd+S）か。Shift・Alt も押しているときは違う */
export function isSaveShortcut(e: KeyLike, isMac: boolean): boolean {
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s";
}

/** Mac（Cmd を使う機械）か */
export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/** 文字を打たない input の種類（ここでは曲の元に戻すを使う） */
const NON_TEXT_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/**
 * 文字を打つ欄（テンポなど）か。そこでの Ctrl+Z はブラウザ標準の「入力の取り消し」にまかせる
 */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  // jsdom（テスト）は isContentEditable を持たないので、属性も見る
  return target.isContentEditable || target.getAttribute("contenteditable") === "true";
}
