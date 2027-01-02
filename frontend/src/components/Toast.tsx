"use client";

// お知らせ（トースト。04 の 4章、06 の 3.5）。画面の右下に出し、4 秒で消える。× で先に消せる。
// 失敗の知らせ（赤）は見落とさないよう自動では消さない。いくつも出たら上に積む（最大 3 つ。古いものから消す）
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export type ToastTone = "info" | "error";
type Toast = { id: number; message: string; tone: ToastTone };
type Show = (message: string, tone?: ToastTone) => void;

const MAX_TOASTS = 3;
const AUTO_HIDE_MS = 4000;

const ToastContext = createContext<Show | null>(null);
const noop: Show = () => {};

/** お知らせを出す関数。ToastProvider の外では何もしない */
export function useToast(): Show {
  return useContext(ToastContext) ?? noop;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const hide = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const show = useCallback<Show>(
    (message, tone = "info") => {
      const id = nextId.current++;
      setToasts((list) => [...list, { id, message, tone }].slice(-MAX_TOASTS));
      if (tone !== "error") timers.current.set(id, setTimeout(() => hide(id), AUTO_HIDE_MS));
    },
    [hide],
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* S-03 では右のアイコン列（44px）と横スクロールにかからないよう、少し内側に出す */}
      <div className="pointer-events-none fixed right-14 bottom-6 z-50 flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={`pointer-events-auto flex items-center gap-3 rounded-lg border px-3 py-2 text-sm shadow-card ${
              t.tone === "error" ? "border-danger bg-danger-soft text-danger-ink" : "border-line bg-surface text-ink"
            }`}
          >
            <span>{t.message}</span>
            <button type="button" aria-label="お知らせを閉じる" className="text-ink-sub" onClick={() => hide(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
