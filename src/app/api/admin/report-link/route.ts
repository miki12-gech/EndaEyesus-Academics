import { NextResponse } from "next/server";
import { createReportLink, verifyAdminAccess } from "@/lib/telegramAuth";

export async function POST(request: Request) {
  if (!verifyAdminAccess(request).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.path === "string" && typeof body.query === "string") {
    const url = createReportLink(body.path, body.query);
    if (url) return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ error: "Invalid report" }, { status: 400 });
}
