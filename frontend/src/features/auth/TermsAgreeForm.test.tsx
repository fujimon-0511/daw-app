// S-13 利用規約への同意のテスト（#59）
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "@/lib/api/client";
import { RequireLogin } from "@/lib/guards";
import { TermsAgreeForm } from "./TermsAgreeForm";
import * as authApi from "./authApi";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./authApi");

const me: Me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "user@example.com",
  displayName: "テスト",
  loginMethod: "google",
  emailVerified: true,
  termsAgreed: false,
  currentTermsVersion: "1.1",
  isAdmin: false,
  reauthValidUntil: null,
};

function renderForm(next?: string) {
  render(
    <RequireLogin checkTerms={false} loadMe={() => Promise.resolve(me)}>
      <TermsAgreeForm next={next} />
    </RequireLogin>,
  );
}

beforeEach(() => {
  replace.mockReset();
  vi.mocked(authApi.agreeToTerms).mockReset();
  vi.mocked(authApi.logout).mockReset();
});

describe("TermsAgreeForm", () => {
  it("版の番号を見せ、同意にチェックするまで「同意して続ける」を押せない", async () => {
    renderForm();
    const button = await screen.findByRole("button", { name: "同意して続ける" });
    expect(screen.getByText(/版 1\.1/)).toBeInTheDocument();
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
  });

  it("規約・ポリシーは新しいタブで開く", async () => {
    renderForm();
    const terms = await screen.findByRole("link", { name: /利用規約/ });
    expect(terms).toHaveAttribute("href", "/terms");
    expect(terms).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "プライバシーポリシー" })).toHaveAttribute("target", "_blank");
  });

  it("同意すると今の版を送り、戻り先（同じサイトの中）へ移る", async () => {
    vi.mocked(authApi.agreeToTerms).mockResolvedValue(undefined);
    renderForm("/songs/abc");
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "同意して続ける" }));

    expect(authApi.agreeToTerms).toHaveBeenCalledWith("1.1");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs/abc"));
  });

  it("戻り先がほかのサイトなら、マイページへ移る", async () => {
    vi.mocked(authApi.agreeToTerms).mockResolvedValue(undefined);
    renderForm("https://evil.example");
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "同意して続ける" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/songs"));
  });

  it("同意に失敗したらエラーを出し、移らない", async () => {
    vi.mocked(authApi.agreeToTerms).mockRejectedValue(new ApiError(400, "TERMS_VERSION_MISMATCH"));
    renderForm();
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "同意して続ける" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("読み込み直して");
    expect(replace).not.toHaveBeenCalled();
  });

  it("同意しないときはログアウトでき、トップへ移る", async () => {
    vi.mocked(authApi.logout).mockResolvedValue(undefined);
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    expect(authApi.logout).toHaveBeenCalled();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });
});
