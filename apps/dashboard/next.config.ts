import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: '/beriklanos',
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['better-sqlite3'],
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
