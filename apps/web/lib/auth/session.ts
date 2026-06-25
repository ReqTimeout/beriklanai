import "server-only";
import { cookies } from "next/headers";
import crypto from "crypto";
import { config } from "@/lib/config";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "client" | "viewer";
  clientId?: string;
  permissions: string[];
  expiresAt?: number;
}

const SESSION_COOKIE = config.session.cookieName;

// ============================================================================
// Local JWT validation — avoids backend round-trip + bypasses auth rate limit
// ============================================================================
//
// The admin token is a simple HMAC-SHA256 JWT: `<base64url-payload>.<hex-sig>`.
// Payload format (matches backend/shared/auth/admin.js createAdminToken):
//   { role: "admin", iat: <unix>, exp: <unix> }
//
// By validating locally, we:
//   1. Skip the /api/admin/auth/status call (which gets rate-limited at 30/15min)
//   2. Render pages even when backend is down
//   3. Save a network round-trip per page load
//
// Admin tokens are short-lived (12h) — user must re-login when expired.
// ============================================================================

interface JwtPayload {
  role?: string;
  iat?: number;
  exp?: number;
}

function base64UrlDecode(value: string): string {
  const normalized = String(value || "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const padding = normalized.length % 4;
  const padded = padding ? normalized + "=".repeat(4 - padding) : normalized;
  return Buffer.from(padded, "base64").toString("utf8");
}

function verifyAdminJwt(token: string): JwtPayload | null {
  const raw = String(token || "");
  if (!raw.includes(".")) return null;
  const [encoded, signature] = raw.split(".");
  if (!encoded || !signature) return null;

  const secret = process.env.ADMIN_TOKEN_SECRET || "";
  if (!secret) {
    // Misconfigured — fail closed
    console.error("[auth/session] ADMIN_TOKEN_SECRET not set in env");
    return null;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("hex");

  // Constant-time comparison
  if (
    signature.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encoded)) as JwtPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.role !== "admin" && payload.role !== "viewer") return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Read admin session from cookie. Validates JWT locally (no backend call).
 * Returns null if cookie missing, signature invalid, or token expired.
 */
export async function getSession(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const payload = verifyAdminJwt(token);
  if (!payload) return null;

  return {
    id: "admin",
    email: "admin@openclaw.local",
    name: "Admin",
    role: payload.role as "admin" | "viewer",
    permissions: ["*"],
    expiresAt: payload.exp,
  };
}

export async function isAuthenticated(): Promise<boolean> {
  return (await getSession()) !== null;
}