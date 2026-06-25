import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const res = await fetch(`${config.apiBaseUrl}/api/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_key: body.access_key || body.email || body.password }),
      cache: "no-store",
    });

    const data = await res.json();
    const headers = new Headers();
    // Forward Set-Cookie from backend
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) headers.set("set-cookie", setCookie);
    headers.set("Content-Type", "application/json");

    return new NextResponse(JSON.stringify(data), {
      status: res.status,
      headers,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: "Login proxy error" },
      { status: 500 },
    );
  }
}
