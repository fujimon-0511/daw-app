// ログイン不要の画面（S-06・S-07 など）を開いたとき、サーバーで「ログイン中か」を確かめる（05 の 4.7、#110）。
// アクセストークンが有効なら S-02 へ移す。期限が切れているだけの人・確かめられないときは画面をそのまま見せる
// （ログインし直しても困らないため。本当に守るのは Go の API）。
// サーバー（src/proxy.ts）の中だけで使う。

/** Go の返事を待つ上限。画面の表示を遅らせすぎないよう短くする */
export const LOGGED_IN_CHECK_TIMEOUT_MS = 3_000;

export type LoggedInCheckOptions = {
  /** Go の URL（環境変数 GO_API_URL） */
  goApiUrl: string | undefined;
  /** Go との合言葉（環境変数 PROXY_SHARED_SECRET。秘密なのでログに出さない） */
  secret: string | undefined;
  /** 利用者の IP（Go のレート制限が人ごとに数えられるように） */
  clientIP?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

/** ブラウザから来た Cookie をそのまま付けて自分の情報（A-12）を取り、200 ならログイン中 */
export async function isLoggedInOnServer(cookie: string | null, options: LoggedInCheckOptions): Promise<boolean> {
  if (!cookie || !options.goApiUrl || !options.secret) return false;
  const fetchImpl = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? LOGGED_IN_CHECK_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${options.goApiUrl.replace(/\/+$/, "")}/api/v1/me`, {
      method: "GET",
      headers: { cookie, "x-proxy-secret": options.secret, accept: "application/json", ...(options.clientIP && { "x-client-ip": options.clientIP }) },
      redirect: "manual",
      cache: "no-store",
      signal: controller.signal,
    });
    return res.status === 200;
  } catch {
    // つながらない・時間切れ：画面をそのまま見せる
    return false;
  } finally {
    clearTimeout(timer);
  }
}
