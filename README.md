# እንዳ ኢየሱስ ግቢ ጉባኤ — የነባር ተማሪዎችና አገልጋዮች አካዳሚክ ፖርታል (Telegram Mini App)

Complete Next.js 16 (App Router) + Neon Serverless PostgreSQL + Telegram Bot & Mini App built for Enda Eyesus Gibi Gubae Academic Department (`@EndaEyesusAcademicBot`).

## Features
- **3-Step Mobile-First Telegram Mini App** for 2nd Year to GC students & Gibi Gubae servants.
- **Tailored Colleges & Service Departments:** Includes Enda Eyesus colleges + all 8 Gibi Gubae departments (`ፅሕፈት ቤት`, `ትምህርት`, `መዝሙር እና ኪነጥበብ`, `ሞያና አገልግሎት`, `ልማት`, `ኦዲት እና ኢንስፔክሽን`, `ባችና ማስተባበርያ`, `አባላት ጉዳይ`) plus `ሌላ (Other)` custom inputs everywhere.
- **Auto-Initialized Neon Postgres Schema:** Zero manual migrations required — tables and indexes are created automatically via `@neondatabase/serverless`.
- **Cryptographically Verified Telegram Auth (`HMAC-SHA256`)**: Verifies Telegram `initData` so students can view/update their own status securely and only authorized Telegram IDs unlock the in-app **Admin Dashboard**.
- **Built-in & Browser Admin Dashboard (`/admin`)**: Real-time KPIs, Red Flag filtering (`Warning`, repeated courses, service/study time stress), Potential Tutor filter, and **1-Click UTF-8 Excel (CSV) Export** (preserves Amharic characters cleanly in Microsoft Excel).

## Quick Deployment Guide (Vercel + Neon)

1. **Rotate Credentials (Recommended):** Never commit `.env.local` to GitHub.
2. **Push to GitHub** and import the repository into **Vercel**.
3. **Add Environment Variables in Vercel:**
   - `DATABASE_URL` = Your Neon pooled PostgreSQL connection string
   - `TELEGRAM_BOT_TOKEN` = Your `@EndaEyesusAcademicBot` token
   - `APP_URL` = Your Vercel URL (e.g., `https://enda-eyesus-academic.vercel.app`)
   - `ADMIN_TELEGRAM_IDS` = Your numeric Telegram ID (send `/myid` to your bot after step 5, or ask `@userinfobot`)
   - `ADMIN_DASHBOARD_PIN` = Strong password for `/admin` browser login
   - `WEBHOOK_SECRET` must match the Telegram webhook registration. Use a random value containing only letters, digits, underscores or hyphens.
4. Test in a preview environment with a separate database and bot. Verify backup and restore before production rollout.
5. Register the webhook with an authenticated `POST /api/set-webhook` using the `x-admin-pin` header or a validated admin `x-telegram-init-data` header. Keep credentials out of URLs, history and logs. Pending Telegram updates are preserved. Requests missing the configured webhook secret are rejected.
6. Open the bot in Telegram and send `/start`.

## Verification

Use Node 22.14 and npm. Run `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Tests use synthetic data. Check Telegram login, QR display, offline scanning and export on real devices before rollout.

## Upgrade notes

- Schema initialization runs in a PostgreSQL transaction protected by an advisory lock. Baseline version 1 is tracked in `portal_schema_versions`. Test with the same schema permissions as production. Future migrations must increment the version check and insert the new version only after a successful migration.
- Telegram launch data expires after 24 hours. Reopen the mini app to renew it. Report and export URLs use signed tickets valid for 60 seconds. Reopen the report if its download link expires.
- The first verified login binds an unclaimed staff username to a Telegram ID. Check the username with the intended person before assigning and confirm the displayed ID afterwards. Review and remove stale invitations.
- New scanner links expire after seven days. Open a replacement link for the same course in the same browser to sync pending scans. Keep old links enabled until devices have uploaded their queues, then set `DISABLE_LEGACY_SCANNER_LINKS=true`. Avoid clearing browser storage while scans remain. Use trusted devices because the offline roster is stored locally.
- Web registration issues a 30-day HttpOnly edit cookie for the latest registration in that browser. It does not verify phone ownership. Existing browser profiles without a cookie require assisted recovery after independent identity verification. Telegram profiles remain linked to Telegram IDs.

## Admin operations

The overview checks PostgreSQL and shows active courses, pending enrollments, attendance records for the current Addis Ababa date and logged admin server errors in the last 24 hours. The overview and history refresh every minute while visible. `GET /api/admin/operations` requires admin authentication and returns HTTP 503 when the check fails.

History shows the latest 50 authenticated course, grade, approval, attendance, notification, delegation and leader-link mutation requests. The status indicates the HTTP result, not delivery of each individual notification. PIN users share the label “Admin PIN”. Telegram users are identified by numeric ID. The log excludes raw request bodies, credentials, grade values and message content. It does not cover reads, authentication denials or offline scanner uploads.

Audit writes are best effort after the handler returns. Monitor server logs for `admin_request_failed`, `admin_audit_write_failed` and `portal_operations_unavailable`. An unavailable database can prevent audit writes. The dashboard is an in-app check and has no external alert subscription. Establish a retention period for the event table before long-term use.
