import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyAdminAccess } from "@/lib/telegramAuth";
import { verifyOfflineScannerToken } from "@/lib/courseAccess";
import { evaluateOfflineCheckIn, type OfflineCourse } from "@/lib/courseTime";
import { notifyStudentCheckIn } from "@/lib/telegramNotify";

export const dynamic = "force-dynamic";

function authorizeOfflineRequest(
  req: NextRequest,
  courseId: number,
  token: string
): boolean {
  if (verifyOfflineScannerToken(courseId, token)) return true;
  if (verifyAdminAccess(req).authorized) return true;
  return false;
}

async function loadCourse(sql: ReturnType<typeof getSql>, courseId: number) {
  return sql`
    SELECT
      id,
      title,
      TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
      TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
      class_time,
      grace_minutes,
      early_minutes,
      duration_minutes,
      class_days,
      is_active
    FROM spiritual_courses
    WHERE id = ${courseId}
    LIMIT 1
  ` as unknown as Promise<OfflineCourse[]>;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = Number(searchParams.get("courseId"));
    const token = req.headers.get("x-scanner-token") || searchParams.get("token") || "";

    if (!courseId || Number.isNaN(courseId)) {
      return NextResponse.json(
        { error: "Valid courseId is required" },
        { status: 400 }
      );
    }

    if (!authorizeOfflineRequest(req, courseId, token)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await ensureSchema();
    const sql = getSql();

    const courseRows = await loadCourse(sql, courseId);
    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const studentsRows = await sql`
      SELECT
        e.id AS enrollment_id,
        e.full_name,
        e.phone_number,
        e.badge_token,
        ARRAY(
          SELECT DISTINCT ce2.badge_token
          FROM course_enrollments ce2
          WHERE ce2.telegram_id = e.telegram_id
        ) AS known_tokens
      FROM course_enrollments e
      WHERE e.course_id = ${courseId} AND e.approval_status = 'approved'
      ORDER BY e.full_name ASC
    `;

    return NextResponse.json({
      ok: true,
      downloadedAt: new Date().toISOString(),
      course: courseRows[0],
      students: studentsRows,
    });
  } catch (err) {
    console.error("GET /api/scan-offline error:", err);
    return NextResponse.json(
      { error: "Failed to load offline bundle" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      courseId?: number;
      token?: string;
      scans?: Array<{
        id?: string;
        manual?: boolean;
        enrollmentId?: number;
        badgeToken?: string;
        scannedAtIso?: string;
        sessionDate?: string;
      }>;
    };

    const courseId = Number(body.courseId);
    const token = String(body.token || "");
    const scans = Array.isArray(body.scans) ? body.scans : [];

    if (!courseId || Number.isNaN(courseId)) {
      return NextResponse.json(
        { error: "Valid courseId is required" },
        { status: 400 }
      );
    }

    if (!authorizeOfflineRequest(req, courseId, token)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await ensureSchema();
    const sql = getSql();

    const courseRows = await loadCourse(sql, courseId);
    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }
    const course = courseRows[0];
    const timeErrors: Record<string, string> = Object.create(null);
    const confirmed: string[] = [];
    let synced = 0;
    let skipped = 0;
    let failed = 0;

    for (const item of scans) {
      try {
        const check = evaluateOfflineCheckIn(course, item.scannedAtIso, item.sessionDate);
        if ("error" in check) {
          failed += 1;
          if (item.id && check.error) timeErrors[item.id] = check.error;
          continue;
        }
        const { status, dateStr: targetDate, scannedAt } = check;
        const badge = String(item.badgeToken || "").replace(/^EEGG-BADGE:/, "").trim();
        const rows = await sql`
          SELECT e.id, e.full_name, e.telegram_id
          FROM course_enrollments e
          JOIN course_enrollments badge ON badge.telegram_id = e.telegram_id
          WHERE e.course_id = ${courseId} AND e.approval_status = 'approved'
            AND badge.badge_token = ${badge}
          LIMIT 1
        `;
        const enrollmentId = Number(rows[0]?.id);
        if (!enrollmentId || (item.enrollmentId && Number(item.enrollmentId) !== enrollmentId)) {
          failed += 1;
          continue;
        }
        const studentName = String(rows[0].full_name);
        const telegramId = String(rows[0].telegram_id);
        const inserted = await sql`
          INSERT INTO course_attendance (course_id, enrollment_id, session_date, status, checked_in_at, method)
          VALUES (
            ${courseId},
            ${enrollmentId},
            ${targetDate},
            ${status},
            ${scannedAt},
            ${item.manual === true ? "offline_manual" : "offline_qr"}
          )
          ON CONFLICT (course_id, enrollment_id, session_date) DO NOTHING
          RETURNING id
        `;

        if (item.id) confirmed.push(item.id);
        if (!inserted.length) {
          skipped += 1;
          continue;
        }
        synced += 1;

        if (telegramId) {
          void notifyStudentCheckIn({
            telegramId,
            studentName,
            courseTitle: String(course.title),
            sessionDateYmd: targetDate,
            status,
          });
        }
      } catch {
        failed += 1;
      }
    }

    // Old clients clear the entire queue on any 2xx response.
    if (failed && scans.some(item => !item?.id)) {
      return NextResponse.json({ error: "ያልተላኩ ስካኖች አሉ። ድጋሚ ይሞክሩ።", synced, skipped, failed }, { status: 409 });
    }
    return NextResponse.json({ ok: true, synced, skipped, failed, confirmed, timeErrors });
  } catch (err) {
    console.error("POST /api/scan-offline error:", err);
    return NextResponse.json(
      { error: "Failed to sync offline scans" },
      { status: 500 }
    );
  }
}
