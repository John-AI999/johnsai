import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // JohnsAI is a private, signed-in app: every page is per-request, nothing is cached across users.
  cacheComponents: false,
  serverExternalPackages: ["pdf-parse"],
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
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
