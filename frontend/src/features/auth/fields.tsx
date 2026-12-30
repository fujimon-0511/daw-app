"use client";
// 認証の画面で使う入力欄・枠（06 の 8章：中央に幅 400px の箱、縦 1 列）
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full flex-1 flex-col items-center px-4 py-10">
      <div className="w-full max-w-[400px] rounded-lg border border-zinc-200 p-6">
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/**
 * 「G Google で…」のボタン（A-05）。Google の画面へ移るので、API を呼ぶのではなくページの移動にする。
 * next/link は先読みで API を呼んでしまうので使わない
 */
export function GoogleButton({ label, next }: { label: string; next?: string }) {
  const href = `/api/v1/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div className="mb-4">
      <a
        href={href}
        className="block w-full rounded border border-zinc-300 px-4 py-2 text-center text-sm hover:bg-zinc-50"
      >
        G {label}
      </a>
      <p className="my-3 text-center text-sm text-zinc-500">― または ―</p>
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
          className="w-full rounded border border-zinc-300 px-3 py-2 text-sm"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            className="shrink-0 rounded border border-zinc-300 px-2 text-xs"
            aria-label={shown ? "パスワードを隠す" : "パスワードを表示する"}
          >
            {shown ? "隠す" : "表示"}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-zinc-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-red-700">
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
    <p role="alert" className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-800">
      {message}
    </p>
  );
}

/** 規約・ポリシーへのリンク（新しいタブ。入力中の内容が消えないように） */
export function TermsLinks({ withVersion }: { withVersion?: string }) {
  return (
    <>
      <Link href="/terms" target="_blank" rel="noopener noreferrer" className="underline">
        利用規約{withVersion ? `（版 ${withVersion}）` : ""}
      </Link>
      ・
      <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">
        プライバシーポリシー
      </Link>
    </>
  );
}
