import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "node:module";

// Node's native TypeScript loader requires file extensions for relative imports.
register("data:text/javascript," + encodeURIComponent(`
  export function resolve(name, context, next) {
    return next(name === "./ethiopianCalendar" ? name + ".ts" : name, context);
  }
`));
const { evaluateOfflineCheckIn } = await import("../src/lib/courseTime.ts");

const course = {
  is_active: true, start_date: "2026-12-01", end_date: "2026-12-31",
  class_days: [4], class_time: "18:00", early_minutes: 60,
  grace_minutes: 25, duration_minutes: 90,
};
const sync = Date.parse("2026-12-18T08:00:00Z");
function check(time, overrides = {}) {
  const iso = new Date(`2026-12-17T${time}+03:00`).toISOString();
  return evaluateOfflineCheckIn({ ...course, ...overrides }, iso, "2026-12-17", sync);
}

test("delayed upload uses Addis Ababa capture time and the configured attendance window", () => {
  assert.ok(check("14:35:26").error);
  assert.ok(check("16:59:59").error);
  assert.equal(check("17:00:00").status, "present");
  assert.equal(check("18:25:59").status, "present");
  assert.equal(check("18:26:00").status, "late");
  assert.equal(check("19:30:00").status, "late");
  assert.ok(check("19:31:00").error);
  assert.ok(check("17:59:00", { early_minutes: 0 }).error);
});

test("manual and camera attendance require a scheduled active class", () => {
  for (const override of [{ is_active: false }, { class_days: [1] },
    { start_date: "2026-12-18" }, { end_date: "2026-12-16" }, { class_days: undefined }]) {
    assert.ok(check("18:00:00", override).error);
  }
});

test("missing, invalid, future or inconsistent timestamps fail closed", () => {
  for (const iso of [undefined, "invalid", "2026-12-24T15:00:00.000Z"]) {
    assert.ok(evaluateOfflineCheckIn(course, iso, undefined, sync).error);
  }
  assert.ok(evaluateOfflineCheckIn(course, "2026-12-17T15:00:00.000Z", "2026-12-16", sync).error);
});
