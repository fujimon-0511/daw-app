import path from "node:path";
import type { NextConfig } from "next";

// リポジトリの一番上（frontend の 1 つ上）。shared/ の JSON（曲データの形・音楽データ）を読み込めるようにする
const repoRoot = path.join(__dirname, "..");

const securityHeaders = [
  // 次からは必ず HTTPS でつなぐ（2 年。http の localhost ではブラウザが無視する）
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  // 他のサイトの枠の中に表示させない
  { key: "X-Frame-Options", value: "DENY" },
  // 中身の種類をごまかさせない
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  // docker compose の中では NEXT_DIST_DIR=.next-docker にして、手元の .next と分ける
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: repoRoot,
  // 安全のためのヘッダー（13 の 9章）。同じヘッダーが 2 回当てはまるときは、後ろの設定が勝つ
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // ログインが必要な画面は、ブラウザに残さない（ログアウトのあと「戻る」で見えないように。05 の 8章）
      ...["/songs", "/songs/:id", "/terms/agree", "/settings", "/settings/delete"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      })),
      // メールのリンク（URL にトークンが付く）から開く画面は、リファラーを送らない（page.tsx の meta と二重に守る）
      ...["/verify-email", "/password/reset"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
    ];
  },
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
