// ヘッダーの右側（ログイン状態の出し分け。06 の 3.2、05 の 3.2）のテスト（#59）
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "@/lib/api/client";
import { HeaderAuth } from "./HeaderAuth";
import * as authApi from "./authApi";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/" }));
vi.mock("./authApi");

const me: Me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "user@example.com",
  displayName: "たろう",
  loginMethod: "password",
  emailVerified: true,
  termsAgreed: true,
  termsAgreedBefore: true,
  currentTermsVersion: "1.0",
  isAdmin: false,
  reauthValidUntil: null,
};

beforeEach(() => {
  push.mockReset();
  vi.mocked(authApi.getMe).mockReset();
  vi.mocked(authApi.logout).mockReset();
});

describe("HeaderAuth", () => {
  it("確かめている間は灰色の仮の箱だけで、ログイン・新規登録は出さない", () => {
    vi.mocked(authApi.getMe).mockReturnValue(new Promise(() => {}));
    render(<HeaderAuth />);
    expect(screen.getByTestId("header-auth-pending")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "ログイン" })).not.toBeInTheDocument();
  });

  it("ログインしていなければ、ログインと新規登録のリンクを出す", async () => {
    vi.mocked(authApi.getMe).mockRejectedValue(new ApiError(401, "REFRESH_INVALID"));
    render(<HeaderAuth />);
    expect(await screen.findByRole("link", { name: "ログイン" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "新規登録" })).toHaveAttribute("href", "/signup");
  });

  it("ログイン中なら、表示名のメニューにアカウント設定とログアウトがある。マイページへのリンクも出る", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(me);
    render(<HeaderAuth />);
    expect(await screen.findByRole("link", { name: "マイページ" })).toHaveAttribute("href", "/songs");
    expect(screen.queryByRole("link", { name: "管理者画面" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "ログイン" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /たろう/ }));
    expect(screen.getByRole("link", { name: "アカウント設定" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("button", { name: "ログアウト" })).toBeInTheDocument();
  });

  it("管理者には管理者画面のリンクが出る", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue({ ...me, isAdmin: true });
    render(<HeaderAuth />);
    expect(await screen.findByRole("link", { name: "管理者画面" })).toHaveAttribute("href", "/admin");
  });

  it("ログアウトすると、ログアウトの API を呼んでトップへ移り、ログイン前の表示に戻る", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(me);
    vi.mocked(authApi.logout).mockResolvedValue(undefined);
    render(<HeaderAuth />);
    await userEvent.click(await screen.findByRole("button", { name: /たろう/ }));
    await userEvent.click(screen.getByRole("button", { name: "ログアウト" }));

    expect(authApi.logout).toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(await screen.findByRole("link", { name: "ログイン" })).toBeInTheDocument();
  });

  it("サーバーの不調のときは、ログインしていない表示にせず、何も出さない（ちらつきや誤表示を避ける）", async () => {
    vi.mocked(authApi.getMe).mockRejectedValue(new ApiError(500, "INTERNAL"));
    render(<HeaderAuth />);
    await waitFor(() => expect(screen.queryByTestId("header-auth-pending")).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "新規登録" })).not.toBeInTheDocument();
  });
});

describe("HeaderAuth のスマホ表示（640px 未満は ≡ メニュー。06 の 3.2、#110）", () => {
  it("ログイン中は ≡ ボタンがあり、押すとマイページ・管理者画面のリンクが出る。リンクを押すと閉じる", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue({ ...me, isAdmin: true });
    render(<HeaderAuth />);
    const toggle = await screen.findByRole("button", { name: "メニュー" });
    // 幅の広い画面では出さない（Tailwind の sm: で 640px 以上は隠す）
    expect(toggle.parentElement).toHaveClass("sm:hidden");
    // 広い画面のリンクは 640px 未満で隠す
    expect(screen.getByRole("navigation", { name: "メイン" })).toHaveClass("hidden", "sm:flex");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("navigation", { name: "メインメニュー" })).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("navigation", { name: "メインメニュー" });
    expect(within(menu).getByRole("link", { name: "マイページ" })).toHaveAttribute("href", "/songs");
    expect(within(menu).getByRole("link", { name: "管理者画面" })).toHaveAttribute("href", "/admin");

    await userEvent.click(within(menu).getByRole("link", { name: "マイページ" }));
    expect(screen.queryByRole("navigation", { name: "メインメニュー" })).not.toBeInTheDocument();

    // Escape でも閉じる
    await userEvent.click(toggle);
    expect(screen.getByRole("navigation", { name: "メインメニュー" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("navigation", { name: "メインメニュー" })).not.toBeInTheDocument();
  });

  it("ログインしていなければ ≡ ボタンは出さない（まとめるリンクが無いため）", async () => {
    vi.mocked(authApi.getMe).mockRejectedValue(new ApiError(401, "REFRESH_INVALID"));
    render(<HeaderAuth />);
    await screen.findByRole("link", { name: "ログイン" });
    expect(screen.queryByRole("button", { name: "メニュー" })).not.toBeInTheDocument();
  });

  it("メニューの外側を押す・ブラウザの戻るで閉じる。中を押しても閉じない（#137）", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(me);
    render(<HeaderAuth />);
    const toggle = await screen.findByRole("button", { name: "メニュー" });
    const nav = () => screen.queryByRole("navigation", { name: "メインメニュー" });

    await userEvent.click(toggle);
    await userEvent.pointer({ target: nav()!, keys: "[MouseLeft]" });
    expect(nav()).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(nav()).not.toBeInTheDocument();

    await userEvent.click(toggle);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(nav()).not.toBeInTheDocument();
  });

  it("表示名のメニューも、外側を押す・Escape で閉じる", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(me);
    render(<HeaderAuth />);
    const button = await screen.findByRole("button", { name: /たろう/ });
    await userEvent.click(button);
    expect(screen.getByRole("button", { name: "ログアウト" })).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(screen.queryByRole("button", { name: "ログアウト" })).not.toBeInTheDocument();
    await userEvent.click(button);
    act(() => screen.getByRole("button", { name: "ログアウト" }).focus());
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "ログアウト" })).not.toBeInTheDocument();
    expect(button).toHaveFocus(); // 開閉のボタンへ戻る
  });
});
