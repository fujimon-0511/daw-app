import { describe, expect, it, vi } from "vitest";
import { isLoggedInOnServer } from "./loggedIn";

const base = { goApiUrl: "http://go:8080", secret: "s3cret" };

function okFetch(status: number) {
  return vi.fn(async () => new Response(null, { status }));
}

describe("isLoggedInOnServer（ログイン不要の画面でサーバーが確かめる。05 の 4.7）", () => {
  it("Cookie を付けて Go の /api/v1/me を呼び、200 ならログイン中", async () => {
    const fetch = okFetch(200);
    await expect(isLoggedInOnServer("a=1; b=2", { ...base, fetch })).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://go:8080/api/v1/me");
    const headers = new Headers(init.headers);
    expect(headers.get("cookie")).toBe("a=1; b=2");
    expect(headers.get("x-proxy-secret")).toBe("s3cret");
    expect(init.redirect).toBe("manual");
  });

  it("利用者の IP を Go に渡す（渡さないと、全員が 1 つのレート制限の枠を分け合う。#96）", async () => {
    const fetch = okFetch(200);
    await isLoggedInOnServer("a=1", { ...base, fetch, clientIP: "203.0.113.5" });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("x-client-ip")).toBe("203.0.113.5");
  });

  it("401 などはログインしていない（期限が切れているだけの人にも画面を見せてよい）", async () => {
    await expect(isLoggedInOnServer("a=1", { ...base, fetch: okFetch(401) })).resolves.toBe(false);
    await expect(isLoggedInOnServer("a=1", { ...base, fetch: okFetch(500) })).resolves.toBe(false);
  });

  it("Cookie が無ければ Go を呼ばない", async () => {
    const fetch = okFetch(200);
    await expect(isLoggedInOnServer(null, { ...base, fetch })).resolves.toBe(false);
    await expect(isLoggedInOnServer("", { ...base, fetch })).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("設定が無いとき・Go につながらないときは、画面をそのまま見せる（false）", async () => {
    const fetch = okFetch(200);
    await expect(isLoggedInOnServer("a=1", { goApiUrl: undefined, secret: "s", fetch })).resolves.toBe(false);
    await expect(isLoggedInOnServer("a=1", { goApiUrl: "http://go", secret: undefined, fetch })).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    const broken = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(isLoggedInOnServer("a=1", { ...base, fetch: broken })).resolves.toBe(false);
  });

  it("Go が時間内に返事をしなければ、待たずに false", async () => {
    const slow = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    await expect(isLoggedInOnServer("a=1", { ...base, fetch: slow, timeoutMs: 10 })).resolves.toBe(false);
  });
});
