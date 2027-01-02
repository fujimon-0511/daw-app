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
  "rounded-lg border border-control bg-surface px-3 py-2 text-sm font-semibold text-ink hover:bg-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled disabled:text-ink-sub";
export const primaryButton =
  "rounded-lg border border-brand bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled disabled:text-ink-sub";
/** 取り返しのつかない操作（音符が消えるなど）のボタンは赤 */
export const dangerButton =
  "rounded-lg border border-danger bg-danger px-3 py-2 text-sm font-semibold text-white hover:bg-danger-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled disabled:text-ink-sub";

/** Tab で移れる部品 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 自分か祖先が display:none・visibility:hidden・[hidden] なら見えない（jsdom でも動くように offsetParent は使わない） */
function isHidden(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node.hasAttribute("hidden")) return true;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return true;
  }
  return false;
}

/** 箱の中で Tab で移れる部品（見えないもの・使えないもの・tabindex="-1" は除く） */
function focusablesIn(box: HTMLElement): HTMLElement[] {
  const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.matches(':disabled, [tabindex="-1"]') && !isHidden(el),
  );
  // ラジオのグループ（同じフォームの同じ name）は、チェック済み（無ければ最初）の 1 つだけで止まる
  const radios = items.filter(
    (el): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "radio" && el.name !== "",
  );
  return items.filter((el) => {
    const radio = radios.find((r) => r === el);
    if (!radio) return true;
    const group = radios.filter((r) => r.name === radio.name && r.form === radio.form);
    return radio === (group.find((r) => r.checked) ?? group[0]);
  });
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
    // 開いたら中の Tab で移れる最初の入力欄（無ければ箱）に移る。ボタンには移らない
    const first = box.current && focusablesIn(box.current).find((el) => el.matches("input, select, textarea"));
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
        className={`${size === "small" ? "w-80" : "w-[28rem]"} rounded-2xl bg-surface shadow-card outline-none`}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 id={titleId} className="font-bold">
            {title}
          </h2>
          <button type="button" aria-label="閉じる" className="rounded-lg px-1 text-ink-sub" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="px-4 py-4 text-sm">{children}</div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>
      </div>
    </div>
  );
}
