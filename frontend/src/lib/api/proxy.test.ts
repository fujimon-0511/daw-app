// @vitest-environment node
// Next.js から Go への転送（13 の 4章、#55）のテスト。本物の Go は使わず、fetch を偽物にする。
import { describe, expect, it, vi } from "vitest";
import { forwardToGo, MAX_BODY_BYTES, type ProxyOptions } from "./proxy";

const SECRET = "test-proxy-secret-0123456789abcdef"; // テスト用（本物ではない）
const GO = "http://backend:8080";

type Captured = { url: string; init: RequestInit & { headers: Headers } };

function setup(response: Response | (() => Promise<Response>), overrides: Partial<ProxyOptions> = {}) {
  const calls: Captured[] = [];
  const logs: string[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: { ...init, headers: new Headers(init?.headers) } });
    return typeof response === "function" ? response() : response;
  });
  const options: ProxyOptions = {
    goApiUrl: GO,
    secret: SECRET,
    fetch: fetchImpl as unknown as typeof fetch,
    randomUUID: () => "11111111-2222-4333-8444-555555555555",
    log: (line) => logs.push(line),
    ...overrides,
  };
  return { calls, logs, options };
}

function browserRequest(path: string, init: RequestInit = {}) {
  return new Request(`http://localhost:3000${path}`, init);
}

