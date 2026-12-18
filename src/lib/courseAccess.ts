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
  return request.headers.get("x-telegram-init-data") || "";
}

export function roleAllows(
  staffRole: string,
  requiredRole: "attendance" | "grades" | "approvals"
): boolean {
  return staffRole === "both" || staffRole === requiredRole;
}

// A username can only claim an unbound invitation. PostgreSQL rechecks
// the NULL guard under the row lock if two clients arrive together.
export async function getStaffAssignmentsForUser(
  tgUser: TelegramWebAppUser
): Promise<StaffAssignment[]> {
  await ensureSchema();
  const sql = getSql();
  const tgIdStr = String(tgUser.id);
  const uname = normalizeTelegramUsername(tgUser.username || "");
  const rows = await sql`
    WITH claimed AS (
      UPDATE course_staff cs SET telegram_id = ${tgIdStr}
      FROM spiritual_courses c
      WHERE cs.course_id = c.id AND c.is_active
        AND cs.telegram_id IS NULL AND ${uname} <> ''
        AND LOWER(cs.telegram_username) = ${uname}
        AND NOT EXISTS (
          SELECT 1 FROM course_staff bound
          WHERE bound.course_id = cs.course_id AND bound.telegram_id = ${tgIdStr}
        )
      RETURNING cs.course_id, cs.role
    )
    SELECT a.course_id, a.role, c.title AS course_title
    FROM (
      SELECT course_id, role FROM course_staff WHERE telegram_id = ${tgIdStr}
      UNION ALL
      SELECT course_id, role FROM claimed
    ) a
    JOIN spiritual_courses c ON c.id = a.course_id
    WHERE c.is_active
    ORDER BY c.created_at DESC
  `;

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

function scannerSignature(courseId: number, expires?: string) {
  const key = process.env.TELEGRAM_BOT_TOKEN || process.env.ADMIN_DASHBOARD_PIN;
  if (!key) throw new Error("Scanner signing key is missing");
  return crypto.createHmac("sha256", key)
    .update(`offline-scan:${courseId}${expires ? ":" + expires : ""}`)
    .digest("hex").slice(0, 24);
}

export function createOfflineScannerToken(courseId: number): string {
  const expires = String(Date.now() + 7 * 86400000);
  return `${expires}.${scannerSignature(courseId, expires)}`;
}

export function verifyOfflineScannerToken(courseId: number, token: string): boolean {
  if (!Number.isSafeInteger(courseId) || courseId <= 0 || !token) return false;
  const match = /^(?:(\d{13})\.)?([a-f0-9]{24})$/.exec(token);
  if (!match) return false;
  const [, expires, signature] = match;
  if (expires && Number(expires) <= Date.now()) return false;
  // Preserve existing scanner links while old devices finish syncing.
  if (!expires && process.env.DISABLE_LEGACY_SCANNER_LINKS === "true") return false;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(scannerSignature(courseId, expires)));
}
