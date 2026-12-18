import { verifyAdminAccess } from "@/lib/telegramAuth";
import { NextResponse } from "next/server";
import { ensureSchema } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!verifyAdminAccess(req).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
    const secret = process.env.WEBHOOK_SECRET;

    if (!token || !appUrl || !secret) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Missing TELEGRAM_BOT_TOKEN, APP_URL or WEBHOOK_SECRET in environment variables.",
        },
        { status: 400 }
      );
    }

    // 1. Initialize Neon Postgres schema automatically
    await ensureSchema();

    // 2. Register Telegram Webhook
    const webhookUrl = `${appUrl}/api/bot`;
    const webhookRes = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: secret,
          drop_pending_updates: false,
        }),
      }
    );
    const webhookData = await webhookRes.json();

    if (!webhookRes.ok || !webhookData.ok) {
      return NextResponse.json({ ok: false, error: "Telegram rejected setup" }, { status: 502 });
    }
    return NextResponse.json({
      ok: true,
      databaseInitialized: true,
      webhookUrl,
      telegramWebhook: webhookData,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Webhook setup failed" },
      { status: 500 }
    );
  }
}
