import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAccess } from "@/lib/telegramAuth";
import { createOfflineScannerToken } from "@/lib/courseAccess";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = verifyAdminAccess(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const courseId = Number(searchParams.get("courseId"));
  if (!courseId || Number.isNaN(courseId)) {
    return NextResponse.json(
      { error: "Valid courseId is required" },
      { status: 400 }
    );
  }

  const token = createOfflineScannerToken(courseId);
  return NextResponse.json({ ok: true, courseId, token });
}
