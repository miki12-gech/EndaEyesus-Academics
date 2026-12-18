import { audited } from "@/lib/adminAudit";
import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyAdminAccess } from "@/lib/telegramAuth";
import { normalizeTelegramUsername } from "@/lib/courseAccess";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = verifyAdminAccess(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    await ensureSchema();
    const sql = getSql();
    const { searchParams } = new URL(req.url);
    const courseId = Number(searchParams.get("courseId"));

    if (!courseId || Number.isNaN(courseId)) {
      return NextResponse.json(
        { error: "Valid courseId is required" },
        { status: 400 }
      );
    }

    const staff = await sql`
      SELECT id, course_id, telegram_username, telegram_id, role, added_by, created_at
      FROM course_staff
      WHERE course_id = ${courseId}
      ORDER BY created_at DESC
    `;

    return NextResponse.json({ ok: true, staff });
  } catch (err) {
    console.error("GET /api/admin/courses/staff error:", err);
    return NextResponse.json(
      { error: "Failed to load course staff" },
      { status: 500 }
    );
  }
}

async function handlePOST(req: NextRequest) {
  const auth = verifyAdminAccess(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    await ensureSchema();
    const sql = getSql();
    const body = (await req.json()) as {
      courseId?: number;
      telegramUsername?: string;
      role?: string;
    };

    const courseId = Number(body.courseId);
    const username = normalizeTelegramUsername(body.telegramUsername || "");
    const role = String(body.role || "");

    if (
      !courseId ||
      Number.isNaN(courseId) ||
      !username ||
      !/^[a-z0-9_]{3,32}$/i.test(username) ||
      !["attendance", "grades", "approvals", "both"].includes(role)
    ) {
      return NextResponse.json(
        {
          error:
            "ትክክለኛ የTelegram username (@username) እና ሚና (role) ያስገቡ።",
        },
        { status: 400 }
      );
    }

    const inserted = await sql`
      INSERT INTO course_staff (course_id, telegram_username, role, added_by)
      VALUES (${courseId}, ${username}, ${role}, ${auth.adminLabel || "Admin"})
      ON CONFLICT (course_id, telegram_username)
      DO UPDATE SET role = EXCLUDED.role, added_by = EXCLUDED.added_by
      RETURNING *
    `;

    return NextResponse.json({ ok: true, member: inserted[0] });
  } catch (err) {
    console.error("POST /api/admin/courses/staff error:", err);
    return NextResponse.json(
      { error: "Failed to save course staff" },
      { status: 500 }
    );
  }
}

async function handleDELETE(req: NextRequest) {
  const auth = verifyAdminAccess(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    await ensureSchema();
    const sql = getSql();
    const { searchParams } = new URL(req.url);
    const id = Number(searchParams.get("id"));

    if (!id || Number.isNaN(id)) {
      return NextResponse.json(
        { error: "Valid staff id is required" },
        { status: 400 }
      );
    }

    await sql`
      DELETE FROM course_staff
      WHERE id = ${id}
    `;

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/admin/courses/staff error:", err);
    return NextResponse.json(
      { error: "Failed to remove course staff" },
      { status: 500 }
    );
  }
}

export const POST = audited("assign_staff", handlePOST);

export const DELETE = audited("remove_staff", handleDELETE);
