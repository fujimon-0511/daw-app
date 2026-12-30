// S-11 アカウント設定（ログイン方法と退会への入口。#143）のテスト
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/api/client";
import { RequireLogin } from "@/lib/guards";
import { SettingsScreen } from "./SettingsScreen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const me = { id: "u1", email: "user@example.com", displayName: "テスト", loginMethod: "password", termsAgreed: true } as Me;
const open = (over: Partial<Me> = {}) =>
  render(
    <RequireLogin loadMe={() => Promise.resolve({ ...me, ...over })}>
      <SettingsScreen />
    </RequireLogin>,
  );

describe("SettingsScreen", () => {
  it("メールの人には、メールアドレスを出す", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "アカウント設定" })).toBeInTheDocument();
    expect(screen.getByText("user@example.com")).toBeInTheDocument();
  });

  it("Google の人には、Google でログインしていることを出す", async () => {
    open({ loginMethod: "google" });
    expect(await screen.findByText("Google アカウントでログインしています")).toBeInTheDocument();
  });

  it("退会の手続きへ進める", async () => {
    open();
    expect(await screen.findByRole("link", { name: "退会の手続きへ" })).toHaveAttribute("href", "/settings/delete");
  });
});
