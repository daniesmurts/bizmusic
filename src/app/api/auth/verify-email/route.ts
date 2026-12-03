import { NextRequest, NextResponse } from "next/server";
import { verifyEmailToken } from "@/lib/actions/auth";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const ok = token ? await verifyEmailToken(token) : false;

  // Relative Location: behind the YC gateway req.nextUrl carries the
  // container's internal host (0.0.0.0:8080), which browsers cannot open.
  const location = ok ? "/dashboard" : "/login?notice=verify_link_invalid";
  return new NextResponse(null, { status: 307, headers: { Location: location } });
}
