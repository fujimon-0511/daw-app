// ログインが要る画面の入口の判定（05 の 4.7、#58）のテスト
import { render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "@/lib/api/client";
import { RequireLogin, useMe } from "./RequireLogin";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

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

function Name() {
  return <p>こんにちは {useMe().displayName}</p>;
}

beforeEach(() => {
  replace.mockReset();
  window.history.replaceState(null, "", "/songs?tab=1");
});

describe("RequireLogin", () => {
  it("別の人に変わったら、中身を作り直す（前の人の画面の状態を残さない）", async () => {
    let mounts = 0;
    function Probe() {
      useEffect(() => {
        mounts++;
      }, []);
      return null;
    }
    const view = render(
      <RequireLogin loadMe={() => Promise.resolve(me)}>
        <Probe />
      </RequireLogin>,
    );
    await waitFor(() => expect(mounts).toBe(1));
    view.rerender(
      <RequireLogin loadMe={() => Promise.resolve({ ...me, id: "0193f6a2-0000-7000-8000-000000000002" })}>
        <Probe />
      </RequireLogin>,
    );
    await waitFor(() => expect(mounts).toBe(2));
  });

  it("確かめるまでは読み込み中だけを出し、ログイン中なら中身を出す", async () => {
    let resolve: (m: Me) => void = () => {};
    const loadMe = () => new Promise<Me>((r) => (resolve = r));
    render(
      <RequireLogin loadMe={loadMe}>
        <Name />
      </RequireLogin>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("読み込み中");
    expect(screen.queryByText(/こんにちは/)).not.toBeInTheDocument();

    resolve(me);
    expect(await screen.findByText("こんにちは テスト")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("ログインしていなければ（更新もできない）、戻り先を付けてログイン画面へ", async () => {
    const loadMe = () => Promise.reject(new ApiError(401, "REFRESH_INVALID"));
    render(
      <RequireLogin loadMe={loadMe}>
        <Name />
      </RequireLogin>,
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?next=%2Fsongs%3Ftab%3D1"));
    expect(screen.queryByText(/こんにちは/)).not.toBeInTheDocument();
  });

  it("規約の今の版に同意していなければ S-13 へ", async () => {
    render(
      <RequireLogin loadMe={() => Promise.resolve({ ...me, termsAgreed: false })}>
        <Name />
      </RequireLogin>,
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/terms/agree?next=%2Fsongs%3Ftab%3D1"));
  });

  it("S-12・S-13 では規約の判定をしない", async () => {
    render(
      <RequireLogin checkTerms={false} loadMe={() => Promise.resolve({ ...me, termsAgreed: false })}>
        <Name />
      </RequireLogin>,
    );

    expect(await screen.findByText("こんにちは テスト")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("サーバーの不調なら、移らずに問い合わせ番号付きの案内を出す", async () => {
    render(
      <RequireLogin loadMe={() => Promise.reject(new ApiError(503, "SERVICE_UNAVAILABLE", "req-1"))}>
        <Name />
      </RequireLogin>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("req-1");
    expect(replace).not.toHaveBeenCalled();
  });
});
