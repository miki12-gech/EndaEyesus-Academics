import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import {
  isTelegramAdmin,
  matchesSecret,
  signScope,
  verifyTelegramInitData,
} from "@/lib/telegramAuth";
import { getStaffAssignmentsForUser } from "@/lib/courseAccess";
import {
  AcademicProfilePayload,
  RED_FLAG_CGPA,
  RED_FLAG_CHALLENGES,
} from "@/lib/constants";

export const dynamic = "force-dynamic";

function computeRedFlag(cgpaRange: string, challenges: string[]): boolean {
  if (cgpaRange === RED_FLAG_CGPA) return true;
  return challenges.some((c) => RED_FLAG_CHALLENGES.has(c));
}

export async function GET(req: NextRequest) {
  try {
    const initData = req.headers.get("x-telegram-init-data") || "";
    const tgUser = verifyTelegramInitData(initData);

    if (initData && !tgUser) {
      return NextResponse.json({ error: "እባክዎ ፖርታሉን ከቴሌግራም ድጋሚ ይክፈቱ።" }, { status: 401 });
    }
    if (!tgUser) {
      return NextResponse.json({
        authenticated: false,
        isAdmin: false,
        profile: null,
      });
    }

    await ensureSchema();
    const sql = getSql();
    const rows = await sql`
      SELECT * FROM academic_profiles
      WHERE telegram_id = ${String(tgUser.id)}
      LIMIT 1
    `;

    const admin = isTelegramAdmin(tgUser.id);
    const staffAssignments = admin
      ? []
      : await getStaffAssignmentsForUser(tgUser);

    return NextResponse.json({
      authenticated: true,
      telegramUser: tgUser,
      isAdmin: admin,
      staffAssignments,
      profile: rows[0] || null,
    });
  } catch (error) {
    console.error("GET /api/profile error:", error);
    return NextResponse.json(
      { error: "መረጃውን ማንበብ አልተቻለም። እባክዎ እንደገና ይሞክሩ።" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as AcademicProfilePayload;
    if (!body || typeof body !== "object" || Object.entries(body).some(([key, value]) =>
      ["challenges", "supportNeeds"].includes(key)
        ? !Array.isArray(value) || value.some(item => typeof item !== "string")
        : value != null && typeof value !== "string"
    )) {
      return NextResponse.json({ error: "ትክክለኛ መረጃ ያስገቡ።" }, { status: 400 });
    }

    // Validate required fields
    if (
      !body.fullName?.trim() ||
      !body.phoneNumber?.trim() ||
      !body.academicYear ||
      !body.college ||
      !body.department?.trim() ||
      !body.serviceRole ||
      !body.serviceDept ||
      !body.cgpaRange
    ) {
      return NextResponse.json(
        { error: "እባክዎ ሁሉንም አስፈላጊ (*) ሳጥኖች ይሙሉ።" },
        { status: 400 }
      );
    }

    const initData = req.headers.get("x-telegram-init-data") || "";
    const tgUser = verifyTelegramInitData(initData);

    if (initData && !tgUser) {
      return NextResponse.json({ error: "እባክዎ ፖርታሉን ከቴሌግራም ድጋሚ ይክፈቱ።" }, { status: 401 });
    }
    const normalizedPhone = body.phoneNumber.replace(/[\s()-]/g, "");
    if (!/^\+?\d{9,15}$/.test(normalizedPhone)) {
      return NextResponse.json({ error: "ትክክለኛ ስልክ ቁጥር ያስገቡ።" }, { status: 400 });
    }
    const telegramId = tgUser ? String(tgUser.id) : `web:${normalizedPhone}`;
    // Only the browser that created this web record can update it.
    const webProof = tgUser ? null : signScope(`profile:${telegramId}`);
    const mayUpdate = !!tgUser || matchesSecret(req.cookies.get("profile_edit")?.value || null, webProof || undefined);
    const telegramUsername = tgUser?.username || null;

    const challenges = Array.isArray(body.challenges) ? body.challenges : [];
    const supportNeeds = Array.isArray(body.supportNeeds)
      ? body.supportNeeds
      : [];
    const isRedFlag = computeRedFlag(body.cgpaRange, challenges);

    await ensureSchema();
    const sql = getSql();
    const rows = await sql`
      INSERT INTO academic_profiles (
        telegram_id,
        telegram_username,
        full_name,
        phone_number,
        gender,
        academic_year,
        college,
        college_other,
        department,
        residence,
        dorm_info,
        service_role,
        service_dept,
        service_dept_other,
        cgpa_range,
        challenges,
        challenge_other,
        support_needs,
        support_other,
        can_help_with,
        additional_notes,
        is_red_flag,
        updated_at
      )
      VALUES (
        ${telegramId},
        ${telegramUsername},
        ${body.fullName.trim()},
        ${body.phoneNumber.trim()},
        ${body.gender || "ወንድ"},
        ${body.academicYear},
        ${body.college},
        ${body.collegeOther?.trim() || null},
        ${body.department.trim()},
        ${body.residence || "ግቢ ውስጥ (ዶርም)"},
        ${body.dormInfo?.trim() || null},
        ${body.serviceRole},
        ${body.serviceDept},
        ${body.serviceDeptOther?.trim() || null},
        ${body.cgpaRange},
        ${JSON.stringify(challenges)}::jsonb,
        ${body.challengeOther?.trim() || null},
        ${JSON.stringify(supportNeeds)}::jsonb,
        ${body.supportOther?.trim() || null},
        ${body.canHelpWith?.trim() || null},
        ${body.additionalNotes?.trim() || null},
        ${isRedFlag},
        NOW()
      )
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        telegram_username = COALESCE(EXCLUDED.telegram_username, academic_profiles.telegram_username),
        full_name = EXCLUDED.full_name,
        phone_number = EXCLUDED.phone_number,
        gender = EXCLUDED.gender,
        academic_year = EXCLUDED.academic_year,
        college = EXCLUDED.college,
        college_other = EXCLUDED.college_other,
        department = EXCLUDED.department,
        residence = EXCLUDED.residence,
        dorm_info = EXCLUDED.dorm_info,
        service_role = EXCLUDED.service_role,
        service_dept = EXCLUDED.service_dept,
        service_dept_other = EXCLUDED.service_dept_other,
        cgpa_range = EXCLUDED.cgpa_range,
        challenges = EXCLUDED.challenges,
        challenge_other = EXCLUDED.challenge_other,
        support_needs = EXCLUDED.support_needs,
        support_other = EXCLUDED.support_other,
        can_help_with = EXCLUDED.can_help_with,
        additional_notes = EXCLUDED.additional_notes,
        is_red_flag = EXCLUDED.is_red_flag,
        updated_at = NOW()
      WHERE ${mayUpdate}::boolean
      RETURNING *
    `;

    if (!rows.length) {
      return NextResponse.json({ error: "መረጃውን ለማዘመን የተመዘገቡበትን መሣሪያ ይጠቀሙ ወይም አስተባባሪውን ያነጋግሩ።" }, { status: 409 });
    }
    const response = NextResponse.json({
      ok: true,
      profile: rows[0],
      message: "መረጃዎ በተሳካ ሁኔታ ተመዝግቧል! እግዚአብሔር ትምህርትዎን ይባርክ።",
    });
    if (webProof) {
      response.cookies.set("profile_edit", webProof, {
        httpOnly: true, secure: process.env.NODE_ENV === "production",
        sameSite: "strict", path: "/api/profile", maxAge: 30 * 86400,
      });
    }
    return response;
  } catch (error) {
    console.error("POST /api/profile error:", error);
    return NextResponse.json(
      { error: "መረጃውን ማስቀመጥ አልተቻለም። እባክዎ ቆይተው እንደገና ይሞክሩ።" },
      { status: 500 }
    );
  }
}
