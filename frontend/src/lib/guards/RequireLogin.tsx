"use client";
// ログインが要る画面（○ の画面）の入口の判定（05 の 4.7、14 の 8.4、#58）。
//
// 1. まず「読み込み中」だけを出し、自分の情報（A-12）を取る（401 なら lib/api が自動で更新してやり直す）
// 2. 取れなければ S-06 ログインへ置き換える（戻り先 ?next= を付ける。05 の 7章）
// 3. 規約の今の版に同意していなければ S-13 へ置き換える（S-12・S-13 は checkTerms={false} で判定しない）
// 4. 取れたら中身を出す。中身からは useMe() で自分の情報を読める
//
// 本当に守るのは Go の API。ここは使いやすさのための判定（05 の 4.7）。
import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { ApiError, getMe, type Me } from "@/lib/api/client";

const MeContext = createContext<Me | null>(null);

/** ログイン中の自分の情報（RequireLogin の中でだけ使える） */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe は RequireLogin の中で使う");
  return me;
}

type State = { status: "loading" } | { status: "ready"; me: Me } | { status: "error"; requestId?: string };

type Props = {
  children: ReactNode;
  /** 規約に同意済みかを確かめるか（S-12 退会・S-13 規約への同意では false） */
  checkTerms?: boolean;
  /** 自分の情報を取る処理（テストで差し替える） */
  loadMe?: () => Promise<Me>;
};

/** 今の画面のパス（戻り先）。ログイン画面へ渡す */
function currentPath(): string {
  return window.location.pathname + window.location.search;
}

export function RequireLogin({ children, checkTerms = true, loadMe = getMe }: Props) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    loadMe()
      .then((me) => {
        if (cancelled) return;
        if (checkTerms && !me.termsAgreed) {
          router.replace(`/terms/agree?next=${encodeURIComponent(currentPath())}`);
          return;
        }
        setState({ status: "ready", me });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(currentPath())}`);
          return;
        }
        setState({ status: "error", requestId: err instanceof ApiError ? err.requestId : undefined });
      });
    return () => {
      cancelled = true;
    };
  }, [checkTerms, loadMe, router]);

  if (state.status === "ready") {
    // 人が変わったら中身を作り直す（前の人の画面の状態を残さない）
    return <MeContext.Provider key={state.me.id} value={state.me}>{children}</MeContext.Provider>;
  }
  if (state.status === "error") {
    return (
      <div role="alert" className="mx-auto max-w-md p-8 text-center">
        <p>問題が起きました。時間をおいて、もう一度開いてください。</p>
        {state.requestId && <p className="mt-2 text-xs text-gray-500">問い合わせ番号：{state.requestId}</p>}
      </div>
    );
  }
  // ログインが確かめられるまで中身を出さない（05 の 4.7）
  return (
    <div role="status" className="p-8 text-center text-gray-500">
      読み込み中…
    </div>
  );
}