describe("forwardToGo", () => {
  it("大きすぎる本文は、Go へ送らずに 413 を返す（#94）", async () => {
    const { calls, options } = setup(new Response(null, { status: 204 }));
    const send = (length: string) =>
      forwardToGo(browserRequest("/api/v1/songs/a/data", { method: "PUT", body: "{}", headers: { "content-length": length } }), options);

    const res = await send(String(MAX_BODY_BYTES + 1));
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: "REQUEST_TOO_LARGE" } });
    expect(calls).toHaveLength(0);

    expect((await send(String(MAX_BODY_BYTES))).status).toBe(204);
  });

  it("同じパスとクエリで Go へ送り、合言葉・リクエストID を付ける", async () => {
    const { calls, options } = setup(new Response('{"status":"ok"}', { status: 200 }));

    const res = await forwardToGo(browserRequest("/api/v1/health?x=1"), options);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"status":"ok"}');
    expect(calls[0].url).toBe(`${GO}/api/v1/health?x=1`);
    expect(calls[0].init.headers.get("x-proxy-secret")).toBe(SECRET);
    expect(calls[0].init.headers.get("x-request-id")).toBe("11111111-2222-4333-8444-555555555555");
    // リダイレクトは自分で追いかけない（13 の 4.2）
    expect(calls[0].init.redirect).toBe("manual");
  });

  it("ブラウザが送ってきた合言葉・IP・リクエストID は捨てて付け直す（偽れないように）", async () => {
    const { calls, options } = setup(new Response(null, { status: 204 }));

    await forwardToGo(
      browserRequest("/api/v1/auth/logout", {
        method: "POST",
        headers: {
          "x-proxy-secret": "fake",
          "x-client-ip": "198.51.100.1",
          "x-request-id": "fake-id",
          "x-real-ip": "203.0.113.5",
          origin: "http://localhost:3000",
          cookie: "access=abc",
        },
      }),
      options,
    );

    const h = calls[0].init.headers;
    expect(h.get("x-proxy-secret")).toBe(SECRET);
    expect(h.get("x-client-ip")).toBe("203.0.113.5");
    expect(h.get("x-request-id")).toBe("11111111-2222-4333-8444-555555555555");
    // Origin と Cookie はそのまま渡す（Go が Origin とログインを確かめる）
    expect(h.get("origin")).toBe("http://localhost:3000");
    expect(h.get("cookie")).toBe("access=abc");
  });

  it("利用者の IP は x-real-ip、無ければ x-forwarded-for の先頭から取る", async () => {
    const { calls, options } = setup(() => Promise.resolve(new Response(null, { status: 204 })));

    await forwardToGo(browserRequest("/api/v1/health", { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }), options);
    await forwardToGo(browserRequest("/api/v1/health"), options);

    expect(calls[0].init.headers.get("x-client-ip")).toBe("203.0.113.9");
    // 分からないときは付けない（Go がつないできた相手の IP を使う）
    expect(calls[1].init.headers.has("x-client-ip")).toBe(false);
  });

  it("本文をそのまま送る", async () => {
    const { calls, options } = setup(new Response("{}", { status: 200 }));

    await forwardToGo(
      browserRequest("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"email":"user@example.com"}',
      }),
      options,
    );

    expect(calls[0].init.method).toBe("POST");
    expect(new TextDecoder().decode(calls[0].init.body as ArrayBuffer)).toBe('{"email":"user@example.com"}');
    expect(calls[0].init.headers.get("content-type")).toBe("application/json");
  });

  it("Go の返事の番号・Set-Cookie（複数）・Location をそのまま返す", async () => {
    const headers = new Headers({ location: "https://accounts.google.com/o/oauth2/auth" });
    headers.append("set-cookie", "access=a; Path=/; HttpOnly");
    headers.append("set-cookie", "refresh=b; Path=/api/v1/auth/refresh; HttpOnly");
    const { options } = setup(new Response(null, { status: 302, headers }));

    const res = await forwardToGo(browserRequest("/api/v1/auth/google/start"), options);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://accounts.google.com/o/oauth2/auth");
    expect(res.headers.getSetCookie()).toEqual([
      "access=a; Path=/; HttpOnly",
      "refresh=b; Path=/api/v1/auth/refresh; HttpOnly",
    ]);
  });

  it("圧縮の印（content-encoding・content-length）は返さない（fetch が本文をほどいているため）", async () => {
    const { options } = setup(
      new Response("{}", { status: 200, headers: { "content-encoding": "gzip", "content-length": "99", "x-request-id": "abc" } }),
    );

    const res = await forwardToGo(browserRequest("/api/v1/health"), options);

    expect(res.headers.has("content-encoding")).toBe(false);
    expect(res.headers.has("content-length")).toBe(false);
    expect(res.headers.get("x-request-id")).toBe("abc");
  });

  it("x-real-ip が空なら x-forwarded-for を使う", async () => {
    const { calls, options } = setup(new Response(null, { status: 204 }));

    await forwardToGo(
      browserRequest("/api/v1/health", { headers: { "x-real-ip": " ", "x-forwarded-for": "203.0.113.7" } }),
      options,
    );

    expect(calls[0].init.headers.get("x-client-ip")).toBe("203.0.113.7");
  });

  it("Go に時間内につながらなければ 504 UPSTREAM_TIMEOUT（13 の 4.2）", async () => {
    const timeout = Object.assign(new Error("timeout"), { name: "TimeoutError" });
    const { options, logs } = setup(() => Promise.reject(timeout));

    const res = await forwardToGo(browserRequest("/api/v1/health"), options);

    expect(res.status).toBe(504);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.error.code).toBe("UPSTREAM_TIMEOUT");
    expect(body.error.requestId).toBe("11111111-2222-4333-8444-555555555555");
    expect(logs.join("\n")).toContain("504");
  });

  it("Go につながらなければ 503 SERVICE_UNAVAILABLE", async () => {
    const { options } = setup(() => Promise.reject(new TypeError("fetch failed")));

    const res = await forwardToGo(browserRequest("/api/v1/health"), options);

    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("SERVICE_UNAVAILABLE");
  });

  it("設定（GO_API_URL・合言葉）が無ければ Go へ送らず 503", async () => {
    for (const overrides of [{ goApiUrl: undefined }, { secret: "" }]) {
      const { calls, options } = setup(new Response(null, { status: 200 }), overrides);

      const res = await forwardToGo(browserRequest("/api/v1/health"), options);

      expect(res.status).toBe(503);
      expect(calls).toHaveLength(0);
    }
  });

  it("ログ（1 行）に合言葉・Cookie・クエリを出さない（13 の 8.1・8.3）", async () => {
    const { options, logs } = setup(new Response(null, { status: 204 }));

    await forwardToGo(
      browserRequest("/api/v1/health?token=secret-token", { headers: { cookie: "access=abc" } }),
      options,
    );

    expect(logs).toHaveLength(1);
    const line = JSON.parse(logs[0]);
    expect(line).toMatchObject({ requestId: "11111111-2222-4333-8444-555555555555", method: "GET", path: "/api/v1/health", status: 204 });
    expect(logs[0]).not.toContain(SECRET);
    expect(logs[0]).not.toContain("secret-token");
    expect(logs[0]).not.toContain("access=abc");
  });
});
