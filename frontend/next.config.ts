import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // docker compose の中では NEXT_DIST_DIR=.next-docker にして、手元の .next と分ける
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
