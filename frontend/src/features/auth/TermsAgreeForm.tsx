"use client";
// S-13 利用規約への同意（06 の 8.8）。RequireLogin（checkTerms={false}）の中で使う。
// 初めての人も、規約の版が上がった人も、ここで今の版に同意するまで先へ進めない（04 の 5章）。
// Google で初めての人の表示名の欄は、Google ログイン（#60）と一緒に足す
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/Button";
import { useMe } from "@/lib/guards";
import { agreeToTerms, logout } from "./authApi";
import { AuthCard, FormMessage, TermsLinks } from "./fields";
import { toFormError } from "./messages";
import { safeNext } from "./safeNext";

export function TermsAgreeForm({ next }: { next?: string }) {
  const router = useRouter();
  const me = useMe();
  const [agreed, setAgreed] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function onAgree() {
    if (busy || !agreed) return;
    setBusy(true);
    setMessage("");
    try {
      await agreeToTerms(me.currentTermsVersion);
      router.replace(safeNext(next));
    } catch (err) {
      setMessage(toFormError(err).message);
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
      <label className="mb-4 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
        <span>同意する</span>
      </label>
      <Button onClick={onAgree} disabled={!agreed || busy} className="w-full">
        同意して続ける
      </Button>
      <p className="mt-6 border-t border-zinc-200 pt-3 text-sm text-zinc-600">
        同意しない場合：
        <button type="button" onClick={onLogout} disabled={busy} className="underline">
          ログアウト
        </button>
        {/* 退会（S-12）への入り口は、S-12 ができたら足す */}
      </p>
    </AuthCard>
  );
}
