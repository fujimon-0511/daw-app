"use client";
// ヘッダーの中身（06 の 3.2、05 の 3.2）。サーバーで描く画面（S-01 など）でも、ログイン状態の部分だけはブラウザで確かめて出し分ける。
// 確かめている間は灰色の仮の箱を出す（ログイン・新規登録が一瞬見えてから消える、ちらつきを防ぐ）
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, type Me } from "@/lib/api/client";
import { getMe, logout } from "./authApi";

// pending：確かめ中、out：ログインしていない、in：ログイン中、unknown：サーバーの不調などで分からない
type State = { status: "pending" } | { status: "out" } | { status: "in"; me: Me } | { status: "unknown" };

export function HeaderAuth() {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ status: "pending" });
  const [menuOpen, setMenuOpen] = useState(false);
  // スマホ幅の ≡ メニュー
  const [navOpen, setNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);

  // 画面を移るたびに確かめ直す（ログイン・ログアウトの直後に表示が合うように）
  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => !cancelled && setState({ status: "in", me }))
      .catch((err: unknown) => {
        if (cancelled) return;
        setState(err instanceof ApiError && err.status === 401 ? { status: "out" } : { status: "unknown" });
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  // メニューは、外側を押す・Escape・ブラウザの戻る（進む）で閉じる
  const anyOpen = menuOpen || navOpen;
  useEffect(() => {
    if (!anyOpen) return;
    const close = () => {
      setMenuOpen(false);
      setNavOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const inside = [menuRef, navRef].some((r) => r.current?.contains(e.target as Node));
      if (!inside) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // メニューの中にフォーカスがあるまま消すと、フォーカスの場所が分からなくなるので、開閉のボタンへ戻す
      const opened = [menuRef, navRef].find((r) => r.current?.contains(document.activeElement));
      opened?.current?.querySelector("button")?.focus();
      close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", close);
    };
  }, [anyOpen]);

  async function onLogout() {
    try {
      await logout();
    } catch {
      // 失敗しても、画面はログアウトの形にしてトップへ移る
    }
    setMenuOpen(false);
    setNavOpen(false);
    setState({ status: "out" });
    router.push("/");
  }

  const loggedIn = state.status === "in";
  return (
    <>
      <Link href={loggedIn ? "/songs" : "/"} className="inline-block font-bold first-letter:text-brand">
        ♪ 作曲支援アプリ
      </Link>
      {/* 学習（S-05）のリンクは、S-05 を作るときに足す */}
      {/* 640px 以上：リンクを横に並べる。640px 未満は隠して ≡ メニューにまとめる（06 の 3.2） */}
      <nav aria-label="メイン" className="hidden flex-1 items-center gap-4 pl-6 text-sm sm:flex">
        {state.status === "in" && (
          <>
            <Link href="/songs" className="underline-offset-2 hover:underline">
              マイページ
            </Link>
            {state.me.isAdmin && (
              <Link href="/admin" className="underline-offset-2 hover:underline">
                管理者画面
              </Link>
            )}
          </>
        )}
      </nav>
      <div className="flex-1 sm:hidden" />
      {state.status === "in" && (
        <div ref={navRef} className="relative mr-2 text-sm sm:hidden">
          <button
            type="button"
            aria-label="メニュー"
            aria-expanded={navOpen}
            aria-controls="header-mobile-nav"
            onClick={() => {
              setMenuOpen(false);
              setNavOpen((o) => !o);
            }}
            className="min-h-11 min-w-11 rounded-lg border border-control bg-surface px-3 py-1.5 hover:bg-hover"
          >
            ≡
          </button>
          {navOpen && (
            <nav
              id="header-mobile-nav"
              aria-label="メインメニュー"
              className="absolute right-0 z-10 mt-1 w-44 rounded-lg border border-line bg-surface py-1 shadow-card"
            >
              <Link href="/songs" className="block px-3 py-2 hover:bg-hover" onClick={() => setNavOpen(false)}>
                マイページ
              </Link>
              {state.me.isAdmin && (
                <Link href="/admin" className="block px-3 py-2 hover:bg-hover" onClick={() => setNavOpen(false)}>
                  管理者画面
                </Link>
              )}
            </nav>
          )}
        </div>
      )}
      {state.status === "pending" && (
        <div data-testid="header-auth-pending" className="h-8 w-40 rounded bg-line" aria-hidden />
      )}
      {state.status === "out" && (
        <div className="flex items-center gap-2 text-sm">
          <Link href="/login" className="rounded-lg border border-control bg-surface px-3 py-1.5 font-semibold hover:bg-hover">
            ログイン
          </Link>
          <Link href="/signup" className="rounded-lg bg-brand px-3 py-1.5 font-semibold text-white hover:bg-brand-hover">
            新規登録
          </Link>
        </div>
      )}
      {state.status === "in" && (
        <div ref={menuRef} className="relative text-sm">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => {
              setNavOpen(false);
              setMenuOpen((o) => !o);
            }}
            className="rounded-lg border border-control bg-surface px-3 py-1.5 hover:bg-hover"
          >
            {state.me.displayName} ▼
          </button>
          {menuOpen && (
            <div className="absolute right-0 z-10 mt-1 w-44 rounded-lg border border-line bg-surface py-1 shadow-card">
              <Link href="/settings" className="block px-3 py-2 hover:bg-hover" onClick={() => setMenuOpen(false)}>
                アカウント設定
              </Link>
              <button type="button" onClick={onLogout} className="block w-full px-3 py-2 text-left hover:bg-hover">
                ログアウト
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
