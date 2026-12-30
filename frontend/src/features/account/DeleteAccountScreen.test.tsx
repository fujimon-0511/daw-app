// S-12 退会のテスト（#143、06 の 8.7、14 の 7章）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "@/lib/api/client";
import { RequireLogin } from "@/lib/guards";
import * as accountApi from "./accountApi";
import { DeleteAccountScreen } from "./DeleteAccountScreen";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./accountApi");

const me: Me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "user@example.com",
  displayName: "テスト",
  loginMethod: "password",
  emailVerified: true,
  termsAgreed: true,
  termsAgreedBefore: true,
  currentTermsVersion: "1.0",
  isAdmin: false,
  reauthValidUntil: null,
};
const confirmed = { reauthValidUntil: "2026-12-31T00:10:00Z" };

function open(over: Partial<Me> = {}, error?: string) {
  render(
    <RequireLogin checkTerms={false} loadMe={() => Promise.resolve({ ...me, ...over })}>
      <DeleteAccountScreen error={error} />
    </RequireLogin>,
  );
}

const deleteButton = () => screen.findByRole("button", { name: "退会する" });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(accountApi.countSongs).mockResolvedValue(12);
  vi.mocked(accountApi.reauth).mockResolvedValue(undefined);
  vi.mocked(accountApi.deleteAccount).mockResolvedValue(undefined);
});

describe("① 本人確認", () => {
  it("パスワードが正しければ ② へ進む", async () => {
    open();
    await userEvent.type(await screen.findByLabelText("パスワード"), "password-ok");
    expect(screen.queryByRole("button", { name: "退会する" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(accountApi.reauth).toHaveBeenCalledWith("password-ok");
    expect(await deleteButton()).toBeDisabled();
  });

  it("空のままでは送らない", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "次へ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("パスワードを入力してください");
    expect(accountApi.reauth).not.toHaveBeenCalled();
  });

  it("パスワードが違うと、その場に理由を出して ② へは進まない", async () => {
    vi.mocked(accountApi.reauth).mockRejectedValue(new ApiError(401, "INVALID_CREDENTIALS"));
    open();
    await userEvent.type(await screen.findByLabelText("パスワード"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("パスワードが違います");
    expect(screen.queryByRole("button", { name: "退会する" })).toBeNull();
  });

  it("Google の人にはパスワード欄を出さず、Google で確認へ進める", async () => {
    vi.mocked(accountApi.goToGoogleReauth).mockResolvedValue(undefined);
    open({ loginMethod: "google" });
    await userEvent.click(await screen.findByRole("button", { name: "Google で確認" }));
    expect(screen.queryByLabelText("パスワード")).toBeNull();
    expect(accountApi.goToGoogleReauth).toHaveBeenCalledOnce();
  });

  it("別の Google アカウントで確認して戻ったら、理由を出す", async () => {
    open({ loginMethod: "google" }, "REAUTH_MISMATCH");
    expect(await screen.findByRole("alert")).toHaveTextContent("別の Google アカウント");
  });

  it("Google で確認できなかったら、理由を出す", async () => {
    open({ loginMethod: "google" }, "GOOGLE_AUTH_FAILED");
    expect(await screen.findByRole("alert")).toHaveTextContent("Google での本人確認ができませんでした");
  });

  it("本人確認が済んでいれば ① を飛ばす", async () => {
    open({ loginMethod: "google", ...confirmed });
    expect(await deleteButton()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Google で確認" })).toBeNull();
  });
});

describe("② 確認", () => {
  it("消える曲の数を出し、チェックするまで退会できない。やめるは設定へ戻る", async () => {
    open(confirmed);
    const button = await deleteButton();
    expect(await screen.findByText(/すべての曲（12曲）が消え、元に戻せません/)).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(screen.getByRole("link", { name: "やめる" })).toHaveAttribute("href", "/settings");
    await userEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
  });

  it("曲の数が分からなくても（規約に未同意など）、退会はできる", async () => {
    vi.mocked(accountApi.countSongs).mockRejectedValue(new ApiError(403, "TERMS_NOT_AGREED"));
    open(confirmed);
    expect(await screen.findByText(/すべての曲が消え、元に戻せません/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(await deleteButton()).toBeEnabled();
  });

  it("規約に同意していない人の「やめる」は、同意の画面へ戻る", async () => {
    open({ ...confirmed, termsAgreed: false });
    expect(await screen.findByRole("link", { name: "やめる" })).toHaveAttribute("href", "/terms/agree");
  });

  it("退会すると、ブラウザに残した曲データを消して、退会完了へ移る", async () => {
    localStorage.setItem("daw:unsaved:a", "1");
    localStorage.setItem("daw:unsaved:b", "2");
    localStorage.setItem("other", "3");
    open(confirmed);
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(await deleteButton());
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/goodbye"));
    expect(accountApi.deleteAccount).toHaveBeenCalledOnce();
    expect(Object.keys(localStorage)).toEqual(["other"]);
  });

  it("失敗したら、曲データの退避は消さず、理由を出してやり直せる", async () => {
    localStorage.setItem("daw:unsaved:a", "1");
    vi.mocked(accountApi.deleteAccount).mockRejectedValue(new ApiError(500, "INTERNAL_ERROR", "req-1"));
    open(confirmed);
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(await deleteButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("req-1");
    expect(localStorage.getItem("daw:unsaved:a")).toBe("1");
    expect(replace).not.toHaveBeenCalled();
    expect(await deleteButton()).toBeEnabled();
  });

  it("続けて押しても、退会は 1 回だけ送る", async () => {
    vi.mocked(accountApi.deleteAccount).mockReturnValue(new Promise(() => {}));
    open(confirmed);
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.dblClick(await deleteButton());
    expect(accountApi.deleteAccount).toHaveBeenCalledOnce();
  });

  it("ログインが切れていたら、ログインし直してここへ戻る", async () => {
    vi.mocked(accountApi.deleteAccount).mockRejectedValue(new ApiError(401, "REFRESH_INVALID"));
    open(confirmed);
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(await deleteButton());
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?next=%2Fsettings%2Fdelete"));
  });

  it("本人確認の期限が切れていたら ① に戻す", async () => {
    vi.mocked(accountApi.deleteAccount).mockRejectedValue(new ApiError(403, "REAUTH_REQUIRED"));
    open(confirmed);
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(await deleteButton());
    expect(await screen.findByLabelText("パスワード")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("もう一度、本人確認をしてください");
  });
});
