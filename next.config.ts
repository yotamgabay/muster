import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  experimental: {
    // Load a page when it is first opened, so Muster stays small on a work laptop.
    preloadEntriesOnStart: false,
    // A two-hour transcript in Hebrew is larger than the default 1 MB.
    serverActions: { bodySizeLimit: "8mb" },
  },
};
export default config;
