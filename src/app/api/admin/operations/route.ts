import { NextResponse } from "next/server";
import { verifyAdminAccess } from "@/lib/telegramAuth";
import { ensureSchema, getSql } from "@/lib/db";
import { getEthiopiaNow } from "@/lib/courseTime";

export async function GET(request: Request) {
  if (!verifyAdminAccess(request).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }
  const started = Date.now();
  try {
    await ensureSchema();
    const sql = getSql();
    const today = getEthiopiaNow().dateStr;
    const [summary] = await sql`
      SELECT
        (SELECT count(*)::int FROM spiritual_courses WHERE is_active) AS active,
        (SELECT count(*)::int FROM course_attendance WHERE session_date = ${today}) AS attendance,
        (SELECT count(*)::int FROM course_enrollments e JOIN spiritual_courses c ON e.course_id = c.id
          WHERE c.is_active AND e.approval_status = 'pending') AS pending,
        (SELECT count(*)::int FROM portal_admin_events
          WHERE created_at >= NOW() - INTERVAL '24 hours' AND status >= 500) AS errors
    `;
    const events = await sql`
      SELECT id, created_at, actor, action, course_id, target_id, status, duration_ms
      FROM portal_admin_events ORDER BY id DESC LIMIT 50
    `;
    return NextResponse.json({ summary, events, today, elapsed: Date.now() - started });
  } catch {
    console.error("portal_operations_unavailable");
    return NextResponse.json({ error: "የስርዓቱን ሁኔታ ማረጋገጥ አልተቻለም።" }, { status: 503 });
  }
}
