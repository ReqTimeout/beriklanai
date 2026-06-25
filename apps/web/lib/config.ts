/**
 * Centralized environment configuration.
 * Use NEXT_PUBLIC_* prefix for client-side access.
 */

export const config = {
  // Backend API base URL (chat-server.js at port 3000)
  apiBaseUrl:
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.BACKEND_URL ||
    "http://localhost:3000",

  // WebSocket URL
  wsUrl:
    process.env.NEXT_PUBLIC_WS_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/^http/, "ws") ||
    "ws://localhost:3000",

  // Frontend port
  port: Number(process.env.PORT || 3001),

  // App metadata
  appName: "OpenClaw Agency OS",
  appShortName: "AgencyOS",
  appDescription: "AI-powered marketing operations platform",

  // Feature flags
  features: {
    websocket: process.env.NEXT_PUBLIC_FEATURE_WS !== "false",
    realtime: process.env.NEXT_PUBLIC_FEATURE_REALTIME !== "false",
  },

  // Session / auth
  session: {
    cookieName: process.env.SESSION_COOKIE_NAME || "admin_token",
  },
} as const;

export type AppConfig = typeof config;
