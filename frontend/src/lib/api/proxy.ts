// Next.js から Go への転送（13 の 4章、16 の 4.2、#55）。サーバー（Route Handler）の中だけで使う。
//
// - ブラウザから来た /api/* を、同じパスとクエリで Go（GO_API_URL）へ送る
// - 合言葉 X-Proxy-Secret・利用者の IP X-Client-IP・リクエストID X-Request-Id は、
//   ブラウザが送ってきたものを捨ててから付け直す（利用者が偽れないように）
// - Go の返事（番号・Set-Cookie・Location・本文）はそのまま返す。リダイレクトは追いかけない
// - Go が時間内に返事をしなければ 504 UPSTREAM_TIMEOUT、つながらなければ 503 SERVICE_UNAVAILABLE

/** 転送の待ち時間の上限。Vercel の maxDuration（60 秒）より少し短くし、Vercel に切られる前に 504 を返す（13 の 4.2） */
export const PROXY_TIMEOUT_MS = 55_000;

/** 送れる本文の上限（曲データの 1MB。これより小さい API ごとの上限は Go が確かめる。13 の 4.3） */
export const MAX_BODY_BYTES = 1024 * 1024;

export type ProxyOptions = {
  /** Go の URL（環境変数 GO_API_URL） */
  goApiUrl: string | undefined;
  /** Go との合言葉（環境変数 PROXY_SHARED_SECRET。秘密なのでログに出さない） */
  secret: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  randomUUID?: () => string;
  /** 1 リクエストにつき 1 行のログ（13 の 8.3） */
  log?: (line: string) => void;
};

// Go へ渡さない、ブラウザから来たヘッダー
const DROP_REQUEST_HEADERS = [
  // 転送のときに付け直すもの（偽れないように）
  "x-proxy-secret",
  "x-client-ip",
  "x-request-id",
  // 1 回のつながりの中だけで意味を持つもの（fetch が自分で付ける）
  "host",
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "expect",
  // 圧縮は Next.js とブラウザの間で行う（fetch が勝手にほどいた本文と食い違わないように）
  "accept-encoding",
];

// ブラウザへ返さない、Go の返事のヘッダー
const DROP_RESPONSE_HEADERS = ["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length", "set-cookie"];

export async function forwardToGo(request: Request, options: ProxyOptions): Promise<Response> {
  const started = Date.now();
  const fetchImpl = options.fetch ?? fetch;
  const requestId = (options.randomUUID ?? (() => crypto.randomUUID()))();
  const log = options.log ?? ((line: string) => console.log(line));
  const url = new URL(request.url);

  const finish = (response: Response) => {
    // クエリにはトークンが入ることがあるので、パスだけを出す
    log(
      JSON.stringify({
        msg: "proxy",
        requestId,
        method: request.method,
        path: url.pathname,
        status: response.status,
        latencyMs: Date.now() - started,
      }),
    );
    return response;
  };

  if (!options.goApiUrl || !options.secret) {
    // 設定の漏れ。値そのものは出さない
    console.error("proxy: GO_API_URL か PROXY_SHARED_SECRET がありません");
    return finish(errorResponse(503, "SERVICE_UNAVAILABLE", "一時的に使えません", requestId));
  }

  // 大きすぎると分かっている本文は、読み込まず、Go へも送らずに断る（#94）
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return finish(errorResponse(413, "REQUEST_TOO_LARGE", "データが大きすぎます", requestId));
  }

  const headers = new Headers(request.headers);
  for (const name of DROP_REQUEST_HEADERS) headers.delete(name);
  headers.set("x-proxy-secret", options.secret);
  headers.set("x-request-id", requestId);
  const clientIP = pickClientIP(request.headers);
  if (clientIP) headers.set("x-client-ip", clientIP);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const target = new URL(url.pathname + url.search, options.goApiUrl);

  let upstream: Response;
  try {
    upstream = await fetchImpl(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? PROXY_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return finish(errorResponse(504, "UPSTREAM_TIMEOUT", "時間内に返事がありませんでした", requestId));
    }
    console.error(`proxy: Go につながりません requestId=${requestId}`);
    return finish(errorResponse(503, "SERVICE_UNAVAILABLE", "一時的に使えません", requestId));
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, name) => {
    if (!DROP_RESPONSE_HEADERS.includes(name.toLowerCase())) responseHeaders.set(name, value);
  });
  // Set-Cookie は 1 つずつ（まとめると壊れる）
  for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append("set-cookie", cookie);

  return finish(
    new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    }),
  );
}

/**
 * 利用者の IP。Vercel が付ける x-real-ip、無ければ x-forwarded-for の先頭（13 の 4.1）。
 * Vercel はこの 2 つを自分で付け直すので、ブラウザが偽ることはできない。分からなければ undefined。
 * 「Vercel の上か」（環境変数 VERCEL）では分けない：この変数は Vercel の設定しだいで入らないことがあり、
 * 入っていないと全員が 1 つのレート制限の枠を分け合ってしまうため（#94）
 */
export function pickClientIP(headers: Headers): string | undefined {
  const realIP = headers.get("x-real-ip")?.trim();
  if (realIP) return realIP;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || undefined;
}

/** Next.js が自分で返すエラー（13 の 5.1 の形） */
function errorResponse(status: number, code: string, message: string, requestId: string): Response {
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { "cache-control": "no-store", "x-request-id": requestId } },
  );
}
