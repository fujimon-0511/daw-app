// proxy（ログイン中の人をログイン不要の画面からマイページへ移す）のテスト（05 の 4.7、#137）
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isLoggedInOnServer } from "@/lib/auth/loggedIn";
import { config, proxy } from "./proxy";

vi.mock("@/lib/auth/loggedIn");

const request = (path: string) => new NextRequest(`https://app.example.com${path}`, { headers: { cookie: "access=x" } });

beforeEach(() => vi.mocked(isLoggedInOnServer).mockReset());

describe("proxy", () => {
  it("ログイン中なら /songs へ移す（戻り先の指定は使わない）", async () => {
    vi.mocked(isLoggedInOnServer).mockResolvedValue(true);
    const res = await proxy(request("/login?next=https%3A%2F%2Fevil.example"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://app.example.com/songs");
    expect(vi.mocked(isLoggedInOnServer).mock.calls[0][0]).toBe("access=x");
  });

  it("ログインしていなければ、そのまま見せる", async () => {
    vi.mocked(isLoggedInOnServer).mockResolvedValue(false);
    const res = await proxy(request("/login"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("対象は S-06・S-07・S-09 だけ（S-08・S-10 はログイン中でもトークンを処理する。05 の 4.7）", () => {
    expect(config.matcher).toEqual(["/login", "/signup", "/password/forgot"]);
  });
});
