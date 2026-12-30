// API の呼び出し（13 の 5.4）。画面からの API はすべてここを通す。
//
// - エラーは 13 の 5.1 の形を ApiError に変える。画面は HTTP の番号ではなく code で動きを決める
// - 401 のうち UNAUTHENTICATED（アクセストークンの期限切れなど）のときだけ、自動で更新（A-03）して 1 回だけやり直す
//   （ログインの INVALID_CREDENTIALS などでは更新しない）
// - 更新は同じタブの中では同時に 1 つだけ。ほかの呼び出しはその結果を待つ（14 の 3.3）
import type { components } from "./schema";

export type Me = components["schemas"]["Me"];
export type AuthUser = components["schemas"]["AuthUser"];
export type ErrorDetail = components["schemas"]["ErrorDetail"];

/** 更新もできず、ログインし直しが要るときのコード（画面は S-06 へ移す） */
export const REFRESH_INVALID = "REFRESH_INVALID";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId?: string,
    readonly details: ErrorDetail[] = [],
  ) {
    super(`API エラー ${status} ${code}`);
    this.name = "ApiError";
  }

  /** ログインし直しが要るか（更新もできなかった） */
  get needsLogin(): boolean {
    return this.code === REFRESH_INVALID;
  }
}

const API_BASE = "/api/v1";

type RequestOptions = {
  method?: string;
  /** JSON にして送る本文 */
  body?: unknown;
};

/** ほかのタブの更新で届く新しい Cookie を待つ時間 */
const OTHER_TAB_WAIT_MS = 500;

// by：このタブが更新した（self）か、ほかのタブが少し前に更新していた（other）か
type Refreshed = { by: "self" | "other" } | null;

export function createApiClient(fetchImpl: typeof fetch = (...args) => fetch(...args), otherTabWaitMs = OTHER_TAB_WAIT_MS) {
  let refreshing: Promise<Refreshed> | null = null;

  function send(path: string, opts: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return fetchImpl(API_BASE + path, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: "same-origin",
      cache: "no-store",
    });
  }

  /**
   * アクセストークンを更新する。同時に呼ばれたら、最初の 1 回の結果を皆で待つ。
   * 401 なら null（ログインし直し）。サーバーの不調や通信の失敗は、そのエラーを投げる
   */
  function refresh(): Promise<Refreshed> {
    if (!refreshing) {
      refreshing = send("/auth/refresh", { method: "POST" })
        .then(async (res): Promise<Refreshed> => {
          if (res.ok) {
            const body = (await res.json().catch(() => null)) as components["schemas"]["RefreshResponse"] | null;
            return { by: body?.refreshed === false ? "other" : "self" };
          }
          if (res.status === 401) return null;
          throw await toApiError(res);
        })
        .finally(() => {
          refreshing = null;
        });
    }
    return refreshing;
  }

  async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    let res = await send(path, opts);
    if (res.status === 401) {
      const err = await toApiError(res);
      if (err.code !== "UNAUTHENTICATED") throw err;
      const refreshed = await refresh();
      if (!refreshed) throw new ApiError(401, REFRESH_INVALID, err.requestId);
      res = await send(path, opts);
      if (res.status === 401 && refreshed.by === "other") {
        // ほかのタブの新しい Cookie がまだ届いていないことがあるので、少し待ってもう 1 回だけ試す（#99）
        await new Promise((resolve) => setTimeout(resolve, otherTabWaitMs));
        res = await send(path, opts);
      }
    }
    if (!res.ok) throw await toApiError(res);
    // 本文の無い返事（204、A-09 の 202 など）は undefined
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return { request, refresh };
}

/** エラーの返事を ApiError にする。形が違う（Go まで届かなかったなど）ときは番号だけで作る */
async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as components["schemas"]["ErrorResponse"];
    if (body?.error?.code) {
      return new ApiError(res.status, body.error.code, body.error.requestId, body.error.details ?? []);
    }
  } catch {
    // JSON でなかった
  }
  return new ApiError(res.status, `HTTP_${res.status}`);
}

/** 画面で使う、ふつうの API の呼び出し口 */
export const api = createApiClient();

/** A-12 自分の情報 */
export function getMe(): Promise<Me> {
  return api.request<Me>("/me");
}

/** A-04 ログアウト */
export function logout(): Promise<void> {
  return api.request<void>("/auth/logout", { method: "POST" });
}
