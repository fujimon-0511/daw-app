"use client";
// S-08 メール確認（06 の 8.3、14 の 4.1・4.3・4.4）。
// - 登録のあと：「確認メールを送りました」と再送のボタン、「先に曲を作り始める」
// - メールのリンク（?token=）から開いたとき：トークンを本文で送って確認し、できたらマイページへ移る
// トークンは開いたらすぐ URL から消す（履歴やほかのサイトへ漏らさない。リファラーを送らない設定は page.tsx）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { ApiError, REFRESH_INVALID } from "@/lib/api/client";
import { getMe, resendVerification, verifyEmail } from "./authApi";
import { AuthCard, FormMessage } from "./fields";
import { toFormError } from "./messages";
import { DEFAULT_AFTER_LOGIN, safeNext } from "./safeNext";

type View = "loading" | "verifying" | "verified" | "invalid" | "sent";

const LOGIN_HREF = `/login?next=${encodeURIComponent("/verify-email")}`;

function isNotLoggedIn(err: unknown): boolean {
  return err instanceof ApiError && (err.code === REFRESH_INVALID || err.code === "UNAUTHENTICATED");
}

/** URL からトークンを取り出して消し、戻り先（next）と一緒に返す */
function takeTokenFromUrl(): { token: string | null; next: string } {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  const next = safeNext(params.get("next") ?? undefined);
  if (token !== null) {
    params.delete("token");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (rest ? `?${rest}` : ""));
  }
  return { token, next };
}

export function VerifyEmailScreen({ resendCooldownSec = 60 }: { resendCooldownSec?: number }) {
  const router = useRouter();
  const [state, setState] = useState<{ view: View; next: string }>({ view: "loading", next: DEFAULT_AFTER_LOGIN });
  const [email, setEmail] = useState("");
  const [alreadyVerified, setAlreadyVerified] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needLogin, setNeedLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(resendCooldownSec);
  const started = useRef(false);
  const { view, next } = state;

  useEffect(() => {
    // 開発モードの二重実行でトークンを 2 回送らない（2 回目は使用済みで失敗するため）
    if (started.current) return;
    started.current = true;
    const { token, next: target } = takeTokenFromUrl();
    // URL（ブラウザだけが知っている値）を読んで表示を決める
    setState({ view: token ? "verifying" : "sent", next: target });
    if (token) {
      verifyEmail(token)
        .then(() => {
          setState({ view: "verified", next: target });
          router.replace(target);
        })
        .catch((err: unknown) => {
          if (!(err instanceof ApiError && err.code === "EMAIL_TOKEN_INVALID")) setError(toFormError(err).message);
          setState({ view: "invalid", next: target });
          checkLogin();
        });
      return;
    }
    checkLogin();

    // 再送はログインが要る。ログインしていなければ、ボタンの代わりに先にログインを案内する（14 の 4.4）
    function checkLogin() {
      getMe()
        .then((me) => {
          setEmail(me.email);
          setAlreadyVerified(me.emailVerified);
        })
        .catch((err: unknown) => {
          // 分からないとき（サーバーの不調など）はボタンを残し、押したときに案内する
          if (isNotLoggedIn(err)) setNeedLogin(true);
        });
    }
  }, [router]);

  // 「もう一度送る」を押せるまでの秒読み
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function onResend() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await resendVerification();
      if (res.alreadyVerified) {
        setAlreadyVerified(true);
      } else {
        setNotice("確認メールをもう一度送りました。");
        setWait(resendCooldownSec);
      }
      setState((s) => ({ ...s, view: "sent" }));
    } catch (err) {
      if (isNotLoggedIn(err)) {
        setNeedLogin(true);
      } else {
        setError(toFormError(err).message);
      }
    } finally {
      setBusy(false);
    }
  }

  const loginPrompt = needLogin && (
    <p className="mb-3 text-sm">
      ログインしてから、もう一度送ってください。{" "}
      <Link href={LOGIN_HREF} className="text-link underline">
        ログイン
      </Link>
    </p>
  );

  if (view === "loading") return <AuthCard title="メールアドレスの確認">{null}</AuthCard>;

  if (view === "verifying" || view === "verified") {
    return (
      <AuthCard title="メールアドレスの確認">
        {view === "verifying" ? (
          <p role="status">確認しています…</p>
        ) : (
          <div role="status">
            <p>確認できました</p>
            <p className="mt-1 text-sm text-ink-sub">自動でマイページへ移ります。</p>
          </div>
        )}
      </AuthCard>
    );
  }

  if (view === "invalid") {
    return (
      <AuthCard title="メールアドレスの確認">
        <FormMessage message={error} />
        <p className="mb-4">リンクの期限が切れています（または、すでに使われています）。</p>
        {loginPrompt}
        {!needLogin && (
          <Button type="button" onClick={onResend} disabled={busy} className="w-full">
            確認メールを送り直す
          </Button>
        )}
      </AuthCard>
    );
  }

  if (alreadyVerified) {
    return (
      <AuthCard title="メールアドレスの確認">
        <p className="mb-4">メールアドレスは確認済みです。</p>
        <Link href={next} className="text-link underline">
          マイページへ
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="確認メールを送りました">
      <FormMessage message={error} />
      {notice && (
        <p role="status" className="mb-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
          {notice}
        </p>
      )}
      <p className="mb-2">
        {email ? <strong>{email}</strong> : "登録したメールアドレス"}
        {" "}に届いたメールのリンクを開いてください（24 時間有効）。
      </p>
      <p className="mb-4 text-sm text-ink-sub">メールが届かないときは、迷惑メールフォルダも見てください。</p>
      {loginPrompt}
      {!needLogin && (
        <Button type="button" variant="secondary" onClick={onResend} disabled={busy || wait > 0} className="w-full">
          {wait > 0 ? `もう一度送る（${wait} 秒後に押せます）` : "もう一度送る"}
        </Button>
      )}
      <p className="mt-4 text-sm">
        <Link href={next} className="text-link underline">
          先に曲を作り始める
        </Link>
      </p>
    </AuthCard>
  );
}
