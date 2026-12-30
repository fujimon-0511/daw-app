// S-09 パスワード再設定の申込みのテスト（#61）
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { ForgotPasswordForm } from "./ForgotPasswordForm";
import * as authApi from "./authApi";

vi.mock("./authApi");

beforeEach(() => {
  vi.mocked(authApi.forgotPassword).mockReset();
});

describe("ForgotPasswordForm", () => {
  it("メールアドレスを送ると、登録の有無にかかわらず同じ「送りました」を出す", async () => {
    vi.mocked(authApi.forgotPassword).mockResolvedValue();
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText("登録したメールアドレス"), " a@example.com ");
    await userEvent.click(screen.getByRole("button", { name: "再設定のメールを送る" }));

    expect(authApi.forgotPassword).toHaveBeenCalledWith("a@example.com");
    expect(await screen.findByRole("heading", { name: "メールを送りました" })).toBeInTheDocument();
    expect(screen.getByText(/迷惑メール/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ログインへ戻る" })).toHaveAttribute("href", "/login");
  });

  it("空なら API を呼ばずに入力欄の下へ出す", async () => {
    render(<ForgotPasswordForm />);
    await userEvent.click(screen.getByRole("button", { name: "再設定のメールを送る" }));
    expect(authApi.forgotPassword).not.toHaveBeenCalled();
    expect(screen.getByLabelText("登録したメールアドレス")).toHaveAccessibleDescription(/入力してください/);
  });

  it("サーバーの VALIDATION_ERROR は入力欄の下に出す", async () => {
    vi.mocked(authApi.forgotPassword).mockRejectedValue(
      new ApiError(400, "VALIDATION_ERROR", "r1", [{ field: "email", reason: "INVALID_FORMAT" }]),
    );
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText("登録したメールアドレス"), "abc");
    await userEvent.click(screen.getByRole("button", { name: "再設定のメールを送る" }));
    expect(await screen.findByLabelText("登録したメールアドレス")).toHaveAccessibleDescription(/メールアドレスの形/);
  });

  it("ログインへ戻るリンクがある", () => {
    render(<ForgotPasswordForm />);
    expect(screen.getByRole("link", { name: "ログインへ戻る" })).toHaveAttribute("href", "/login");
  });
});
