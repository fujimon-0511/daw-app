// Next.js の proxy（画面を描く前に通る所）。ログイン中の人がログイン不要の画面（S-06 ログイン・S-07 新規登録・S-09 パスワード再設定）を
// 開いたら、S-02 マイページへ移す（05 の 4.7、#110）。判定の中身は lib/auth/loggedIn.ts
import { type NextRequest, NextResponse } from "next/server";
import { pickClientIP } from "@/lib/api/proxy";
import { isLoggedInOnServer } from "@/lib/auth/loggedIn";

export async function proxy(request: NextRequest) {
  const loggedIn = await isLoggedInOnServer(request.headers.get("cookie"), {
    goApiUrl: process.env.GO_API_URL,
    secret: process.env.PROXY_SHARED_SECRET,
    clientIP: pickClientIP(request.headers),
  });
  if (loggedIn) {
    return NextResponse.redirect(new URL("/songs", request.url));
  }
  return NextResponse.next();
}

// ここに並べた画面だけで動く（ほかの画面・/api には関係しない）。
// S-08 メール確認・S-10 新しいパスワードは、ログイン中でもトークンを処理するので入れない（05 の 4.7）
export const config = {
  matcher: ["/login", "/signup", "/password/forgot"],
};
