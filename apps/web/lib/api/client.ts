/**
 * API client for Agency OS backend.
 * Forwards cookies to backend for auth.
 */

import { config } from "@/lib/config";

export class ApiError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    public body: unknown,
    public url: string,
  ) {
    super(
      `API ${status} ${statusText} (${url}): ${
        typeof body === "string" ? body : JSON.stringify(body).slice(0, 200)
      }`,
    );
    this.name = "ApiError";
  }
}

interface FetchOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  /** Skip error throwing on 4xx/5xx (returns response instead) */
  passthrough?: boolean;
  /** Query params */
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Request timeout in ms (default 30s) */
  timeoutMs?: number;
}

function buildUrl(path: string, query?: FetchOptions["query"]): string {
  const base = config.apiBaseUrl.replace(/\/$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  let url = `${base}${cleanPath}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v != null && v !== "") params.set(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }
  return url;
}

/**
 * Server-side fetch with cookies forwarded to backend.
 * Use this in RSC / Server Actions.
 */
export async function serverFetch<T = unknown>(
  path: string,
  options: FetchOptions = {},
): Promise<T> {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");

  return baseFetch<T>(path, { ...options, cookieHeader });
}

/**
 * Client-side fetch (no cookies, relies on browser to send them).
 * Use this in client components.
 */
export async function clientFetch<T = unknown>(
  path: string,
  options: FetchOptions & { cookieHeader?: string } = {},
): Promise<T> {
  return baseFetch<T>(path, options);
}

async function baseFetch<T = unknown>(
  path: string,
  options: FetchOptions & { cookieHeader?: string } = {},
): Promise<T> {
  const {
    body,
    query,
    passthrough,
    timeoutMs = 30_000,
    headers: rawHeaders,
    cookieHeader,
    ...rest
  } = options;

  const url = buildUrl(path, query);
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(rawHeaders as Record<string, string>),
  };
  if (body && typeof body === "object" && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  if (cookieHeader) {
    headers["cookie"] = cookieHeader;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      ...rest,
      // Always include credentials so the admin_token cookie is forwarded
      // for cross-origin (frontend :3001 -> backend :3000) requests.
      credentials: rest.credentials || "include",
      headers,
      body:
        body == null
          ? undefined
          : body instanceof FormData
            ? body
            : typeof body === "string"
              ? body
              : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, "Timeout", "Request timed out", url);
    }
    throw err;
  }
  clearTimeout(timeoutId);

  const contentType = res.headers.get("content-type") || "";
  let data: unknown = null;
  if (contentType.includes("application/json")) {
    data = await res.json().catch(() => null);
  } else {
    data = await res.text().catch(() => null);
  }

  if (!res.ok && !passthrough) {
    throw new ApiError(res.status, res.statusText, data, url);
  }
  return data as T;
}

export async function apiGet<T = unknown>(path: string): Promise<T> {
  return clientFetch<T>(path);
}

export async function apiPost<T = unknown>(path: string, body: unknown): Promise<T> {
  return clientFetch<T>(path, { method: "POST", body });
}

export async function apiPut<T = unknown>(path: string, body: unknown): Promise<T> {
  return clientFetch<T>(path, { method: "PUT", body });
}

export async function apiDelete<T = unknown>(path: string): Promise<T> {
  return clientFetch<T>(path, { method: "DELETE" });
}
