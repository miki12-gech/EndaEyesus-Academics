import { audited } from "@/lib/adminAudit";
import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyCourseAccess } from "@/lib/courseAccess";
import { sendTelegramBotMessage } from "@/lib/telegramNotify";

export const dynamic = "force-dynamic";

function escHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = Number(searchParams.get("courseId"));
    if (!courseId || Number.isNaN(courseId)) {
      return NextResponse.json(
        { error: "Valid courseId is required" },
        { status: 400 }
      );
    }

    const auth = await verifyCourseAccess(req, courseId, "approvals");
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await ensureSchema();
    const sql = getSql();

    const courseRows = await sql`
      SELECT id, title, course_round, require_approval
      FROM spiritual_courses
      WHERE id = ${courseId}
      LIMIT 1
    `;
    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const enrollments = await sql`
      SELECT
        id,
        full_name,
        phone_number,
        telegram_id,
        telegram_username,
        approval_status,
        enrolled_at
      FROM course_enrollments
      WHERE course_id = ${courseId}
      ORDER BY
        CASE WHEN approval_status = 'pending' THEN 0 ELSE 1 END,
        enrolled_at DESC
    `;

    return NextResponse.json({
      ok: true,
      course: courseRows[0],
      pending: enrollments.filter((e) => e.approval_status === "pending"),
      approved: enrollments.filter((e) => e.approval_status !== "pending"),
    });
  } catch (err) {
    console.error("GET /api/admin/courses/approvals error:", err);
    return NextResponse.json(
      { error: "Failed to load approvals" },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      courseId?: number;
      enrollmentId?: number;
      action?: "approve" | "remove_with_message";
      message?: string;
    };

    const courseId = Number(body.courseId);
    const enrollmentId = Number(body.enrollmentId);
    const action = body.action;

    if (!courseId || !enrollmentId || !action) {
      return NextResponse.json(
        { error: "courseId, enrollmentId, and action are required" },
        { status: 400 }
      );
    }

    const auth = await verifyCourseAccess(req, courseId, "approvals");
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await ensureSchema();
    const sql = getSql();

    const courseRows = await sql`
      SELECT id, title FROM spiritual_courses WHERE id = ${courseId} LIMIT 1
    `;
    if (courseRows.length === 0) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }
    const courseTitle = String(courseRows[0].title);

    const enrollRows = await sql`
      SELECT id, full_name, telegram_id
      FROM course_enrollments
      WHERE id = ${enrollmentId} AND course_id = ${courseId}
      LIMIT 1
    `;
    if (enrollRows.length === 0) {
      return NextResponse.json(
        { error: "Enrollment not found" },
        { status: 404 }
      );
    }
    const student = enrollRows[0];

    if (action === "approve") {
      await sql`
        UPDATE course_enrollments
        SET approval_status = 'approved'
        WHERE id = ${enrollmentId} AND course_id = ${courseId}
      `;

      if (student.telegram_id) {
        const msg = [
          `✅ <b>ምዝገባዎ ጸድቋል!</b>`,
          ``,
          `ሰላም <b>${escHtml(student.full_name)}</b>፤`,
          `ለ<b>"${escHtml(courseTitle)}"</b> ኮርስ ያደረጉት ምዝገባ በአስተባባሪዎች ጸድቋል።`,
          `አሁን ወደ ቦቱ በመግባት የግል QR መታወቂያዎን መጠቀም ይችላሉ።`,
        ].join("\n");
        await sendTelegramBotMessage(String(student.telegram_id), msg);
      }

      return NextResponse.json({ ok: true });
    }

    if (action === "remove_with_message") {
      const customText = (body.message || "").trim();
      const defaultText = [
        `ሰላም ${student.full_name}፤`,
        `"${courseTitle}" 2ኛ ዙር (Advanced) ኮርስ ስለሆነ እና ከዚህ ቀደም 1ኛ ዙርን ላጠናቀቁ የተዘጋጀ በመሆኑ ምዝገባዎ ከዚህ ኮርስ ተሰርዟል።`,
        `ለእርስዎ የሚስማማ የ1ኛ ዙር መንፈሳዊ ኮርስ እየተዘጋጀ ስለሆነ ሲጀመር እናሳውቅዎታለን። ስለተረዱን እናመሰግናለን!`,
      ].join("\n\n");

      const finalBody = customText || defaultText;
      let dmSent = false;

      if (student.telegram_id) {
        const htmlMsg = [
          `🙏 <b>ስለ "${escHtml(courseTitle)}" ምዝገባ ማሳወቂያ</b>`,
          ``,
          escHtml(finalBody).replace(/\n/g, "\n"),
        ].join("\n");
        dmSent = await sendTelegramBotMessage(
          String(student.telegram_id),
          htmlMsg
        );
      }

      await sql`
        DELETE FROM course_enrollments
        WHERE id = ${enrollmentId} AND course_id = ${courseId}
      `;

      return NextResponse.json({ ok: true, dmSent });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/admin/courses/approvals error:", err);
    return NextResponse.json(
      { error: "Failed to process approval action" },
      { status: 500 }
    );
  }
}

export const POST = audited("approval.action", handlePOST);
