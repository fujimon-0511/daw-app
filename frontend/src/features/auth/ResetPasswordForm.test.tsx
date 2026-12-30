// S-10 新しいパスワードの設定のテスト（#61）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { ResetPasswordForm } from "./ResetPasswordForm";
import * as authApi from "./authApi";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./authApi");

function openAt(url: string) {
  window.history.replaceState(null, "", url);
}

beforeEach(() => {
  replace.mockReset();
  vi.mocked(authApi.resetPassword).mockReset();
});

afterEach(() => openAt("/"));

async function fill(password = "new-password", again = password) {
  await userEvent.type(await screen.findByLabelText("新しいパスワード"), password);
  await userEvent.type(screen.getByLabelText("新しいパスワード（もう一度）"), again);
}

describe("ResetPasswordForm", () => {
  it("URL のトークンはすぐ消し、設定できたらログインの画面へ移る（お知らせ付き）", async () => {
    vi.mocked(authApi.resetPassword).mockResolvedValue();
    openAt("/password/reset?token=reset_TOKEN-1");
    render(<ResetPasswordForm />);
    await waitFor(() => expect(window.location.search).toBe(""));

    await fill();
    await userEvent.click(screen.getByRole("button", { name: "設定する" }));

    expect(authApi.resetPassword).toHaveBeenCalledWith("reset_TOKEN-1", "new-password");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?reset=1"));
  });

  it("2 つの入力が違えば、API を呼ばない", async () => {
    openAt("/password/reset?token=t");
    render(<ResetPasswordForm />);
    await fill("new-password", "other-password");
    await userEvent.click(screen.getByRole("button", { name: "設定する" }));

    expect(authApi.resetPassword).not.toHaveBeenCalled();
    expect(screen.getByLabelText("新しいパスワード（もう一度）")).toHaveAccessibleDescription(/同じパスワード/);
  });

  it("8 文字未満なら、API を呼ばない", async () => {
    openAt("/password/reset?token=t");
    render(<ResetPasswordForm />);
    await fill("short");
    await userEvent.click(screen.getByRole("button", { name: "設定する" }));

    expect(authApi.resetPassword).not.toHaveBeenCalled();
    expect(screen.getByLabelText("新しいパスワード")).toHaveAccessibleDescription(/8 文字以上/);
  });

  it("期限切れ・使用済みなら、案内と「もう一度申し込む」を出す", async () => {
    vi.mocked(authApi.resetPassword).mockRejectedValue(new ApiError(400, "EMAIL_TOKEN_INVALID"));
    openAt("/password/reset?token=old");
    render(<ResetPasswordForm />);
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "設定する" }));

    expect(await screen.findByText(/リンクの期限が切れています/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "もう一度申し込む" })).toHaveAttribute("href", "/password/forgot");
    expect(replace).not.toHaveBeenCalled();
  });

  it("トークンが無いときは、もう一度申し込むよう案内する", async () => {
    openAt("/password/reset");
    render(<ResetPasswordForm />);
    expect(await screen.findByRole("link", { name: "もう一度申し込む" })).toHaveAttribute("href", "/password/forgot");
    expect(screen.queryByRole("button", { name: "設定する" })).not.toBeInTheDocument();
  });
});
