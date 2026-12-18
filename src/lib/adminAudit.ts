import { ensureSchema, getSql } from "@/lib/db";
import { verifyAdminAccess, verifyTelegramInitData } from "@/lib/telegramAuth";

const actions = new Set([
  "update_course", "migrate_enrollments", "rotate_session", "toggle_active",
  "manual_attendance", "edit_enrollment", "approve", "remove_with_message",
  "add_assessment", "add_default_template", "update_assessment",
  "delete_assessment", "save_scores", "notify_grades",
]);

function numericId(value: unknown) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

// Record the request outcome separately so a logging failure cannot cause a
// client to retry a completed mutation. Never persist raw URLs or payloads.
export function audited<T extends Request>(operation: string, handler: (request: T) => Promise<Response>) {
  return async (request: T) => {
    const started = Date.now();
    const copy = request.clone();
    const user = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
    const actor = verifyAdminAccess(request).adminLabel === "Admin PIN"
      ? "Admin PIN" : user ? "Telegram " + user.id : null;
    let status = 500;
    try {
      const response = await handler(request);
      status = response.status;
      return response;
    } finally {
      const elapsed = Date.now() - started;
      if (status >= 500) console.error("admin_request_failed", { operation, status, elapsed });
      if (actor && status !== 401 && status !== 403) {
        try {
          const params = new URL(copy.url).searchParams;
          const body = await copy.json().catch(() => null);
          const action = operation.endsWith(".action") && actions.has(body?.action)
            ? body.action : operation;
          const course = numericId(body?.courseId ?? params.get("courseId"));
          const target = numericId(body?.enrollmentId ?? body?.assessmentId ?? params.get("id"));
          await ensureSchema();
          await getSql()`
            INSERT INTO portal_admin_events (actor, action, course_id, target_id, status, duration_ms)
            VALUES (${actor}, ${action}, ${course}, ${target}, ${status}, ${elapsed})
          `;
        } catch {
          console.error("admin_audit_write_failed", { operation, status });
        }
      }
    }
  };
}
