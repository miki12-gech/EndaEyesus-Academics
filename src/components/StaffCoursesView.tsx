"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Award,
  Bell,
  CheckCircle2,
  Clock,
  Printer,
  RefreshCw,
  ScanLine,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import AdminCourseGradesPanel from "@/components/AdminCourseGradesPanel";
import AdminCourseApprovalsPanel from "@/components/AdminCourseApprovalsPanel";
import { playScanFeedback } from "@/lib/scanSound";
import { getEthiopiaNow } from "@/lib/courseTime";
import type { StaffAssignment } from "@/lib/courseAccess";

interface RosterRow {
  enrollment_id: number;
  full_name: string;
  phone_number: string;
  telegram_username: string | null;
  badge_token: string;
  present_count: number;
  late_count: number;
  today_status: "present" | "late" | null;
}

interface StaffCoursesViewProps {
  initData: string;
  staffAssignments: StaffAssignment[];
}

export default function StaffCoursesView({
  initData,
  staffAssignments,
}: StaffCoursesViewProps) {
  const [selectedCourseId, setSelectedCourseId] = useState<number>(
    staffAssignments[0]?.courseId || 0
  );
  const currentAssignment = staffAssignments.find(
    (a) => a.courseId === selectedCourseId
  );

  const canScan =
    currentAssignment?.role === "attendance" ||
    currentAssignment?.role === "both";
  const canGrade =
    currentAssignment?.role === "grades" ||
    currentAssignment?.role === "both";
  const canApprove =
    currentAssignment?.role === "approvals" ||
    currentAssignment?.role === "both";

  const [notifyAudience, setNotifyAudience] = useState<
    "all" | "absent_today" | "high_absent"
  >("all");
  const [notifyMessage, setNotifyMessage] = useState("");
  const [sendingNotify, setSendingNotify] = useState(false);
  const [notifyResult, setNotifyResult] = useState<string | null>(null);

  const handleSendCourseNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId) return;
    setSendingNotify(true);
    setNotifyResult(null);
    try {
      const res = await fetch("/api/admin/courses/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          audience: notifyAudience,
          customMessage: notifyMessage.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "መላክ አልተቻለም።");
      setNotifyResult(`✅ ${data.sent} ተማሪዎች ተልኳል (${data.failed} አልተላከም)።`);
      setNotifyMessage("");
    } catch (err: unknown) {
      setNotifyResult(
        err instanceof Error ? `❌ ${err.message}` : "❌ መላክ አልተቻለም።"
      );
    } finally {
      setSendingNotify(false);
    }
  };

  const [sessionDate, setSessionDate] = useState<string>(
    () => getEthiopiaNow().dateStr
  );
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [heldDaysCount, setHeldDaysCount] = useState(0);
  const [rosterError, setRosterError] = useState("");
  const rosterRequest = React.useRef<AbortController | null>(null);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [manualBadge, setManualBadge] = useState("");
  const [scanResult, setScanResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const authHeaders = React.useMemo(
    () => ({ "x-telegram-init-data": initData }),
    [initData]
  );

  const currentRoster = React.useRef("");
  const rosterKey = `${selectedCourseId}:${sessionDate}`;
  const fetchRoster = useCallback(async () => {
    if (currentRoster.current !== rosterKey) return;
    if (!selectedCourseId || !canScan) return;
    rosterRequest.current?.abort();
    const controller = new AbortController();
    rosterRequest.current = controller;
    setRosterError("");
    setLoadingRoster(true);
    try {
      const res = await fetch(
        `/api/admin/courses?courseId=${selectedCourseId}&sessionDate=${sessionDate}`,
        { headers: authHeaders, signal: controller.signal }
      );
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(data.error || "ዝርዝሩን ማምጣት አልተቻለም።");
      setRoster(data.roster || []);
      setHeldDaysCount(Number(data.heldDaysCount || 0));
    } catch (err) {
      if (controller.signal.aborted) return;
      setRoster([]);
      setHeldDaysCount(0);
      setRosterError((err as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoadingRoster(false);
    }
  }, [selectedCourseId, sessionDate, canScan, authHeaders, rosterKey]);

  useEffect(() => {
    currentRoster.current = rosterKey;
    setScanResult(null);
    setSearchQuery("");
    setManualBadge("");
    void fetchRoster();
    return () => {
      currentRoster.current = "";
      rosterRequest.current?.abort();
    };
  }, [fetchRoster, rosterKey]);

  const submitScannedBadge = async (qrText: string) => {
    if (!selectedCourseId) return;
    setScanResult(null);
    try {
      const res = await fetch("/api/admin/courses/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          qrText,
          sessionDate,
        }),
      });
      const data = await res.json();
      if (currentRoster.current !== rosterKey) return;
      if (!res.ok) {
        playScanFeedback("error");
        setScanResult({ ok: false, text: data.error || "ስካን አልተሳካም" });
        return;
      }
      playScanFeedback(data.status === "late" ? "late" : "present");
      setScanResult({
        ok: true,
        text: data.message || `${data.fullName} ተመዝግቧል።`,
      });
      setManualBadge("");
      await fetchRoster();
    } catch {
      playScanFeedback("error");
      setScanResult({ ok: false, text: "የኔትወርክ ስህተት ተፈጥሯል።" });
    }
  };

  const handleOpenQrScanner = () => {
    const tg = (
      window as unknown as {
        Telegram?: {
          WebApp?: {
            showScanQrPopup?: (
              params: { text?: string },
              cb: (text: string) => boolean | void
            ) => void;
            closeScanQrPopup?: () => void;
          };
        };
      }
    ).Telegram?.WebApp;

    if (!tg?.showScanQrPopup) {
      setScanResult({ ok: false, text: "ካሜራ QR ስካነር የሚሰራው በTelegram App ውስጥ ነው።" });
      return;
    }

    tg.showScanQrPopup(
      { text: "የተማሪውን የQR መታወቂያ (Badge) ይቃኙ" },
      (qrText: string) => {
        tg.closeScanQrPopup?.();
        void submitScannedBadge(qrText);
        return true;
      }
    );
  };

  const handleManualStatus = async (
    enrollmentId: number,
    status: "present" | "late" | "absent"
  ) => {
    if (!selectedCourseId) return;
    setUpdatingId(enrollmentId);
    try {
      const res = await fetch("/api/admin/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          action: "manual_attendance",
          enrollmentId,
          status,
          sessionDate,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || "ማስተካከል አልተቻለም።");
      }
      await fetchRoster();
    } catch (e: unknown) {
      setScanResult({ ok: false, text: e instanceof Error ? e.message : "ማስተካከል አልተቻለም።" });
    } finally {
      setUpdatingId(null);
    }
  };

  const handlePrintAttendance = async () => {
    if (!selectedCourseId) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    try {
      if (!popup) throw new Error("እባክዎ አዲስ መስኮት እንዲከፈት ይፍቀዱ።");
      const res = await fetch(
        `/api/admin/courses/report?courseId=${selectedCourseId}&format=report`,
        { headers: authHeaders }
      );
      if (!res.ok) throw new Error("ሪፖርቱን ማምጣት አልተቻለም።");
      const url = URL.createObjectURL(await res.blob());
      popup.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      popup?.close();
      setScanResult({ ok: false, text: (err as Error).message });
    }
  };

  const filteredRoster = roster.filter((r) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      r.full_name.toLowerCase().includes(q) ||
      r.phone_number.toLowerCase().includes(q)
    );
  });

  if (staffAssignments.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Header & Course Selector */}
      <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-gibi-navy flex items-center gap-1.5">
              <ShieldCheck className="w-5 h-5 text-teal-600" />
              የኮርስ አስተባባሪ ገጽ (Staff Portal)
            </h2>
            <p className="text-xs text-slate-500">
              ለእርስዎ የተመደቡ ኮርሶች እና የተፈቀዱ አገልግሎቶች
            </p>
          </div>
          {currentAssignment && (
            <span className="px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold">
              {currentAssignment.role === "attendance"
                ? "📷 አቴንዳንስ ስካነር"
                : currentAssignment.role === "grades"
                  ? "📊 ውጤት መዝጋቢ"
                  : currentAssignment.role === "approvals"
                    ? "✅ ምዝገባ አጽዳቂ እና መልዕክት"
                    : "⭐ ሙሉ አስተባባሪ"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {staffAssignments.map((a) => (
            <button
              key={a.courseId}
              type="button"
              onClick={() => setSelectedCourseId(a.courseId)}
              className={`min-h-11 px-3 py-2 rounded-xl text-sm font-bold border transition ${
                selectedCourseId === a.courseId
                  ? "bg-gibi-navy text-white border-gibi-navy"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              {a.courseTitle}
            </button>
          ))}
        </div>
      </div>

      {/* Attendance Scanner Section */}
      {canScan && currentAssignment && (
        <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <ScanLine className="w-4 h-4 text-emerald-600" />
                የአቴንዳንስ QR ስካነር — {currentAssignment.courseTitle}
              </h3>
              <p className="text-xs text-slate-500">
                የተካሄዱ ቀናት: {heldDaysCount} · ቀን: {sessionDate}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                className="px-2 py-1.5 rounded-xl border border-slate-200 text-xs"
              />
              <button
                type="button"
                onClick={handlePrintAttendance}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200"
              >
                <Printer className="w-3.5 h-3.5" />
                ሪፖርት
              </button>
              <button
                type="button"
                onClick={fetchRoster}
                className="p-1.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200"
                title="Refresh"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenQrScanner}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold hover:bg-emerald-700 shadow-sm"
            >
              <ScanLine className="w-4 h-4" />
              QR ካሜራ ክፈት (Scan Badge)
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualBadge.trim()) void submitScannedBadge(manualBadge);
              }}
              className="flex flex-1 min-w-[200px] gap-1.5"
            >
              <input
                type="text"
                placeholder="ወይም የBadge ኮድ ያስገቡ..."
                value={manualBadge}
                onChange={(e) => setManualBadge(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                መዝግብ
              </button>
            </form>
          </div>

          {scanResult && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-bold border ${
                scanResult.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              {scanResult.text}
            </div>
          )}

          <input
            type="text"
            placeholder="ተማሪ ፈልግ (ስም / ስልክ)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />

          {rosterError ? (
            <div role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
              {rosterError}
              <button type="button" className="ml-3 min-h-11 font-bold underline" onClick={fetchRoster}>ድጋሚ ሞክር</button>
            </div>
          ) : loadingRoster ? (
            <p className="text-xs text-slate-500 text-center py-4">
              ዝርዝር በመጫን ላይ...
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
              {!filteredRoster.length && (
                <p className="py-4 text-center text-sm text-slate-600">
                  {searchQuery.trim() ? "ከፍለጋዎ ጋር የሚዛመድ ተማሪ የለም።" : "የተመዘገበ ተማሪ የለም።"}
                </p>
              )}
              {filteredRoster.map((row) => (
                <div
                  key={row.enrollment_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {row.full_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {row.phone_number} · በሰዓቱ: {row.present_count} · ዘግይቷል:{" "}
                      {row.late_count}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={updatingId === row.enrollment_id}
                      onClick={() =>
                        handleManualStatus(row.enrollment_id, "present")
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold border ${
                        row.today_status === "present"
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      በሰዓቱ
                    </button>
                    <button
                      type="button"
                      disabled={updatingId === row.enrollment_id}
                      onClick={() =>
                        handleManualStatus(row.enrollment_id, "late")
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold border ${
                        row.today_status === "late"
                          ? "bg-amber-500 text-white border-amber-500"
                          : "bg-white text-amber-700 border-amber-200 hover:bg-amber-50"
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      ዘግይቷል
                    </button>
                    {row.today_status && (
                      <button
                        type="button"
                        disabled={updatingId === row.enrollment_id}
                        onClick={() =>
                          handleManualStatus(row.enrollment_id, "absent")
                        }
                        className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-bold bg-white text-rose-700 border border-rose-200 hover:bg-rose-50"
                        title="አጥፋ (Unmark)"
                      >
                        <XCircle className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Grades Section */}
      {canGrade && currentAssignment && (
        <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center gap-1.5 mb-1">
            <Award className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-extrabold text-slate-900">
              የውጤት መመዝገቢያ — {currentAssignment.courseTitle}
            </h3>
          </div>
          <AdminCourseGradesPanel
            courseId={currentAssignment.courseId}
            courseTitle={currentAssignment.courseTitle}
            authHeaders={authHeaders}
          />
        </div>
      )}

      {/* Approvals & Notifications Section */}
      {canApprove && currentAssignment && (
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center gap-1.5 mb-1">
              <UserCheck className="w-4 h-4 text-violet-700" />
              <h3 className="text-sm font-extrabold text-slate-900">
                ምዝገባ ማጽደቂያ እና በትህትና ማሰናበቻ — {currentAssignment.courseTitle}
              </h3>
            </div>
            <AdminCourseApprovalsPanel
              courseId={currentAssignment.courseId}
              courseTitle={currentAssignment.courseTitle}
              authHeaders={authHeaders}
            />
          </div>

          <form
            onSubmit={handleSendCourseNotification}
            className="bg-white rounded-3xl border border-indigo-200 p-4 shadow-sm space-y-3"
          >
            <h3 className="text-sm font-extrabold text-indigo-950 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-600" />
              የTelegram ኖቲፊኬሽን ላክ — {currentAssignment.courseTitle}
            </h3>
            <div className="flex flex-wrap gap-2">
              <select
                value={notifyAudience}
                onChange={(e) =>
                  setNotifyAudience(
                    e.target.value as "all" | "absent_today" | "high_absent"
                  )
                }
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium bg-white"
              >
                <option value="all">ለሁሉም የኮርሱ ተማሪዎች</option>
                <option value="absent_today">ዛሬ ለቀሩት ብቻ</option>
                <option value="high_absent">ብዙ ቀን ለቀሩት (≥ 25%)</option>
              </select>
            </div>
            <textarea
              rows={3}
              placeholder="ተጨማሪ መልዕክት (አማራጭ)..."
              value={notifyMessage}
              onChange={(e) => setNotifyMessage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            {notifyResult && (
              <p className="text-xs font-bold text-indigo-900">{notifyResult}</p>
            )}
            <button
              type="submit"
              disabled={sendingNotify}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingNotify ? "በመላክ ላይ..." : "መልዕክት ላክ"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
