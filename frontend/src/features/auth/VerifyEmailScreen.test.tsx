// S-08 メール確認のテスト（#61）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, REFRESH_INVALID } from "@/lib/api/client";
import { VerifyEmailScreen } from "./VerifyEmailScreen";
import * as authApi from "./authApi";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./authApi");

const me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "a@example.com",
  displayName: "たろう",
  loginMethod: "password" as const,
  emailVerified: false,
  termsAgreed: true,
  termsAgreedBefore: true,
  currentTermsVersion: "1.0",
  isAdmin: false,
  reauthValidUntil: null,
};

function openAt(url: string) {
  window.history.replaceState(null, "", url);
}

beforeEach(() => {
  replace.mockReset();
  vi.mocked(authApi.verifyEmail).mockReset();
  vi.mocked(authApi.resendVerification).mockReset();
  vi.mocked(authApi.getMe).mockReset();
  vi.mocked(authApi.getMe).mockResolvedValue(me);
});

afterEach(() => openAt("/"));

describe("VerifyEmailScreen（リンクから開いたとき）", () => {
  it("トークンを本文で送り、URL からすぐ消す。確認できたらマイページへ移る", async () => {
    vi.mocked(authApi.verifyEmail).mockResolvedValue({ ...me, emailVerified: true });
    openAt("/verify-email?token=abc_DEF-123");
    render(<VerifyEmailScreen />);

    await waitFor(() => expect(authApi.verifyEmail).toHaveBeenCalledWith("abc_DEF-123"));
    expect(window.location.search).toBe("");
    expect(await screen.findByText("確認できました")).toBeInTheDocument();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs"));
    expect(authApi.verifyEmail).toHaveBeenCalledTimes(1);
  });

  it("期限切れ・使用済みなら、案内と「確認メールを送り直す」を出す", async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue(new ApiError(400, "EMAIL_TOKEN_INVALID"));
    vi.mocked(authApi.resendVerification).mockResolvedValue({ alreadyVerified: false });
    openAt("/verify-email?token=old");
    render(<VerifyEmailScreen />);

    expect(await screen.findByText(/リンクの期限が切れています/)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "確認メールを送り直す" }));

    expect(authApi.resendVerification).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("heading", { name: "確認メールを送りました" })).toBeInTheDocument();
  });

  it("送り直すときにログインしていなければ、ログインの画面へ案内する（戻り先は S-08）", async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue(new ApiError(400, "EMAIL_TOKEN_INVALID"));
    vi.mocked(authApi.resendVerification).mockRejectedValue(new ApiError(401, REFRESH_INVALID));
    openAt("/verify-email?token=old");
    render(<VerifyEmailScreen />);

    await userEvent.click(await screen.findByRole("button", { name: "確認メールを送り直す" }));

    expect(await screen.findByText(/ログインしてから/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ログイン" })).toHaveAttribute("href", "/login?next=%2Fverify-email");
  });
});

describe("VerifyEmailScreen（ログインしていないとき。#134）", () => {
  it.each(["/verify-email", "/verify-email?token=old"])("%s：再送のボタンの代わりに、先にログインを案内する", async (path) => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue(new ApiError(400, "EMAIL_TOKEN_INVALID"));
    vi.mocked(authApi.getMe).mockRejectedValue(new ApiError(401, REFRESH_INVALID));
    openAt(path);
    render(<VerifyEmailScreen />);

    expect(await screen.findByRole("link", { name: "ログイン" })).toHaveAttribute("href", "/login?next=%2Fverify-email");
    expect(screen.queryByRole("button", { name: /送/ })).not.toBeInTheDocument();
  });
});

describe("VerifyEmailScreen（登録のあと・送りました）", () => {
  it("送ったアドレスと、迷惑メールの案内、「先に曲を作り始める」を出す", async () => {
    openAt("/verify-email");
    render(<VerifyEmailScreen />);

    expect(await screen.findByRole("heading", { name: "確認メールを送りました" })).toBeInTheDocument();
    expect(await screen.findByText(/a@example\.com/)).toBeInTheDocument();
    expect(screen.getByText(/迷惑メール/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "先に曲を作り始める" })).toHaveAttribute("href", "/songs");
    expect(authApi.verifyEmail).not.toHaveBeenCalled();
  });

  it("next があれば「先に曲を作り始める」の行き先にする（同じサイトの中だけ）", async () => {
    openAt("/verify-email?next=%2Fsongs%2Fabc");
    render(<VerifyEmailScreen />);
    expect(await screen.findByRole("link", { name: "先に曲を作り始める" })).toHaveAttribute("href", "/songs/abc");
  });

  it("「もう一度送る」は、決めた秒数のあとで押せる", async () => {
    openAt("/verify-email");
    render(<VerifyEmailScreen resendCooldownSec={60} />);
    expect(await screen.findByRole("button", { name: /もう一度送る/ })).toBeDisabled();
  });

  it("押すと再送し、送ったことを知らせる", async () => {
    vi.mocked(authApi.resendVerification).mockResolvedValue({ alreadyVerified: false });
    openAt("/verify-email");
    render(<VerifyEmailScreen resendCooldownSec={0} />);

    await userEvent.click(await screen.findByRole("button", { name: /もう一度送る/ }));

    expect(authApi.resendVerification).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status")).toHaveTextContent("確認メールをもう一度送りました");
  });

  it("確認済みなら、その旨を出す", async () => {
    vi.mocked(authApi.resendVerification).mockResolvedValue({ alreadyVerified: true });
    openAt("/verify-email");
    render(<VerifyEmailScreen resendCooldownSec={0} />);

    await userEvent.click(await screen.findByRole("button", { name: /もう一度送る/ }));

    expect(await screen.findByText(/確認済みです/)).toBeInTheDocument();
  });

  it("回数の上限（RATE_LIMITED）なら、少し待つよう案内する", async () => {
    vi.mocked(authApi.resendVerification).mockRejectedValue(new ApiError(429, "RATE_LIMITED"));
    openAt("/verify-email");
    render(<VerifyEmailScreen resendCooldownSec={0} />);

    await userEvent.click(await screen.findByRole("button", { name: /もう一度送る/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("少し時間をおいて");
  });

  it("開いたときにもう確認済みなら、マイページへの案内を出す", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue({ ...me, emailVerified: true });
    openAt("/verify-email");
    render(<VerifyEmailScreen />);

    expect(await screen.findByText(/確認済みです/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "マイページへ" })).toHaveAttribute("href", "/songs");
  });
});
