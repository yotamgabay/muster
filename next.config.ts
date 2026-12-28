import type { NextConfig } from "next";

const config: NextConfig = {
  // Release builds carry only what the server needs; see release/pack.mjs.
  ...(process.env.MUSTER_RELEASE ? { output: "standalone" as const, outputFileTracingRoot: process.cwd() } : {}),
  devIndicators: false,
  // The Sprint page is gone; its old addresses lead to Today.
  async redirects() {
    return ["/planner", "/sprint"].flatMap((base) => [
      { source: base, destination: "/", permanent: false },
      { source: `${base}/:path*`, destination: "/", permanent: false },
    ]);
  },
  experimental: {
    // Load a page when it is first opened, so Troop stays small on a work laptop.
    preloadEntriesOnStart: false,
    // A two-hour transcript in Hebrew is larger than the default 1 MB.
    serverActions: { bodySizeLimit: "8mb" },
  },
};
export default config;
