"use client";

import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";

interface Operations {
  today: string;
  elapsed: number;
  summary: { active: number; pending: number; attendance: number; errors: number };
  events: {
    id: string;
    created_at: string;
    actor: string;
    action: string;
    status: number;
    course_id: string | null;
    target_id: string | null;
    duration_ms: number;
  }[];
}

const labels: Record<string, string> = {
  create_course: "ኮርስ መፍጠር", update_course: "ኮርስ ማዘመን", delete_course: "ኮርስ መሰረዝ",
  migrate_enrollments: "ምዝገባ ማዛወር", rotate_session: "የክፍል QR ማደስ", toggle_active: "የኮርስ ሁኔታ መቀየር",
  manual_attendance: "አቴንዳንስ ማስተካከል", edit_enrollment: "የተማሪ ምዝገባ ማዘመን",
  approve: "ምዝገባ ማጽደቅ", remove_with_message: "ምዝገባ ማንሳት",
  add_assessment: "ምዘና መጨመር", add_default_template: "የምዘና ቅጽ መጨመር",
  update_assessment: "ምዘና ማዘመን", delete_assessment: "ምዘና መሰረዝ",
  save_scores: "ውጤት ማስቀመጥ", notify_grades: "ውጤት መላክ",
  assign_staff: "አስተባባሪ መመደብ", remove_staff: "አስተባባሪ ማንሳት",
  scan: "QR ስካን", notify: "መልዕክት መላክ", create_link: "ሊንክ መፍጠር", remove_link: "ሊንክ ማንሳት",
};

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Addis_Ababa", dateStyle: "short", timeStyle: "short",
});

export default function AdminOperations({ headers, history }: {
  headers: Record<string, string>;
  history: boolean;
}) {
  const [data, setData] = useState<Operations>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    fetch("/api/admin/operations", { headers, signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) {
          setData(result);
          setError(false);
        }
      }).catch(() => {
        if (!controller.signal.aborted) setError(true);
      }).finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    const timer = setTimeout(() => {
      if (!document.hidden) setRefresh(n => n + 1);
    }, 60000);
    const resume = () => { if (!document.hidden) setRefresh(n => n + 1); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [headers, refresh]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-bold text-gibi-navy">
          <Activity size={19} /> {history ? "የቅርብ ጊዜ ድርጊቶች" : "የዛሬ ማጠቃለያ"}
        </h3>
        <button disabled={busy} onClick={() => setRefresh(n => n + 1)}
          className="flex min-h-11 items-center gap-2 rounded-xl bg-slate-100 px-3 text-sm font-bold">
          <RefreshCw size={15} className={busy ? "animate-spin" : ""}/> አድስ
        </button>
      </div>
      {error ? <p role="alert" className="py-4 text-rose-800">የስርዓቱን ሁኔታ ማረጋገጥ አልተቻለም። ድጋሚ ይሞክሩ።</p>
        : !data ? <p role="status" className="py-4">በመጫን ላይ…</p>
        : history ? (
          <>
            <p className="my-3 text-sm text-slate-500">የመጨረሻዎቹ 50 ጥያቄዎች · የአዲስ አበባ ሰዓት</p>
            {!data.events.length && <p className="py-5 text-center">ገና የተመዘገበ ድርጊት የለም።</p>}
            <ul className="divide-y">
              {data.events.map(event => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div>
                    <p className="font-bold text-gibi-navy">{labels[event.action] || event.action}</p>
                    <p className="text-slate-600">{event.actor}{event.course_id && ` · ኮርስ #${event.course_id}`}{event.target_id && ` · መዝገብ #${event.target_id}`}</p>
                    <time className="text-xs text-slate-500">{dateTime.format(new Date(event.created_at))}</time>
                  </div>
                  <span className={event.status >= 400 ? "text-rose-800" : "text-emerald-800"}>
                    {event.status >= 400 ? "አልተሳካም" : "ተሳክቷል"} · {event.status} · {event.duration_ms} ms
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="my-3 text-sm text-emerald-800">{data.today} · ዳታቤዙ ምላሽ ሰጥቷል · {data.elapsed} ms</p>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ["ንቁ ኮርሶች", data.summary.active],
                ["የዛሬ አቴንዳንስ", data.summary.attendance],
                ["ማጽደቅ የሚጠብቁ", data.summary.pending],
                ["የአድሚን ሰርቨር ስህተቶች · 24 ሰዓት", data.summary.errors],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-slate-50 p-3">
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="mt-1 text-2xl font-bold text-gibi-navy">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
    </section>
  );
}
