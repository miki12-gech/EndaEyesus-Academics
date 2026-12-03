import { NextRequest, NextResponse } from "next/server";
import { isTelegramAdmin } from "@/lib/telegramAuth";

export const dynamic = "force-dynamic";

interface TelegramUpdate {
  message?: {
    chat: { id: number };
    from?: { id: number; first_name?: string; username?: string };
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

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.WEBHOOK_SECRET;
    if (secret) {
      const headerSecret = req.headers.get("x-telegram-bot-api-secret-token");
      if (headerSecret && headerSecret !== secret) {
        console.warn("Webhook secret token mismatch");
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const update = (await req.json()) as TelegramUpdate;
    const message = update.message;
    if (!message || !message.chat) {
      return NextResponse.json({ ok: true });
    }

    const chatId = message.chat.id;
    const userId = message.from?.id;
    const firstName = message.from?.first_name || "ወንድማችን/እኅታችን";
    const text = (message.text || "").trim();
    const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
    const admin = userId ? isTelegramAdmin(userId) : false;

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
