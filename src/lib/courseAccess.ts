import crypto from "crypto";
import { ensureSchema, getSql } from "@/lib/db";
import {
  TelegramWebAppUser,
  verifyAdminAccess,
  verifyTelegramInitData,
} from "@/lib/telegramAuth";

export type CourseStaffRole = "attendance" | "grades" | "approvals" | "both";

export interface StaffAssignment {
  courseId: number;
  courseTitle: string;
  role: CourseStaffRole;
}

export function normalizeTelegramUsername(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function extractInitDataFromRequest(request: Request): string {
  let queryInitData = "";
  try {
    const url = new URL(request.url);
    queryInitData = url.searchParams.get("initData") || "";
  } catch {
    // ignore
  }
  return request.headers.get("x-telegram-init-data") || queryInitData;
}

export function roleAllows(
  staffRole: string,
  requiredRole: "attendance" | "grades" | "approvals"
): boolean {
  return staffRole === "both" || staffRole === requiredRole;
}

/**
 * Finds all active course staff assignments for a verified Telegram user,
 * matching either telegram_id or case-insensitive telegram_username.
 * Backfills telegram_id when matched by username.
 */
export async function getStaffAssignmentsForUser(
  tgUser: TelegramWebAppUser
): Promise<StaffAssignment[]> {
  await ensureSchema();
  const sql = getSql();
  const tgIdStr = String(tgUser.id);
  const uname = tgUser.username
    ? normalizeTelegramUsername(tgUser.username)
    : "";

  const rows = uname
    ? await sql`
        SELECT cs.id, cs.course_id, cs.role, cs.telegram_id, c.title AS course_title
        FROM course_staff cs
        INNER JOIN spiritual_courses c ON c.id = cs.course_id
        WHERE c.is_active = TRUE
          AND (cs.telegram_id = ${tgIdStr} OR LOWER(cs.telegram_username) = ${uname})
        ORDER BY c.created_at DESC
      `
    : await sql`
        SELECT cs.id, cs.course_id, cs.role, cs.telegram_id, c.title AS course_title
        FROM course_staff cs
        INNER JOIN spiritual_courses c ON c.id = cs.course_id
        WHERE c.is_active = TRUE
          AND cs.telegram_id = ${tgIdStr}
        ORDER BY c.created_at DESC
      `;

  for (const row of rows) {
    if (!row.telegram_id || String(row.telegram_id) !== tgIdStr) {
      await sql`
        UPDATE course_staff
        SET telegram_id = ${tgIdStr}
        WHERE id = ${Number(row.id)}
      `;
    }
  }

  return rows.map((r) => ({
    courseId: Number(r.course_id),
    courseTitle: String(r.course_title),
    role: String(r.role) as CourseStaffRole,
  }));
}

/**
 * Verifies whether the caller is either a super-admin OR a delegated staff member
 * for the given courseId with the required permission ('attendance' or 'grades').
 */
export async function verifyCourseAccess(
  request: Request,
  courseId: number,
  requiredRole: "attendance" | "grades" | "approvals"
): Promise<{
  authorized: boolean;
  isSuperAdmin: boolean;
  role?: CourseStaffRole;
  label?: string;
}> {
  const adminAuth = verifyAdminAccess(request);
  if (adminAuth.authorized) {
    return {
      authorized: true,
      isSuperAdmin: true,
      role: "both",
      label: adminAuth.adminLabel,
    };
  }

  if (!courseId || Number.isNaN(courseId)) {
    return { authorized: false, isSuperAdmin: false };
  }

  const initData = extractInitDataFromRequest(request);
  if (!initData) {
    return { authorized: false, isSuperAdmin: false };
  }

  const tgUser = verifyTelegramInitData(initData);
  if (!tgUser) {
    return { authorized: false, isSuperAdmin: false };
  }

  const assignments = await getStaffAssignmentsForUser(tgUser);
  const match = assignments.find((a) => a.courseId === courseId);
  if (!match || !roleAllows(match.role, requiredRole)) {
    return { authorized: false, isSuperAdmin: false };
  }

  return {
    authorized: true,
    isSuperAdmin: false,
    role: match.role,
    label: tgUser.username ? `@${tgUser.username}` : tgUser.first_name,
  };
}

function getOfflineSecret(): string {
  return (
    process.env.TELEGRAM_BOT_TOKEN ||
    process.env.ADMIN_DASHBOARD_PIN ||
    "eegg-offline-scanner-fallback"
  );
}

export function createOfflineScannerToken(courseId: number): string {
  return crypto
    .createHmac("sha256", getOfflineSecret())
    .update(`offline-scan:${courseId}`)
    .digest("hex")
    .slice(0, 24);
}

export function verifyOfflineScannerToken(
  courseId: number,
  token: string
): boolean {
  if (!courseId || !token) return false;
  const expected = createOfflineScannerToken(courseId);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
