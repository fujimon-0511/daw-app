// S-06 ログインのテスト（#59）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/Toast";
import { ApiError } from "@/lib/api/client";
import { LoginForm } from "./LoginForm";
import * as authApi from "./authApi";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./authApi");

const user = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "a@example.com",
  displayName: "テスト",
  emailVerified: true,
};

beforeEach(() => {
  replace.mockReset();
  vi.mocked(authApi.login).mockReset();
});

async function fill(email = "a@example.com", password = "password123") {
  await userEvent.type(screen.getByLabelText("メールアドレス"), email);
  await userEvent.type(screen.getByLabelText("パスワード"), password);
}

describe("LoginForm", () => {
  it("入力してログインすると、マイページへ移る（置き換え）", async () => {
    vi.mocked(authApi.login).mockResolvedValue(user);
    render(<LoginForm />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));

    expect(authApi.login).toHaveBeenCalledWith("a@example.com", "password123");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs"));
  });

  it("next があれば、同じサイトの中のときだけそこへ戻る", async () => {
    vi.mocked(authApi.login).mockResolvedValue(user);
    render(<LoginForm next="/songs/abc" />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs/abc"));
  });

  it("next がほかのサイトなら無視する", async () => {
    vi.mocked(authApi.login).mockResolvedValue(user);
    render(<LoginForm next="//evil.example" />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs"));
  });

  it("メールかパスワードが空なら API を呼ばずに入力欄の下へ出す", async () => {
    render(<LoginForm />);
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));

    expect(authApi.login).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(2);
  });

  it("INVALID_CREDENTIALS は、どちらが違うかを教えない文にする", async () => {
    vi.mocked(authApi.login).mockRejectedValue(new ApiError(401, "INVALID_CREDENTIALS"));
    render(<LoginForm />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("メールアドレスかパスワードが違います");
    expect(replace).not.toHaveBeenCalled();
  });

  it("RATE_LIMITED は少し待つよう案内する", async () => {
    vi.mocked(authApi.login).mockRejectedValue(new ApiError(429, "RATE_LIMITED"));
    render(<LoginForm />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("少し時間をおいて");
  });

  it("送信中は二重に押せない", async () => {
    vi.mocked(authApi.login).mockReturnValue(new Promise(() => {}));
    render(<LoginForm />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    expect(screen.getByRole("button", { name: "ログイン" })).toBeDisabled();
  });

  it.each([
    ["GOOGLE_AUTH_FAILED", /Google でのログインができませんでした/],
    ["GOOGLE_EMAIL_NOT_VERIFIED", /確認が済んでいません/],
    ["EMAIL_USES_PASSWORD", /メールとパスワードでログインしてください/],
    ["RATE_LIMITED", /少し時間をおいて/],
    ["<script>", /Google でのログインができませんでした/],
  ])("Google ログインの失敗（%s）の理由を出す", (code, text) => {
    render(<LoginForm error={code} />);
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByText(/script/)).not.toBeInTheDocument();
  });

  it("Google でログインは A-05 への移動。戻り先を引き継ぐ。新規登録へのリンクにも引き継ぐ", () => {
    render(<LoginForm next="/songs/abc" />);
    expect(screen.getByRole("link", { name: /Google でログイン/ })).toHaveAttribute(
      "href",
      "/api/v1/auth/google/start?next=%2Fsongs%2Fabc",
    );
    expect(screen.getByRole("link", { name: "新規登録" })).toHaveAttribute("href", "/signup?next=%2Fsongs%2Fabc");
  });

  it("Google でログインのボタンに Google の G ロゴ（読み上げない画像）があり、名前は「Google でログイン」だけ（#183）", () => {
    render(<LoginForm />);
    const link = screen.getByRole("link", { name: "Google でログイン" });
    const logo = link.querySelector("svg");
    expect(logo).not.toBeNull();
    expect(logo).toHaveAttribute("aria-hidden", "true");
    // 公式の 4 色（青・緑・黄・赤）を使う
    const fills = Array.from(link.querySelectorAll("path")).map((el) => el.getAttribute("fill")?.toUpperCase());
    expect(fills).toEqual(expect.arrayContaining(["#4285F4", "#34A853", "#FBBC05", "#EA4335"]));
  });

  it("パスワードの表示・非表示を切り替えられる", async () => {
    render(<LoginForm />);
    const input = screen.getByLabelText("パスワード");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "パスワードを表示する" }));
    expect(input).toHaveAttribute("type", "text");
  });

  it("「パスワードを忘れた」から再設定の申込み（S-09）へ移れる", () => {
    render(<LoginForm />);
    expect(screen.getByRole("link", { name: "パスワードを忘れた" })).toHaveAttribute("href", "/password/forgot");
  });

  it("再設定のあと（reset）は、新しいパスワードでログインするようお知らせを出す", async () => {
    render(
      <ToastProvider>
        <LoginForm reset />
      </ToastProvider>,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("新しいパスワードでログインしてください");
  });
});
