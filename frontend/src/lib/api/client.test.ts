// @vitest-environment node
// API の呼び出しと自動の更新（13 の 5.4、#58）のテスト
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, REFRESH_INVALID } from "./client";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** 失敗するはずの呼び出しから ApiError を取り出す */
async function fail(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("成功してしまった");
}

const unauthenticated = () => json(401, { error: { code: "UNAUTHENTICATED", message: "", requestId: "r1" } });

/** URL ごとに、返す返事を順番に決めた偽の fetch */
function fakeFetch(routes: Record<string, Array<() => Response | Promise<Response>>>) {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const next = routes[url]?.shift();
    if (!next) throw new Error(`予想していない呼び出し: ${url}`);
    return next();
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

describe("api.request", () => {
  it("成功したら JSON を返す。Cookie を送る設定で呼ぶ", async () => {
    const f = fakeFetch({ "/api/v1/me": [() => json(200, { id: "u1" })] });
    const api = createApiClient(f.impl);

    await expect(api.request("/me")).resolves.toEqual({ id: "u1" });
    const init = (f.impl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit;
    expect(init.credentials).toBe("same-origin");
  });

  it("UNAUTHENTICATED なら自動で更新して 1 回だけやり直す", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated, () => json(200, { id: "u1" })],
      "/api/v1/auth/refresh": [() => json(200, { refreshed: true })],
    });
    const api = createApiClient(f.impl);

    await expect(api.request("/me")).resolves.toEqual({ id: "u1" });
    expect(f.calls).toEqual(["GET /api/v1/me", "POST /api/v1/auth/refresh", "GET /api/v1/me"]);
  });

  it("ほかのタブが更新済み（refreshed=false）でも、そのままやり直す", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated, () => json(200, { id: "u1" })],
      "/api/v1/auth/refresh": [() => json(200, { refreshed: false })],
    });
    await expect(createApiClient(f.impl).request("/me")).resolves.toEqual({ id: "u1" });
  });

  it("ほかのタブが更新中で、新しい Cookie がまだ届いていなければ、少し待ってもう 1 回だけやり直す（#99）", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated, unauthenticated, () => json(200, { id: "u1" })],
      "/api/v1/auth/refresh": [() => json(200, { refreshed: false })],
    });
    const api = createApiClient(f.impl, 0);
    await expect(api.request("/me")).resolves.toEqual({ id: "u1" });
    expect(f.calls.filter((c) => c.includes("refresh"))).toHaveLength(1);
  });

  it("更新もできなければ REFRESH_INVALID（ログインし直し）", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated],
      "/api/v1/auth/refresh": [() => json(401, { error: { code: "REFRESH_INVALID", message: "", requestId: "r2" } })],
    });

    const err = await fail(createApiClient(f.impl).request("/me"));

    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe(REFRESH_INVALID);
    expect(err.needsLogin).toBe(true);
  });

  it("更新がサーバーの不調（500）なら、ログインし直しにはしない", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated],
      "/api/v1/auth/refresh": [() => json(500, { error: { code: "INTERNAL", message: "", requestId: "r3" } })],
    });

    const err = await fail(createApiClient(f.impl).request("/me"));

    expect(err.status).toBe(500);
    expect(err.needsLogin).toBe(false);
    expect(err.requestId).toBe("r3");
  });

  it("更新が通信の失敗なら、ログインし直しにはしない", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated],
      "/api/v1/auth/refresh": [() => Promise.reject(new TypeError("Failed to fetch"))],
    });

    const err = await fail(createApiClient(f.impl).request("/me"));

    expect(err).toBeInstanceOf(TypeError);
  });

  it("やり直しても 401 なら、もう更新しない（無限に繰り返さない）", async () => {
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated, unauthenticated],
      "/api/v1/auth/refresh": [() => json(200, { refreshed: true })],
    });

    const err = await fail(createApiClient(f.impl).request("/me"));

    expect(err.code).toBe("UNAUTHENTICATED");
    expect(f.calls.filter((c) => c.includes("refresh"))).toHaveLength(1);
  });

  it("INVALID_CREDENTIALS など、ほかの 401 では更新しない", async () => {
    const f = fakeFetch({
      "/api/v1/auth/login": [() => json(401, { error: { code: "INVALID_CREDENTIALS", message: "", requestId: "r3" } })],
    });

    const err = await fail(createApiClient(f.impl)
      .request("/auth/login", { method: "POST", body: { email: "user@example.com", password: "x" } }));

    expect(err.code).toBe("INVALID_CREDENTIALS");
    expect(f.calls).toEqual(["POST /api/v1/auth/login"]);
  });

  it("同時に 401 になっても、更新は 1 回だけ（ほかは結果を待つ）", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const f = fakeFetch({
      "/api/v1/me": [unauthenticated, unauthenticated, () => json(200, { id: "a" }), () => json(200, { id: "b" })],
      "/api/v1/auth/refresh": [async () => (await gate, json(200, { refreshed: true }))],
    });
    const api = createApiClient(f.impl);

    const both = Promise.all([api.request("/me"), api.request("/me")]);
    await new Promise((r) => setTimeout(r, 10));
    release();

    await expect(both).resolves.toHaveLength(2);
    expect(f.calls.filter((c) => c.includes("refresh"))).toHaveLength(1);
  });

  it("エラーの形でない返事（Go まで届かない等）も ApiError にする", async () => {
    const f = fakeFetch({ "/api/v1/me": [() => new Response("<html>", { status: 502 })] });

    const err = await fail(createApiClient(f.impl).request("/me"));

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });

  it("204 は中身なしで成功", async () => {
    const f = fakeFetch({ "/api/v1/auth/logout": [() => new Response(null, { status: 204 })] });
    await expect(createApiClient(f.impl).request("/auth/logout", { method: "POST" })).resolves.toBeUndefined();
  });

  it("本文の無い 202（A-09）も中身なしで成功", async () => {
    const f = fakeFetch({ "/api/v1/auth/password/forgot": [() => new Response(null, { status: 202 })] });
    await expect(
      createApiClient(f.impl).request("/auth/password/forgot", { method: "POST", body: { email: "a@example.com" } }),
    ).resolves.toBeUndefined();
  });
});
