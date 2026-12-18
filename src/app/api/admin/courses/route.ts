import { audited } from "@/lib/adminAudit";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyAdminAccess, verifyTelegramInitData } from "@/lib/telegramAuth";
import {
  extractInitDataFromRequest,
  getStaffAssignmentsForUser,
  roleAllows,
  verifyCourseAccess,
} from "@/lib/courseAccess";
import { getEthiopiaNow, normalizeClassDays } from "@/lib/courseTime";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = verifyAdminAccess(req);
    let allowedCourseIds: Set<number> | null = null;
    let attendanceAllowedIds: Set<number> | null = null;

    if (!auth.authorized) {
      const initData = extractInitDataFromRequest(req);
      const tgUser = initData ? verifyTelegramInitData(initData) : null;
      if (!tgUser) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      const assignments = await getStaffAssignmentsForUser(tgUser);
      if (assignments.length === 0) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      allowedCourseIds = new Set(assignments.map((a) => a.courseId));
      attendanceAllowedIds = new Set(
        assignments
          .filter((a) => roleAllows(a.role, "attendance"))
          .map((a) => a.courseId)
      );
    }

    await ensureSchema();
    const sql = getSql();
    const { dateStr: today } = getEthiopiaNow();
    const url = new URL(req.url);
    const courseIdParam = url.searchParams.get("courseId");
    const sessionDateParam = (url.searchParams.get("sessionDate") || "").trim();
    const sessionDate = /^\d{4}-\d{2}-\d{2}$/.test(sessionDateParam)
      ? sessionDateParam
      : today;

    const allCourses = await sql`
      SELECT
        c.id,
        c.title,
        c.description,
        c.total_days,
        TO_CHAR(c.start_date, 'YYYY-MM-DD') AS start_date,
        TO_CHAR(c.end_date, 'YYYY-MM-DD') AS end_date,
        c.class_time,
        c.grace_minutes,
        c.early_minutes,
        c.duration_minutes,
        c.class_days,
        c.enroll_code,
        c.course_round,
        c.require_approval,
        c.active_session_code,
        TO_CHAR(c.active_session_date, 'YYYY-MM-DD') AS active_session_date,
        c.is_active,
        c.created_at,
        (SELECT COUNT(*)::int FROM course_enrollments e WHERE e.course_id = c.id AND e.approval_status = 'approved') AS enrolled_count,
        (SELECT COUNT(*)::int FROM course_enrollments e WHERE e.course_id = c.id AND e.approval_status = 'pending') AS pending_count,
        (SELECT COUNT(*)::int FROM course_attendance a WHERE a.course_id = c.id AND a.session_date = ${today} AND a.status = 'present') AS today_present,
        (SELECT COUNT(*)::int FROM course_attendance a WHERE a.course_id = c.id AND a.session_date = ${today} AND a.status = 'late') AS today_late
      FROM spiritual_courses c
      ORDER BY c.is_active DESC, c.created_at DESC
    `;

    const courses = allowedCourseIds
      ? allCourses.filter((c) => allowedCourseIds!.has(Number(c.id)))
      : allCourses;

    let roster: unknown[] = [];
    let heldDaysCount = 0;

    if (courseIdParam) {
      const cid = Number(courseIdParam);
      const canReadRoster =
        !attendanceAllowedIds || attendanceAllowedIds.has(cid);
      if (!Number.isNaN(cid) && canReadRoster) {
        const distinctDays = await sql`
          SELECT COUNT(DISTINCT session_date)::int AS cnt
          FROM course_attendance
          WHERE course_id = ${cid}
        `;
        heldDaysCount = Number(distinctDays[0]?.cnt || 0);

        roster = await sql`
          SELECT
            e.id AS enrollment_id,
            e.full_name,
            e.phone_number,
            e.telegram_username,
            e.badge_token,
            e.enrolled_at,
            (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'present') AS present_count,
            (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'late') AS late_count,
            (SELECT a.status FROM course_attendance a WHERE a.enrollment_id = e.id AND a.session_date = ${sessionDate} LIMIT 1) AS today_status,
            (SELECT a.checked_in_at FROM course_attendance a WHERE a.enrollment_id = e.id AND a.session_date = ${sessionDate} LIMIT 1) AS today_checked_in_at
          FROM course_enrollments e
          WHERE e.course_id = ${cid}
          ORDER BY e.full_name ASC
        `;
      }
    }

    return NextResponse.json({
      ok: true,
      today,
      sessionDate,
      courses,
      roster,
      heldDaysCount,
    });
  } catch (error) {
    console.error("Admin courses GET error:", error);
    return NextResponse.json(
      { error: "የኮርሶችን መረጃ ማምጣት አልተቻለም።" },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const auth = verifyAdminAccess(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const body = (await req.json()) as {
      title?: string;
      description?: string;
      totalDays?: number;
      startDate?: string;
      endDate?: string;
      classTime?: string;
      graceMinutes?: number;
      earlyMinutes?: number;
      durationMinutes?: number;
      classDays?: number[];
      courseRound?: number;
      requireApproval?: boolean;
    };

    const title = (body.title || "").trim();
    const startDate = (body.startDate || "").trim();
    const endDate = (body.endDate || "").trim();
    const totalDays = Math.max(1, Number(body.totalDays || 14));
    const classTime = (body.classTime || "17:30").trim();
    const graceMinutes = Math.max(0, Number(body.graceMinutes ?? 15));
    const earlyMinutes = Math.max(0, Number(body.earlyMinutes ?? 60));
    const durationMinutes = Math.max(
      graceMinutes + 5,
      Number(body.durationMinutes ?? 90)
    );
    const classDays = normalizeClassDays(body.classDays);

    if (!title || !startDate || !endDate) {
      return NextResponse.json(
        { error: "እባክዎ የኮርሱን ስም፣ መጀመሪያ እና መጨረሻ ቀን ያስገቡ።" },
        { status: 400 }
      );
    }

    await ensureSchema();
    const sql = getSql();
    const enrollCode = crypto.randomBytes(4).toString("hex").toUpperCase();
    const sessionCode = crypto.randomBytes(4).toString("hex").toUpperCase();
    const { dateStr: today } = getEthiopiaNow();
    const courseRound = Number(body.courseRound) === 2 ? 2 : 1;
    const requireApproval = Boolean(body.requireApproval);

    const created = await sql`
      INSERT INTO spiritual_courses (
        title,
        description,
        total_days,
        start_date,
        end_date,
        class_time,
        grace_minutes,
        early_minutes,
        duration_minutes,
        class_days,
        enroll_code,
        course_round,
        require_approval,
        active_session_code,
        active_session_date
      )
      VALUES (
        ${title},
        ${(body.description || "").trim() || null},
        ${totalDays},
        ${startDate},
        ${endDate},
        ${classTime},
        ${graceMinutes},
        ${earlyMinutes},
        ${durationMinutes},
        ${JSON.stringify(classDays)}::jsonb,
        ${enrollCode},
        ${courseRound},
        ${requireApproval},
        ${sessionCode},
        ${today}
      )
      RETURNING *
    `;

    return NextResponse.json({ ok: true, course: created[0] });
  } catch (error) {
    console.error("Admin courses POST error:", error);
    return NextResponse.json(
      { error: "ኮርሱን መፍጠር አልተቻለም።" },
      { status: 500 }
    );
  }
}

async function handlePATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      courseId?: number;
      action?:
        | "rotate_session"
        | "toggle_active"
        | "manual_attendance"
        | "update_course"
        | "migrate_enrollments"
        | "edit_enrollment";
      fullName?: string;
      phoneNumber?: string;
      sourceCourseId?: number;
      enrollmentId?: number;
      status?: "present" | "late" | "absent";
      sessionDate?: string;
      title?: string;
      description?: string;
      totalDays?: number;
      startDate?: string;
      endDate?: string;
      classTime?: string;
      graceMinutes?: number;
      earlyMinutes?: number;
      durationMinutes?: number;
      classDays?: number[];
      courseRound?: number;
      requireApproval?: boolean;
    };

    const courseId = Number(body.courseId);
    if (!courseId) {
      return NextResponse.json(
        { error: "courseId is required." },
        { status: 400 }
      );
    }

    if (body.action === "manual_attendance") {
      const staffAuth = await verifyCourseAccess(req, courseId, "attendance");
      if (!staffAuth.authorized) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
    } else {
      const auth = verifyAdminAccess(req);
      if (!auth.authorized) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
    }

    await ensureSchema();
    const sql = getSql();
    const { dateStr: today } = getEthiopiaNow();

    if (body.action === "update_course") {
      const title = (body.title || "").trim();
      const startDate = (body.startDate || "").trim();
      const endDate = (body.endDate || "").trim();
      const totalDays = Math.max(1, Number(body.totalDays || 14));
      const classTime = (body.classTime || "17:30").trim();
      const graceMinutes = Math.max(0, Number(body.graceMinutes ?? 15));
      const earlyMinutes = Math.max(0, Number(body.earlyMinutes ?? 60));
      const durationMinutes = Math.max(
        graceMinutes + 5,
        Number(body.durationMinutes ?? 90)
      );
      const classDays = normalizeClassDays(body.classDays);
      const courseRound = Number(body.courseRound) === 2 ? 2 : 1;
      const requireApproval = Boolean(body.requireApproval);

      if (!title || !startDate || !endDate) {
        return NextResponse.json(
          { error: "እባክዎ የኮርሱን ስም፣ መጀመሪያ እና መጨረሻ ቀን ያስገቡ።" },
          { status: 400 }
        );
      }

      const updated = await sql`
        UPDATE spiritual_courses
        SET
          title = ${title},
          description = ${(body.description || "").trim() || null},
          total_days = ${totalDays},
          start_date = ${startDate},
          end_date = ${endDate},
          class_time = ${classTime},
          grace_minutes = ${graceMinutes},
          early_minutes = ${earlyMinutes},
          duration_minutes = ${durationMinutes},
          class_days = ${JSON.stringify(classDays)}::jsonb,
          course_round = ${courseRound},
          require_approval = ${requireApproval}
        WHERE id = ${courseId}
        RETURNING *
      `;
      return NextResponse.json({ ok: true, course: updated[0] });
    }

    if (body.action === "migrate_enrollments") {
      const sourceCourseId = Number(body.sourceCourseId);
      if (!sourceCourseId || sourceCourseId === courseId) {
        return NextResponse.json(
          { error: "እባክዎ ትክክለኛ የቀድሞ ኮርስ ይምረጡ።" },
          { status: 400 }
        );
      }

      const sourceCourses = await sql`
        SELECT id, title FROM spiritual_courses WHERE id = ${sourceCourseId} LIMIT 1
      `;
      if (sourceCourses.length === 0) {
        return NextResponse.json(
          { error: "የተመረጠው የቀድሞ ኮርስ አልተገኘም።" },
          { status: 404 }
        );
      }

      const sourceEnrollments = await sql`
        SELECT telegram_id, telegram_username, full_name, phone_number
        FROM course_enrollments
        WHERE course_id = ${sourceCourseId}
      `;

      if (sourceEnrollments.length === 0) {
        return NextResponse.json(
          { error: "በተመረጠው ኮርስ ውስጥ የተመዘገበ ተማሪ የለም።" },
          { status: 400 }
        );
      }

      let importedCount = 0;
      let skippedCount = 0;

      for (const e of sourceEnrollments) {
        const badgeToken = crypto.randomBytes(8).toString("hex").toUpperCase();
        const inserted = await sql`
          INSERT INTO course_enrollments (
            course_id,
            telegram_id,
            telegram_username,
            full_name,
            phone_number,
            badge_token
          )
          VALUES (
            ${courseId},
            ${e.telegram_id},
            ${e.telegram_username},
            ${e.full_name},
            ${e.phone_number},
            ${badgeToken}
          )
          ON CONFLICT (course_id, telegram_id) DO NOTHING
          RETURNING id
        `;
        if (inserted.length > 0) importedCount += 1;
        else skippedCount += 1;
      }

      return NextResponse.json({
        ok: true,
        importedCount,
        skippedCount,
        message: `✅ ${importedCount} ተማሪዎች ከ"${sourceCourses[0].title}" ወደዚህ ኮርስ ገብተዋል${skippedCount > 0 ? ` (${skippedCount} ቀድመው ተመዝግበው ነበር)` : "!"}`,
      });
    }

    if (body.action === "rotate_session") {
      const newCode = crypto.randomBytes(4).toString("hex").toUpperCase();
      const updated = await sql`
        UPDATE spiritual_courses
        SET active_session_code = ${newCode}, active_session_date = ${today}
        WHERE id = ${courseId}
        RETURNING *
      `;
      return NextResponse.json({ ok: true, course: updated[0] });
    }

    if (body.action === "toggle_active") {
      const updated = await sql`
        UPDATE spiritual_courses
        SET is_active = NOT is_active
        WHERE id = ${courseId}
        RETURNING *
      `;
      return NextResponse.json({ ok: true, course: updated[0] });
    }

    if (body.action === "manual_attendance") {
      const enrollmentId = Number(body.enrollmentId);
      const targetDate = body.sessionDate || today;
      const status = body.status || "present";
      if (!Number.isSafeInteger(enrollmentId) || enrollmentId < 1 ||
          !["absent", "present", "late"].includes(status) || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        return NextResponse.json(
          { error: "Invalid attendance details." },
          { status: 400 }
        );
      }

      if (status === "absent") {
        await sql`
          DELETE FROM course_attendance
          WHERE course_id = ${courseId}
            AND enrollment_id = ${enrollmentId}
            AND session_date = ${targetDate}
        `;
      } else {
        const changed = await sql`
          INSERT INTO course_attendance (course_id, enrollment_id, session_date, status, method)
          SELECT course_id, id, ${targetDate}::date, ${status}, 'manual'
          FROM course_enrollments
          WHERE course_id = ${courseId} AND id = ${enrollmentId} AND approval_status = 'approved'
          ON CONFLICT (course_id, enrollment_id, session_date)
          DO UPDATE SET status = EXCLUDED.status, method = 'manual', checked_in_at = NOW()
          RETURNING id
        `;
        if (!changed.length) {
          return NextResponse.json({ error: "የጸደቀ የኮርስ ምዝገባ አልተገኘም።" }, { status: 404 });
        }
      }

      return NextResponse.json({ ok: true });
    }

    if (body.action === "edit_enrollment") {
      const enrollmentId = Number(body.enrollmentId);
      const fullName = (body.fullName || "").trim();
      const phoneNumber = (body.phoneNumber || "").trim();
      if (!enrollmentId || !fullName) {
        return NextResponse.json(
          { error: "enrollmentId and fullName are required." },
          { status: 400 }
        );
      }

      const updated = phoneNumber
        ? await sql`
            UPDATE course_enrollments
            SET full_name = ${fullName}, phone_number = ${phoneNumber}
            WHERE id = ${enrollmentId} AND course_id = ${courseId}
            RETURNING id, full_name, phone_number
          `
        : await sql`
            UPDATE course_enrollments
            SET full_name = ${fullName}
            WHERE id = ${enrollmentId} AND course_id = ${courseId}
            RETURNING id, full_name, phone_number
          `;

      if (updated.length === 0) {
        return NextResponse.json(
          { error: "ተማሪው አልተገኘም።" },
          { status: 404 }
        );
      }

      return NextResponse.json({ ok: true, enrollment: updated[0] });
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  } catch (error) {
    console.error("Admin courses PATCH error:", error);
    return NextResponse.json(
      { error: "ማስተካከያውን ማስቀመጥ አልተቻለም።" },
      { status: 500 }
    );
  }
}

async function handleDELETE(req: NextRequest) {
  try {
    const auth = verifyAdminAccess(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const url = new URL(req.url);
    const courseId = Number(url.searchParams.get("courseId"));
    if (!courseId) {
      return NextResponse.json(
        { error: "courseId is required." },
        { status: 400 }
      );
    }

    await ensureSchema();
    const sql = getSql();
    await sql`DELETE FROM spiritual_courses WHERE id = ${courseId}`;
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Admin courses DELETE error:", error);
    return NextResponse.json(
      { error: "ኮርሱን ማጥፋት አልተቻለም።" },
      { status: 500 }
    );
  }
}

export const POST = audited("create_course", handlePOST);

export const PATCH = audited("course.action", handlePATCH);

export const DELETE = audited("delete_course", handleDELETE);
