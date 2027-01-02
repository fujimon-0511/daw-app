"use client";

// S-03 の専用ヘッダーの「保存の状態」と保存ボタン（06 の 3.4、#64・#65）
import type { SaveStatus } from "./saveController";
import { useSave } from "./SaveProvider";

const LABELS: Record<SaveStatus, { text: string; color: string }> = {
  saved: { text: "✓ 保存済み", color: "text-success" },
  pending: { text: "● 保存中…", color: "text-amber-700" },
  saving: { text: "● 保存中…", color: "text-amber-700" },
  error: { text: "⚠ 保存できていません（自動でやり直します）", color: "text-danger-ink" },
  failed: { text: "⚠ 保存できませんでした（保存ボタンでやり直せます）", color: "text-danger-ink" },
  offline: { text: "⚠ オフライン（つながったら保存します）", color: "text-danger-ink" },
  conflict: { text: "⚠ 別の画面で更新されています", color: "text-danger-ink" },
  expired: { text: "⚠ ログインの期限が切れました", color: "text-danger-ink" },
};

export function SaveIndicator({ buttonClassName }: { buttonClassName: string }) {
  const save = useSave();
  if (!save) return <span className="text-sm text-ink-sub">保存しません（お試し版）</span>;
  const { status } = save.state;
  const label = LABELS[status];
  return (
    <>
      <span role="status" aria-label="保存の状態" className={`text-sm ${label.color}`}>
        {label.text}
      </span>
      <button
        type="button"
        className={buttonClassName}
        onClick={save.saveNow}
        disabled={status === "saved" || status === "saving" || status === "conflict" || status === "expired"}
      >
        保存
      </button>
    </>
  );
}
