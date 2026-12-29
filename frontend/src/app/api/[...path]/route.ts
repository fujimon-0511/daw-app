// /api/* を Go へ転送する（13 の 4章）。中身は lib/api/proxy.ts
import { forwardToGo, PROXY_TIMEOUT_MS } from "@/lib/api/proxy";

// 転送の待ち時間の上限（秒）。Vercel にもこの長さまで待ってもらう
export const maxDuration = 60;

async function handler(request: Request): Promise<Response> {
  return forwardToGo(request, {
    goApiUrl: process.env.GO_API_URL,
    secret: process.env.PROXY_SHARED_SECRET,
    timeoutMs: PROXY_TIMEOUT_MS,
  });
}

export { handler as DELETE, handler as GET, handler as HEAD, handler as PATCH, handler as POST, handler as PUT };
