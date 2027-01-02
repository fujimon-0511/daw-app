"use client";
// S-13 利用規約への同意（06 の 8.8）。RequireLogin（checkTerms={false}）の中で使う。
// 初めての人も、規約の版が上がった人も、ここで今の版に同意するまで先へ進めない（04 の 5章）。
// Google で初めての人には、表示名の欄も出す（Google の名前は本名のことが多いため。14 の 2.2）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/Button";
import { useMe } from "@/lib/guards";
import { agreeToTerms, logout } from "./authApi";
import { AuthCard, FormMessage, TermsLinks, TextField } from "./fields";
import { toFormError, validateDisplayName } from "./messages";
import { safeNext } from "./safeNext";

export function TermsAgreeForm({ next }: { next?: string }) {
  const router = useRouter();
  const me = useMe();
  const [agreed, setAgreed] = useState(false);
  const [message, setMessage] = useState("");
  const firstTime = !me.termsAgreedBefore;
  const [displayName, setDisplayName] = useState(me.displayName);
  const [nameError, setNameError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onAgree() {
    if (busy || !agreed) return;
    const invalid = firstTime ? validateDisplayName(displayName) : undefined;
    setNameError(invalid);
    setMessage("");
    if (invalid) return;
    setBusy(true);
    try {
      await (firstTime ? agreeToTerms(me.currentTermsVersion, displayName.trim()) : agreeToTerms(me.currentTermsVersion));
      router.replace(safeNext(next));
    } catch (err) {
      const { message, fields } = toFormError(err);
      setMessage(message);
      setNameError(fields.displayName);
      setBusy(false);
    }
  }

  async function onLogout() {
    if (busy) return;
    setBusy(true);
    try {
      await logout();
    } catch {
      // ログアウトの API が失敗しても、トップへ移る（Cookie が残っていれば、次の操作でまた判定される）
    }
    router.replace("/");
  }

  return (
    <AuthCard title="利用規約への同意">
      <p className="mb-3 text-sm">続けて使うには、利用規約の今の版への同意が必要です。</p>
      <p className="mb-3 text-sm">
        <TermsLinks withVersion={me.currentTermsVersion} />
      </p>
      <FormMessage message={message} />
      {firstTime && (
        <TextField
          label="表示名"
          value={displayName}
          onChange={setDisplayName}
          error={nameError}
          hint="アプリの中で使う名前です。Google の名前が入っています。本名でなくてもかまいません"
          autoComplete="nickname"
        />
      )}
      <label className="mb-4 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
        <span>同意する</span>
      </label>
      <Button onClick={onAgree} disabled={!agreed || busy} className="w-full rounded-full!">
        同意して続ける
      </Button>
      <p className="mt-6 border-t border-line pt-3 text-sm text-ink-sub">
        同意しない場合：
        <button type="button" onClick={onLogout} disabled={busy} className="text-link underline">
          ログアウト
        </button>
        ・
        <Link href="/settings/delete" className="text-link underline">
          退会
        </Link>
      </p>
    </AuthCard>
  );
}
