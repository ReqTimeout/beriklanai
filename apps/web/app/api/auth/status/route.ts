import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const cookie = request.headers.get("cookie") || "";
    const res = await fetch(`${config.apiBaseUrl}/api/admin/auth/status`, {
      method: "GET",
      headers: { Cookie: cookie },
      cache: "no-store",
    });

    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { authenticated: false, error: "Status proxy error" },
      { status: 500 },
    );
  }
}
