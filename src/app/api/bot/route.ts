import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { ensureSchema, getSql } from "@/lib/db";
import {
  createBrowserAuthToken,
  isTelegramAdmin,
  matchesSecret,
} from "@/lib/telegramAuth";

export const dynamic = "force-dynamic";

interface TelegramUpdate {
  message?: {
    chat: { id: number };
    from?: { id: number; first_name?: string; last_name?: string; username?: string };
    text?: string;
  };
}

async function sendTelegramMessage(
  chatId: number,
  text: string,
  replyMarkup?: Record<string, unknown>
) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;

  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    }),
  });
}

async function sendTelegramPhoto(
  chatId: number,
  pngBuffer: Buffer,
  caption: string,
  replyMarkup?: Record<string, unknown>
) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;

  const formData = new FormData();
  formData.append("chat_id", String(chatId));
  formData.append(
    "photo",
    new Blob([new Uint8Array(pngBuffer)], { type: "image/png" }),
    "qr-badge.png"
  );
  formData.append("caption", caption);
  formData.append("parse_mode", "HTML");
  if (replyMarkup) {
    formData.append("reply_markup", JSON.stringify(replyMarkup));
  }

  await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: "POST",
    body: formData,
  });
}

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.WEBHOOK_SECRET;
    if (!matchesSecret(req.headers.get("x-telegram-bot-api-secret-token"), secret)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const update = (await req.json()) as TelegramUpdate;
    const message = update.message;
    if (!message || !message.chat) {
      return NextResponse.json({ ok: true });
    }

    const chatId = message.chat.id;
    const userId = message.from?.id;
    const firstName = (message.from?.first_name || "ወንድማችን/እኅታችን")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const text = (message.text || "").trim();
    const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
    const admin = userId ? isTelegramAdmin(userId) : false;
    const browserToken = userId
      ? createBrowserAuthToken({
          id: userId,
          first_name: message.from?.first_name || "Student",
          last_name: message.from?.last_name,
          username: message.from?.username,
        })
      : "";
    const browserUrl = (tab: string) =>
      browserToken
        ? `${appUrl}/?tab=${tab}&bt=${encodeURIComponent(browserToken)}`
        : `${appUrl}/?tab=${tab}`;

    if (text.startsWith("/start")) {
      const welcomeText = [
        `ሰላም <b>${firstName}</b>፤ እንኳን ወደ <b>እንዳ ኢየሱስ ግቢ ጉባኤ</b> ኦፊሴላዊ ቦት በሰላም መጡ!`,
        "",
        "🏛️ ይህ ቦት የግቢ ጉባኤውን መንፈሳዊ ኮርሶች፣ የአካዳሚክ ድጋፍን እና ሌሎች አገልግሎቶችን በቀላሉ በአንድ ቦታ ለማግኘት የተዘጋጀ ነው።",
        "",
        "👇 ከታች የሚፈልጉትን አገልግሎት ይምረጡ፦",
      ].join("\n");

      const inlineKeyboard: Array<Array<Record<string, unknown>>> = [
        [
          {
            text: "📖 መንፈሳዊ ኮርስ",
            web_app: { url: `${appUrl}/?tab=courses` },
          },
          {
            text: "🎓 አካዳሚክስ",
            web_app: { url: `${appUrl}/?tab=academics` },
          },
        ],
        [
          {
            text: "🏛️ ዋና ፖርታል",
            web_app: { url: `${appUrl}/?tab=home` },
          },
          {
            text: "✨ ሌሎች አገልግሎቶች",
            web_app: { url: `${appUrl}/?tab=other` },
          },
        ],
        [
          {
            text: "🌐 በChrome ክፈት (Telegram X)",
            url: browserUrl("courses"),
          },
        ],
      ];

      if (admin) {
        inlineKeyboard.push([
          {
            text: "🛡️ አድሚን ዳሽቦርድ (Admin Dashboard)",
            web_app: { url: `${appUrl}/?tab=admin` },
          },
        ]);
      }

      await sendTelegramMessage(chatId, welcomeText, {
        inline_keyboard: inlineKeyboard,
      });
    } else if (text.startsWith("/courses")) {
      await sendTelegramMessage(
        chatId,
        [
          "<b>በስመ አብ ወወልድ ወመንፈስ ቅዱስ አሐዱ አምላክ አሜን!</b>",
          "",
          "📖 <b>የእንዳ ኢየሱስ ግቢ ጉባኤ — መንፈሳዊ ኮርሶች</b>",
          "ኮርስ ለመመዝገብ፣ የግል QR መታወቂያዎን ለማግኘት እና ዕለታዊ አቴንዳንስዎን ለመከታተል ከታች ያለውን ቁልፍ ይጫኑ፦",
        ].join("\n"),
        {
          inline_keyboard: [
            [
              {
                text: "📖 መንፈሳዊ ኮርስ ክፈት",
                web_app: { url: `${appUrl}/?tab=courses` },
              },
            ],
            [
              {
                text: "🌐 በChrome ክፈት (Telegram X)",
                url: browserUrl("courses"),
              },
            ],
          ],
        }
      );
    } else if (text.startsWith("/academics")) {
      await sendTelegramMessage(
        chatId,
        "🎓 <b>የእንዳ ኢየሱስ ግቢ ጉባኤ — የአካዳሚክ ክፍል</b>\nየትምህርት ሁኔታዎን ለመመዝገብ፣ ፕሮፋይልዎን ለማየት ወይም የቲቶሪያልና የጥናት ቡድን ድጋፍ ለማግኘት ከታች ይክፈቱ፦",
        {
          inline_keyboard: [
            [
              {
                text: "🎓 አካዳሚክስ ክፈት",
                web_app: { url: `${appUrl}/?tab=academics` },
              },
            ],
            [
              {
                text: "🌐 በChrome ክፈት (Telegram X)",
                url: browserUrl("academics"),
              },
            ],
          ],
        }
      );
    } else if (text.startsWith("/admin")) {
      if (!admin) {
        await sendTelegramMessage(
          chatId,
          "⛔ ይቅርታ፣ ይህ ትእዛዝ ለግቢ ጉባኤው አስተባባሪዎች ብቻ የተፈቀደ ነው።"
        );
      } else {
        await sendTelegramMessage(
          chatId,
          "🛡️ <b>የእንዳ ኢየሱስ ግቢ ጉባኤ አድሚን ዳሽቦርድ</b>\nከታች ያለውን ቁልፍ በመጫን የተማሪዎችን መረጃ፣ ክፍላትን እና የመንፈሳዊ ኮርሶችን QR አቴንዳንስ ማስተዳደር ይችላሉ፦",
          {
            inline_keyboard: [
              [
                {
                  text: "📊 አድሚን ዳሽቦርድ ክፈት",
                  web_app: { url: `${appUrl}/?tab=admin` },
                },
              ],
            ],
          }
        );
      }
    } else if (text.toLowerCase().startsWith("/qr")) {
      if (!userId) {
        await sendTelegramMessage(chatId, "እባክዎ መጀመሪያ /start ይበሉ።");
      } else {
        await ensureSchema();
        const sql = getSql();
        const tgIdStr = String(userId);

        const enrollments = await sql`
          SELECT
            e.id,
            e.full_name,
            e.badge_token,
            e.approval_status,
            c.title AS course_title,
            (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'present') AS present_count,
            (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'late') AS late_count
          FROM course_enrollments e
          INNER JOIN spiritual_courses c ON c.id = e.course_id
          WHERE e.telegram_id = ${tgIdStr} AND c.is_active = TRUE
          ORDER BY e.enrolled_at DESC
        `;

        if (enrollments.length === 0) {
          await sendTelegramMessage(
            chatId,
            [
              "ℹ️ <b>ገና በንቁ መንፈሳዊ ኮርስ ላይ አልተመዘገቡም!</b>",
              "",
              "የግል QR መታወቂያ ለማግኘት መጀመሪያ ከታች ባለው ቁልፍ (ወይም Telegram X ከሆነ በChrome) ይመዝገቡ፦",
            ].join("\n"),
            {
              inline_keyboard: [
                [
                  {
                    text: "📖 መንፈሳዊ ኮርስ ክፈት",
                    web_app: { url: `${appUrl}/?tab=courses` },
                  },
                ],
                [
                  {
                    text: "🌐 በChrome ለመመዝገብ ክፈት",
                    url: browserUrl("courses"),
                  },
                ],
              ],
            }
          );
        } else {
          const approvedEnrollments = enrollments.filter(
            (e) => e.approval_status !== "pending"
          );

          if (approvedEnrollments.length === 0) {
            await sendTelegramMessage(
              chatId,
              "⏳ <b>ምዝገባዎ ገና በአስተባባሪዎች አልጸደቀም (Pending Approval)።</b>\nሲጸድቅ በዚህ ቻት መልዕክት ይደርስዎታል፤ ከዚያ በኋላ /qr ብለው የQR መታወቂያዎን ማግኘት ይችላሉ።"
            );
          } else {
            const firstBadgeRows = await sql`
              SELECT badge_token
              FROM course_enrollments
              WHERE telegram_id = ${tgIdStr}
              ORDER BY id ASC
              LIMIT 1
            `;
            const primaryToken = String(
              firstBadgeRows[0]?.badge_token ||
                approvedEnrollments[0].badge_token
            );
            const pngBuffer = await QRCode.toBuffer(
              `EEGG-BADGE:${primaryToken}`,
              { width: 420, margin: 2 }
            );

            const courseLines = approvedEnrollments
              .map(
                (e) =>
                  `• <b>${e.course_title}</b> (✅ በሰዓቱ: ${e.present_count} | ⏰ ዘግይቷል: ${e.late_count})`
              )
              .join("\n");

            const caption = [
              `🪪 <b>የግል የአቴንዳንስ QR መታወቂያ</b>`,
              `👤 <b>${approvedEnrollments[0].full_name}</b>`,
              ``,
              courseLines,
              ``,
              `📸 ይህን ፎቶ በር ላይ ለአስተባባሪው ያሳዩ (Screenshot ማድረግ ይችላሉ — ለሁሉም ኮርሶች ቋሚ QR ነው)።`,
            ].join("\n");

            await sendTelegramPhoto(chatId, pngBuffer, caption, {
              inline_keyboard: [
                [
                  {
                    text: "🌐 ዝርዝርና ውጤት በChrome ክፈት",
                    url: browserUrl("courses"),
                  },
                ],
              ],
            });
          }
        }
      }
    } else if (text.startsWith("/myid")) {
      await sendTelegramMessage(
        chatId,
        `🆔 የእርስዎ Telegram ID፦ <code>${userId}</code>`
      );
    } else {
      await sendTelegramMessage(
        chatId,
        "ሰላም! የእንዳ ኢየሱስ ግቢ ጉባኤ አገልግሎቶችን ለማግኘት ከታች የሚፈልጉትን ይምረጡ፦",
        {
          inline_keyboard: [
            [
              {
                text: "📖 መንፈሳዊ ኮርስ",
                web_app: { url: `${appUrl}/?tab=courses` },
              },
              {
                text: "🎓 አካዳሚክስ",
                web_app: { url: `${appUrl}/?tab=academics` },
              },
            ],
            [
              {
                text: "🏛️ ዋና ፖርታል ክፈት",
                web_app: { url: `${appUrl}/?tab=home` },
              },
              {
                text: "🌐 በChrome ክፈት (Telegram X)",
                url: browserUrl("courses"),
              },
            ],
          ],
        }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Bot webhook error:", error);
    return NextResponse.json({ ok: true });
  }
}
