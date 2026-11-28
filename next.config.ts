import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server in .next/standalone; scripts/postbuild.mjs copies in what it spawns.
  output: "standalone",
  cacheComponents: true,
  // Keep visited pages in the browser for 5 minutes (the auto-sync interval) so switching views is instant.
  // router.refresh() after a sync or an action clears them, so data never goes stale silently.
  experimental: { staleTimes: { dynamic: 300 } },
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
