import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const cookie = request.headers.get("cookie") || "";
    const res = await fetch(`${config.apiBaseUrl}/api/admin/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookie },
      cache: "no-store",
    });

    const data = await res.json();
    const headers = new Headers();
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) headers.set("set-cookie", setCookie);
    headers.set("Content-Type", "application/json");

    return new NextResponse(JSON.stringify(data), {
      status: res.status,
      headers,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, message: "Logout proxy error" },
      { status: 500 },
    );
  }
}
