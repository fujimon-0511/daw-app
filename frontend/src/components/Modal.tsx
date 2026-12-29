"use client";

// ダイアログの共通の形（06 の 3.7）。後ろを暗くして触れなくし、Esc・×・後ろの暗い所で閉じる。
// ボタンは右下に置き、「決定」側を右にする
import { useEffect, useId, useRef, type ReactNode } from "react";

type Props = {
  title: string;
  /** 中の大きさ（06 の 3.7：小・中） */
  size?: "small" | "medium";
  onClose: () => void;
  children: ReactNode;
  /** 右下のボタン */
  footer: ReactNode;
};

export const dialogButton =
  "rounded border border-zinc-300 bg-white px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50";
export const primaryButton =
  "rounded border border-blue-700 bg-blue-600 px-3 py-1.5 text-sm text-white";
/** 取り返しのつかない操作（音符が消えるなど）のボタンは赤 */
export const dangerButton = "rounded border border-red-700 bg-red-600 px-3 py-1.5 text-sm text-white";

/** Tab で移れる部品 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 箱の中で Tab で移れる部品（見えないもの・hidden の中のものは除く） */
function focusablesIn(box: HTMLElement): HTMLElement[] {
  return Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest("[hidden]"),
  );
}

/**
 * 中身を入れかえる（曲の設定 → 確認など）ときは、key を変えて作り直す。
 * 作り直すと、開いたときの処理（中に移る）がもう一度動く
 */
export function Modal({ title, size = "medium", onClose, children, footer }: Props) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    // 開く前にフォーカスがあった所（開いたボタン）。閉じたらそこに戻す
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // 開いたら中の最初の入力欄（無ければ箱）に移る
    const first = box.current?.querySelector<HTMLElement>("input, select, textarea");
    (first ?? box.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      const el = box.current;
      if (!el) return;
      // Esc で閉じる。window で受けているので stopPropagation は効かない（呼ばない）
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      // Tab ではダイアログの外に出さない（最後の次は最初、最初の前は最後。外にいたら中に戻す）
      const items = focusablesIn(el);
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && el.contains(active);
      if (!inside || (e.shiftKey && (active === firstItem || active === el))) {
        e.preventDefault();
        (e.shiftKey ? lastItem : firstItem).focus();
      } else if (!e.shiftKey && active === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // 開いたボタンがまだ画面にあれば、そこにフォーカスを戻す
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`${size === "small" ? "w-80" : "w-[28rem]"} rounded-lg bg-white shadow-xl outline-none`}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
          <h2 id={titleId} className="font-bold">
            {title}
          </h2>
          <button type="button" aria-label="閉じる" className="px-1 text-zinc-500" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="px-4 py-4 text-sm">{children}</div>
        <div className="flex justify-end gap-2 border-t border-zinc-200 px-4 py-3">{footer}</div>
      </div>
    </div>
  );
}
