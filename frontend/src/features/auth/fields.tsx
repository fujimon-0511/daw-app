"use client";
// 認証の画面で使う入力欄・枠（06 の 8章：中央に幅 400px の箱、縦 1 列）
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full flex-1 flex-col items-center px-4 py-10">
      <div className="w-full max-w-[400px] rounded-2xl border border-line bg-surface p-6 shadow-card">
        <h1 className="mb-4 text-2xl font-extrabold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Google の公式「G」ロゴ（飾りなので読み上げない） */
function GoogleGLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * G ロゴ付きの「Google で…」ボタン（A-05、#183）。Google の画面へ移るので、API を呼ぶのではなくページの移動にする。
 * next/link は先読みで API を呼んでしまうので使わない
 */
export function GoogleButton({ label, next }: { label: string; next?: string }) {
  const href = `/api/v1/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div className="mb-4">
      <a
        href={href}
        className="flex h-10 w-full items-center justify-center gap-2.5 rounded border border-[#747775] bg-[#FFFFFF] px-3 text-sm font-medium text-[#1F1F1F] hover:bg-[#F8F9FA] focus-visible:ring-2 focus-visible:ring-[#4285F4] focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        <GoogleGLogo />
        {label}
      </a>
      <p className="my-3 text-center text-sm text-ink-sub">― または ―</p>
    </div>
  );
}

type FieldProps = {
  label: string;
  type?: "text" | "email" | "password";
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  autoComplete?: string;
};

export function TextField({ label, type = "text", value, onChange, error, hint, autoComplete }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";
  const describedBy = [error ? `${id}-err` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type={isPassword && shown ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-10 w-full rounded-lg border border-control bg-surface px-3 py-2 text-sm"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            className="shrink-0 rounded-lg border border-control bg-surface px-2 text-xs hover:bg-hover"
            aria-label={shown ? "パスワードを隠す" : "パスワードを表示する"}
          >
            {shown ? "隠す" : "表示"}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-sub">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** 画面全体のエラー（入力欄に結びつかないもの） */
export function FormMessage({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  );
}

/** 規約・ポリシーへのリンク（新しいタブ。入力中の内容が消えないように） */
export function TermsLinks({ withVersion }: { withVersion?: string }) {
  return (
    <>
      <Link href="/terms" target="_blank" rel="noopener noreferrer" className="text-link underline">
        利用規約{withVersion ? `（版 ${withVersion}）` : ""}
      </Link>
      ・
      <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-link underline">
        プライバシーポリシー
      </Link>
    </>
  );
}
