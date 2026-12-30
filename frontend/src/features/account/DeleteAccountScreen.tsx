"use client";
// S-12 退会（06 の 8.7、14 の 7章）。RequireLogin（checkTerms={false}）の中で使う。
// ① 本人確認 → ② 確認 → 退会して S-18 へ
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/Button";
import { AuthCard, FormMessage, googleErrorMessage, TextField, toFormError } from "@/features/auth";
import { ApiError } from "@/lib/api/client";
import { useMe } from "@/lib/guards";
import { clearAllBackups } from "@/lib/unsavedSong";
import { countSongs, deleteAccount, goToGoogleReauth, reauth } from "./accountApi";

/** error は、Google での本人確認に失敗して戻ってきたときのコード（?error=、14 の 5.4） */
export function DeleteAccountScreen({ error }: { error?: string }) {
  const me = useMe();
  // 本人確認の印の期限は Go が確かめ、切れていれば null が返る（ブラウザの時計とは比べない）
  const [confirmed, setConfirmed] = useState(me.reauthValidUntil !== null && !error);
  const [message, setMessage] = useState(error ? googleErrorMessage(error) : "");

  return (
    <AuthCard title="退会">
      <ol aria-label="退会の流れ" className="mb-4 flex gap-3 text-sm text-zinc-500">
        <li aria-current={confirmed ? undefined : "step"} className="aria-[current]:font-semibold aria-[current]:text-zinc-900">
          ① 本人確認
        </li>
        <li aria-current={confirmed ? "step" : undefined} className="aria-[current]:font-semibold aria-[current]:text-zinc-900">
          ② 確認
        </li>
        <li>③ 完了</li>
      </ol>
      <FormMessage message={message} />
      {confirmed ? (
        <ConfirmStep
          setMessage={setMessage}
          onReauthRequired={() => {
            setMessage("時間がたったため、もう一度、本人確認をしてください。");
            setConfirmed(false);
          }}
        />
      ) : (
        <ReauthStep
          setMessage={setMessage}
          onConfirmed={() => {
            setMessage("");
            setConfirmed(true);
          }}
        />
      )}
    </AuthCard>
  );
}

function ReauthStep({ setMessage, onConfirmed }: { setMessage: (m: string) => void; onConfirmed: () => void }) {
  const me = useMe();
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setMessage("");
    setPasswordError(password ? undefined : "パスワードを入力してください");
    if (!password) return;
    setBusy(true);
    try {
      await reauth(password);
      onConfirmed();
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_CREDENTIALS") {
        setPasswordError("パスワードが違います");
      } else {
        const { message, fields } = toFormError(err);
        setMessage(message);
        setPasswordError(fields.password);
      }
      setBusy(false);
    }
  }

  async function onGoogle() {
    if (busy) return;
    setMessage("");
    setBusy(true);
    try {
      await goToGoogleReauth();
    } catch (err) {
      setMessage(toFormError(err).message);
      setBusy(false);
    }
  }

  if (me.loginMethod === "google") {
    return (
      <>
        <p className="mb-3 text-sm">ご本人か確かめるため、もう一度 Google でログインしてください。</p>
        <Button className="w-full" onClick={onGoogle} disabled={busy}>
          Google で確認
        </Button>
      </>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate>
      <p className="mb-3 text-sm">ご本人か確かめるため、パスワードを入れてください。</p>
      <TextField
        label="パスワード"
        type="password"
        value={password}
        onChange={setPassword}
        error={passwordError}
        autoComplete="current-password"
      />
      <Button type="submit" className="w-full" disabled={busy}>
        次へ
      </Button>
    </form>
  );
}

function ConfirmStep({ setMessage, onReauthRequired }: { setMessage: (m: string) => void; onReauthRequired: () => void }) {
  const router = useRouter();
  const me = useMe();
  const [songs, setSongs] = useState<number>();
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    countSongs()
      .then((n) => !cancelled && setSongs(n))
      .catch(() => {
        // 数が分からなくても（規約に未同意の人など）、退会はできる
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onDelete() {
    if (busy || !understood) return;
    setMessage("");
    setBusy(true);
    try {
      await deleteAccount();
    } catch (err) {
      if (err instanceof ApiError && err.code === "REAUTH_REQUIRED") return onReauthRequired();
      setMessage(toFormError(err).message);
      setBusy(false);
      return;
    }
    // ブラウザに残した、保存できていない曲データも消す（プライバシーポリシー）
    clearAllBackups();
    router.replace("/goodbye");
  }

  return (
    <>
      <p className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
        すべての曲{songs === undefined ? "" : `（${songs}曲）`}が消え、元に戻せません。
      </p>
      <label className="mb-4 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-1" />
        <span>理解しました</span>
      </label>
      <div className="flex items-center justify-end gap-4">
        <Link href={me.termsAgreed ? "/settings" : "/terms/agree"} className="text-sm underline">
          やめる
        </Link>
        <Button variant="danger" onClick={onDelete} disabled={busy || !understood}>
          退会する
        </Button>
      </div>
    </>
  );
}
