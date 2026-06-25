import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow dev server access from 127.0.0.1 / localhost / LAN IPs
  // Fixes: "Blocked cross-origin request to Next.js dev server"
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "0.0.0.0",
  ],
};

export default nextConfig;
