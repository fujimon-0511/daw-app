import path from "node:path";
import type { NextConfig } from "next";

// リポジトリの一番上（frontend の 1 つ上）。shared/ の JSON（曲データの形・音楽データ）を読み込めるようにする
const repoRoot = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  // docker compose の中では NEXT_DIST_DIR=.next-docker にして、手元の .next と分ける
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: repoRoot,
  // メールのリンク（URL にトークンが付く）から開く画面は、リファラーを送らない（13 の 9章。page.tsx の meta と二重に守る）
  async headers() {
    return ["/verify-email", "/password/reset"].map((source) => ({
      source,
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    }));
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
