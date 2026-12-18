import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { csvEscape } from "../src/lib/csv.ts";
import { confirmedIds, readQueue, updateQueue } from "../src/lib/scanQueue.ts";
import {
  createReportLink, verifyAdminAccess, verifyReportLink, verifyTelegramInitData, matchesSecret,
} from "../src/lib/telegramAuth.ts";

process.env.TELEGRAM_BOT_TOKEN = "unit-test-only";
process.env.ADMIN_DASHBOARD_PIN = "unit-test-pin";
process.env.ADMIN_TELEGRAM_IDS = "42";
const now = Math.floor(Date.now() / 1000);
const origin = "https://portal.test";

function signedLogin(timestamp) {
  const fields = new URLSearchParams({
    auth_date: String(timestamp), user: JSON.stringify({ id: 42, first_name: "Test" }),
  });
  const key = createHmac("sha256", "WebAppData").update(process.env.TELEGRAM_BOT_TOKEN).digest();
  const data = [...fields].map(([key, val]) => key + "=" + val).join("\n");
  fields.set("hash", createHmac("sha256", key).update(data).digest("hex"));
  return fields.toString();
}

test("Telegram signatures must be authentic and fresh", () => {
  assert.equal(verifyTelegramInitData(signedLogin(now)).id, 42);
  assert.equal(verifyTelegramInitData(signedLogin(now).replace("Test", "Changed")), null);
  assert.equal(verifyTelegramInitData(signedLogin(now - 86401)), null);
  assert.equal(verifyTelegramInitData(signedLogin(now + 3600)), null);
});

test("admin credentials work only as headers", () => {
  const data = signedLogin(now);
  const url = origin + "/?pin=unit-test-pin&initData=" + encodeURIComponent(data);
  assert.equal(verifyAdminAccess(new Request(url)).authorized, false);
  for (const headers of [{ "x-admin-pin": "unit-test-pin" }, { "x-telegram-init-data": data }]) {
    assert.equal(verifyAdminAccess(new Request(origin, { headers })).authorized, true);
  }
});

test("missing secrets never authorize requests", () => {
  assert.equal(matchesSecret(null, "secret"), false);
  assert.equal(matchesSecret("", ""), false);
  assert.equal(matchesSecret("secret", undefined), false);
  assert.equal(matchesSecret("secret", "secret"), true);
});

test("report access is bound to method, resource, filters and expiration", t => {
  const url = origin + createReportLink("/api/admin/report", "dept=ትምህርት&mode=leader");
  assert.equal(verifyReportLink(new Request(url)), true);
  assert.equal(verifyReportLink(new Request(url.replace("leader", "other"))), false);
  assert.equal(verifyReportLink(new Request(url.replace("/report", "/export"))), false);
  assert.equal(verifyReportLink(new Request(url, { method: "POST" })), false);
  assert.equal(createReportLink("/api/admin/records", ""), null);
  assert.equal(createReportLink("/api/admin/export", "pin=secret"), null);
  const future = Date.now() + 61000;
  t.mock.method(Date, "now", () => future);
  assert.equal(verifyReportLink(new Request(url)), false);
});

test("partial acknowledgements preserve failures and scans taken during sync", () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const sent = updateQueue(1, () => [{ id: "first" }, { id: "second" }, { id: "duplicate" }]);
  updateQueue(1, list => [{ id: "during" }, ...list]);
  const ids = confirmedIds(sent, { ok: true, synced: 1, skipped: 1, failed: 1, confirmed: ["first", "duplicate"] });
  updateQueue(1, list => list.filter(item => !ids.has(item.id)));
  assert.deepEqual(readQueue(1), [{ id: "during" }, { id: "second" }]);
  assert.deepEqual(readQueue(2), []);
  storage.set("eegg_offline_queue_1", "corrupt");
  assert.throws(() => updateQueue(1, () => []));
  assert.equal(storage.get("eegg_offline_queue_1"), "corrupt");
});

test("unknown, incomplete and mismatched sync replies cannot clear the queue", () => {
  const sent = [{ id: "one" }];
  const reply = { ok: true, synced: 1, skipped: 0, failed: 0 };
  assert.throws(() => confirmedIds(sent, reply));
  assert.throws(() => confirmedIds(sent, { ...reply, confirmed: ["other"] }));
  assert.throws(() => confirmedIds(sent, { ...reply, failed: 1, confirmed: ["one"] }));
});

test("spreadsheet exports handle formulas, quotes and Amharic", () => {
  assert.equal(csvEscape(" =2+2"), "' =2+2");
  assert.equal(csvEscape("ሰላም"), "ሰላም");
  assert.equal(csvEscape('a,"b"'), '"a,""b"""');
  assert.equal(csvEscape(-1), "-1");
});
