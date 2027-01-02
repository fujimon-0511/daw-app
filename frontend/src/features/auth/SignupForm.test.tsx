// S-07 新規登録のテスト（#59）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { termsOfService } from "@/features/legal";
import { SignupForm } from "./SignupForm";
import * as authApi from "./authApi";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./authApi");

const user = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "a@example.com",
  displayName: "たろう",
  emailVerified: false,
};

beforeEach(() => {
  replace.mockReset();
  vi.mocked(authApi.register).mockReset();
});

async function fill({ name = "たろう", email = "a@example.com", password = "password123" } = {}) {
  await userEvent.type(screen.getByLabelText("表示名"), name);
  await userEvent.type(screen.getByLabelText("メールアドレス"), email);
  await userEvent.type(screen.getByLabelText("パスワード"), password);
}

describe("SignupForm", () => {
  it("規約に同意するまで「登録する」を押せない", async () => {
    render(<SignupForm />);
    const button = screen.getByRole("button", { name: "登録する" });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
  });

  it("規約・ポリシーのリンクは新しいタブで開く", () => {
    render(<SignupForm />);
    const terms = screen.getByRole("link", { name: "利用規約" });
    const privacy = screen.getByRole("link", { name: "プライバシーポリシー" });
    expect(terms).toHaveAttribute("href", "/terms");
    expect(terms).toHaveAttribute("target", "_blank");
    expect(terms).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(privacy).toHaveAttribute("href", "/privacy");
    expect(privacy).toHaveAttribute("target", "_blank");
  });

  it("登録すると、今の規約の版を送り、確認メールの画面（S-08）へ移る", async () => {
    vi.mocked(authApi.register).mockResolvedValue(user);
    render(<SignupForm />);
    await fill();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));

    expect(authApi.register).toHaveBeenCalledWith({
      email: "a@example.com",
      password: "password123",
      displayName: "たろう",
      termsVersion: termsOfService.version,
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/verify-email"));
  });

  it("next があれば、確認メールの画面へ引き継ぐ（「先に曲を作り始める」の行き先）", async () => {
    vi.mocked(authApi.register).mockResolvedValue(user);
    render(<SignupForm next="/songs/abc" />);
    await fill();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/verify-email?next=%2Fsongs%2Fabc"));
  });

  it("パスワードが 8 文字未満・表示名が 30 文字超なら、API を呼ばずに入力欄の下へ出す", async () => {
    render(<SignupForm />);
    await fill({ name: "あ".repeat(31), password: "short" });
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));

    expect(authApi.register).not.toHaveBeenCalled();
    expect(screen.getByText(/8 文字以上/, { selector: "[role=alert]" })).toBeInTheDocument();
    expect(screen.getByText(/30 文字まで/, { selector: "[role=alert]" })).toBeInTheDocument();
  });

  it("パスワードが 72 バイトを超えるなら、API を呼ばない", async () => {
    render(<SignupForm />);
    await fill({ password: "あ".repeat(25) }); // 3 バイト × 25 = 75
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it.each([
    ["EMAIL_TAKEN", 409, "ログインするか、パスワードを再設定してください"],
    ["EMAIL_USES_GOOGLE", 409, "Google"],
    ["TERMS_VERSION_MISMATCH", 400, "読み込み直して"],
    ["RATE_LIMITED", 429, "少し時間をおいて"],
  ])("%s のエラーを分かる文で出す", async (code, status, text) => {
    vi.mocked(authApi.register).mockRejectedValue(new ApiError(status, code));
    render(<SignupForm />);
    await fill();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(replace).not.toHaveBeenCalled();
  });

  it("サーバーの VALIDATION_ERROR は該当の入力欄の下に出す", async () => {
    vi.mocked(authApi.register).mockRejectedValue(
      new ApiError(400, "VALIDATION_ERROR", "r1", [{ field: "email", reason: "INVALID_FORMAT" }]),
    );
    render(<SignupForm />);
    await fill();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    expect(await screen.findByLabelText("メールアドレス")).toHaveAccessibleDescription(/メールアドレスの形/);
  });

  it("「Google で登録」のボタンに Google の G ロゴがあり、名前は「Google で登録」だけ（#183）", () => {
    render(<SignupForm />);
    const link = screen.getByRole("link", { name: "Google で登録" });
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("「Google で登録」は A-05 への移動。ログインへのリンクがある", () => {
    render(<SignupForm />);
    expect(screen.getByRole("link", { name: /Google で登録/ })).toHaveAttribute("href", "/api/v1/auth/google/start");
    expect(screen.getByRole("link", { name: "ログイン" })).toHaveAttribute("href", "/login");
  });
});
