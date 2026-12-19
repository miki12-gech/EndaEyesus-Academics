import crypto from "crypto";

export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

export function getAdminIds(): Set<string> {
  const raw = process.env.ADMIN_TELEGRAM_IDS || "";
  return new Set(
    raw
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

export function isTelegramAdmin(telegramId: string | number): boolean {
  return getAdminIds().has(String(telegramId));
}

export function createBrowserAuthToken(
  user: TelegramWebAppUser,
  ttlSeconds = 7 * 24 * 3600
): string {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return "";

  const payload = {
    id: user.id,
    first_name: user.first_name || "Student",
    last_name: user.last_name || undefined,
    username: user.username || undefined,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const secret = crypto
    .createHmac("sha256", "BrowserSession")
    .update(botToken)
    .digest();
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyBrowserAuthToken(
  token: string
): TelegramWebAppUser | null {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken || !token) return null;

  try {
    const [encoded, sig] = token.split(".");
    if (!encoded || !sig) return null;

    const secret = crypto
      .createHmac("sha256", "BrowserSession")
      .update(botToken)
      .digest();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(encoded)
      .digest("base64url");

    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as TelegramWebAppUser & { exp?: number };

    if (!parsed || typeof parsed.id !== "number") return null;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return {
      id: parsed.id,
      first_name: parsed.first_name || "Student",
      last_name: parsed.last_name,
      username: parsed.username,
    };
  } catch {
    return null;
  }
}

/**
 * Cryptographically verifies Telegram WebApp initData using HMAC-SHA256
 * per official Telegram Mini App security documentation.
 * Also supports signed browser session tokens ("browser:<token>") for
 * Telegram X / external browser fallback.
 */
export function verifyTelegramInitData(initData: string): TelegramWebAppUser | null {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken || !initData) {
    return null;
  }

  if (initData.startsWith("browser:")) {
    return verifyBrowserAuthToken(initData.slice("browser:".length).trim());
  }

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
    const now = Math.floor(Date.now() / 1000);
    const issued = Number(params.get("auth_date"));
    if (!Number.isSafeInteger(issued) || issued > now + 60 || now - issued > 86400) return null;

    params.delete("hash");
    const entries = Array.from(params.entries()).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");

    const secretKey = crypto
      .createHmac("sha256", "WebAppData")
      .update(botToken)
      .digest();

    const calculatedHash = crypto
      .createHmac("sha256", secretKey)
      .update(dataCheckString)
      .digest("hex");

    const hashBuf = Buffer.from(hash, "hex");
    const calcBuf = Buffer.from(calculatedHash, "hex");

    if (
      hashBuf.length !== calcBuf.length ||
      !crypto.timingSafeEqual(hashBuf, calcBuf)
    ) {
      return null;
    }

    const userJson = params.get("user");
    if (!userJson) return null;

    const user = JSON.parse(userJson) as TelegramWebAppUser;
    if (!user || typeof user.id !== "number") return null;

    return user;
  } catch {
    return null;
  }
}

export function verifyAdminAccess(request: Request): {
  authorized: boolean;
  adminLabel?: string;
} {
  const initData = request.headers.get("x-telegram-init-data");
  if (initData) {
    const tgUser = verifyTelegramInitData(initData);
    if (tgUser && isTelegramAdmin(tgUser.id)) {
      return {
        authorized: true,
        adminLabel: tgUser.username
          ? `@${tgUser.username}`
          : `${tgUser.first_name} (${tgUser.id})`,
      };
    }
  }

  const providedPin = request.headers.get("x-admin-pin");
  const configuredPin = process.env.ADMIN_DASHBOARD_PIN || "";
  if (configuredPin && providedPin && matchesSecret(providedPin, configuredPin)) {
    return { authorized: true, adminLabel: "Admin PIN" };
  }

  return { authorized: false };
}

export function matchesSecret(value: string | null, expected: string | undefined) {
  if (!value || !expected) return false;
  const digest = (input: string) => crypto.createHash("sha256").update(input).digest();
  return crypto.timingSafeEqual(digest(value), digest(expected));
}

export function signScope(scope: string) {
  const key = process.env.TELEGRAM_BOT_TOKEN;
  if (!key) throw new Error("Missing signing key");
  return crypto.createHmac("sha256", key).update(scope).digest("base64url");
}

const reportPaths = new Set(["/api/admin/export", "/api/admin/report", "/api/admin/courses/report"]);

export function createReportLink(path: string, query: string) {
  if (!reportPaths.has(path)) return null;
  const params = new URLSearchParams(query);
  for (const key of params.keys()) {
    if (!["dept", "mode", "courseId", "format", "sort"].includes(key)) return null;
  }
  params.set("expires", String(Date.now() + 60000));
  params.set("ticket", signScope(`report:${path}?${params}`));
  return `${path}?${params}`;
}

export function verifyReportLink(request: Request) {
  const { pathname, searchParams } = new URL(request.url);
  const ticket = searchParams.get("ticket");
  if (request.method !== "GET" || !reportPaths.has(pathname) || !ticket ||
      !(Number(searchParams.get("expires")) > Date.now())) return false;
  searchParams.delete("ticket");
  return matchesSecret(ticket, signScope(`report:${pathname}?${searchParams}`));
}
