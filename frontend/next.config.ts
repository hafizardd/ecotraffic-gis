import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "true";

const nextConfig: NextConfig = {
  experimental: { agentUpgrade: false },
  // Discards browser caches saved by an older build (src/context/QueryProvider.tsx).
  env: { NEXT_PUBLIC_BUILD_ID: String(Date.now()) },
  ...(isStaticExport
    ? {
        output: "export",
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
