import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyAdminAccess } from "@/lib/telegramAuth";
import { verifyOfflineScannerToken } from "@/lib/courseAccess";
import { getEthiopiaNow } from "@/lib/courseTime";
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

function getEthiopiaDateAndMinutesFromIso(iso: string): {
  dateStr: string;
  minutesOfDay: number;
} {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    const now = getEthiopiaNow();
    return { dateStr: now.dateStr, minutesOfDay: now.minutesSinceMidnight };
  }
  const ethMs = parsed.getTime() + 3 * 60 * 60 * 1000;
  const d = new Date(ethMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    minutesOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function parseClassTimeMinutes(classTime: string): number {
  const parts = String(classTime || "17:30").split(":");
  const h = Number(parts[0] ?? 17);
  const m = Number(parts[1] ?? 30);
  if (Number.isNaN(h) || Number.isNaN(m)) return 17 * 60 + 30;
  return h * 60 + m;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = Number(searchParams.get("courseId"));
    const token = searchParams.get("token") || "";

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

    const courseRows = await sql`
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
    `;

    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const studentsRows = await sql`
      SELECT
        e.id AS enrollment_id,
        e.full_name,
        e.phone_number,
        e.telegram_id,
        e.badge_token,
        ARRAY(
          SELECT DISTINCT ce2.badge_token
          FROM course_enrollments ce2
          WHERE ce2.telegram_id = e.telegram_id
        ) AS known_tokens
      FROM course_enrollments e
      WHERE e.course_id = ${courseId}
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

    const courseRows = await sql`
      SELECT id, title, class_time, grace_minutes
      FROM spiritual_courses
      WHERE id = ${courseId}
      LIMIT 1
    `;
    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }
    const course = courseRows[0];
    const classMin = parseClassTimeMinutes(String(course.class_time || "17:30"));
    const graceMin = Number(course.grace_minutes ?? 15);

    let synced = 0;
    let skipped = 0;
    let failed = 0;

    for (const item of scans) {
      try {
        let enrollmentId = Number(item.enrollmentId || 0);
        let studentName = "";
        let telegramId = "";

        if (enrollmentId) {
          const rows = await sql`
            SELECT id, full_name, telegram_id
            FROM course_enrollments
            WHERE id = ${enrollmentId} AND course_id = ${courseId}
            LIMIT 1
          `;
          if (rows.length > 0) {
            studentName = String(rows[0].full_name);
            telegramId = String(rows[0].telegram_id);
          } else {
            enrollmentId = 0;
          }
        }

        if (!enrollmentId && item.badgeToken) {
          const cleanToken = String(item.badgeToken)
            .replace(/^EEGG-BADGE:/, "")
            .trim();
          const bRows = await sql`
            SELECT id, course_id, telegram_id, full_name
            FROM course_enrollments
            WHERE badge_token = ${cleanToken}
            LIMIT 1
          `;
          if (bRows.length > 0) {
            if (Number(bRows[0].course_id) === courseId) {
              enrollmentId = Number(bRows[0].id);
              studentName = String(bRows[0].full_name);
              telegramId = String(bRows[0].telegram_id);
            } else {
              const targetRows = await sql`
                SELECT id, full_name, telegram_id
                FROM course_enrollments
                WHERE course_id = ${courseId} AND telegram_id = ${bRows[0].telegram_id}
                LIMIT 1
              `;
              if (targetRows.length > 0) {
                enrollmentId = Number(targetRows[0].id);
                studentName = String(targetRows[0].full_name);
                telegramId = String(targetRows[0].telegram_id);
              }
            }
          }
        }

        if (!enrollmentId) {
          failed += 1;
          continue;
        }

        const ethTime = getEthiopiaDateAndMinutesFromIso(
          item.scannedAtIso || new Date().toISOString()
        );
        const targetDate =
          item.sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(item.sessionDate)
            ? item.sessionDate
            : ethTime.dateStr;
        const status: "present" | "late" =
          ethTime.minutesOfDay <= classMin + graceMin ? "present" : "late";

        const existing = await sql`
          SELECT id FROM course_attendance
          WHERE course_id = ${courseId}
            AND enrollment_id = ${enrollmentId}
            AND session_date = ${targetDate}
          LIMIT 1
        `;

        if (existing.length > 0) {
          skipped += 1;
          continue;
        }

        await sql`
          INSERT INTO course_attendance (course_id, enrollment_id, session_date, status, checked_in_at, method)
          VALUES (
            ${courseId},
            ${enrollmentId},
            ${targetDate},
            ${status},
            ${item.scannedAtIso ? new Date(item.scannedAtIso) : new Date()},
            'offline_qr'
          )
          ON CONFLICT (course_id, enrollment_id, session_date) DO NOTHING
        `;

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

    return NextResponse.json({ ok: true, synced, skipped, failed });
  } catch (err) {
    console.error("POST /api/scan-offline error:", err);
    return NextResponse.json(
      { error: "Failed to sync offline scans" },
      { status: 500 }
    );
  }
}
