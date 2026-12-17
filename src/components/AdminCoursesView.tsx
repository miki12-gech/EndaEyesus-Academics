"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowUpDown,
  Award,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from "lucide-react";
import QrCodeImage from "@/components/QrCodeImage";
import AdminCourseGradesPanel from "@/components/AdminCourseGradesPanel";
import AdminCourseStaffPanel from "@/components/AdminCourseStaffPanel";
import AdminCourseApprovalsPanel from "@/components/AdminCourseApprovalsPanel";
import {
  ETHIOPIAN_MONTHS,
  formatEthiopianTime,
  toEthiopianDate,
  toGregorianYmd,
} from "@/lib/ethiopianCalendar";
import {
  ALL_WEEKDAYS,
  ETHIOPIAN_WEEKDAYS,
  countScheduledDays,
  formatClassDaysLabel,
  getCheckInWindowBounds,
  getEthiopianWeekdayName,
  isScheduledClassDay,
  normalizeClassDays,
  shiftYmd,
} from "@/lib/courseTime";
import { playScanFeedback } from "@/lib/scanSound";
import {
  CourseSortOption,
  computeAttendanceMetrics,
  sortCourseRoster,
} from "@/lib/courseSort";

interface CourseRow {
  id: number;
  title: string;
  description: string | null;
  total_days: number;
  start_date: string;
  end_date: string;
  class_time: string;
  grace_minutes: number;
  early_minutes?: number;
  duration_minutes?: number;
  class_days?: number[];
  enroll_code: string;
  course_round?: number;
  require_approval?: boolean;
  active_session_code: string | null;
  active_session_date: string | null;
  is_active: boolean;
  enrolled_count: number;
  pending_count?: number;
  today_present: number;
  today_late: number;
}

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

interface EthDateParts {
  year: number;
  month: number;
  day: number;
}

interface CourseDraft {
  title: string;
  description: string;
  startEth: EthDateParts;
  endEth: EthDateParts;
  totalDays: string;
  classTime: string;
  graceMinutes: string;
  earlyMinutes: string;
  durationMinutes: string;
  classDays: number[];
  courseRound: number;
  requireApproval: boolean;
}

interface AdminCoursesViewProps {
  authHeaders: Record<string, string>;
  buildAuthQuery: () => string;
  initData?: string;
}

function EthiopianDatePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: EthDateParts;
  onChange: (next: EthDateParts) => void;
}) {
  const maxDays = value.month === 13 ? 6 : 30;
  return (
    <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
      <label className="block text-[10px] font-bold text-gibi-navy mb-1.5">
        {label}
      </label>
      <div className="grid grid-cols-3 gap-1.5">
        <select
          value={value.month}
          onChange={(e) => {
            const nextMonth = Number(e.target.value);
            const limit = nextMonth === 13 ? 6 : 30;
            onChange({
              ...value,
              month: nextMonth,
              day: Math.min(value.day, limit),
            });
          }}
          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          {ETHIOPIAN_MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={Math.min(value.day, maxDays)}
          onChange={(e) => onChange({ ...value, day: Number(e.target.value) })}
          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          {Array.from({ length: maxDays }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          value={value.year}
          onChange={(e) =>
            onChange({ ...value, year: Number(e.target.value) })
          }
          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          {[2018, 2019, 2020, 2021].map((y) => (
            <option key={y} value={y}>
              {y} ዓ.ም
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function makeInitialDraft(): CourseDraft {
  const start = toEthiopianDate(new Date().toISOString().slice(0, 10));
  const end = toEthiopianDate(
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
  );
  return {
    title: "",
    description: "",
    startEth: { year: start.year, month: start.month, day: start.day },
    endEth: { year: end.year, month: end.month, day: end.day },
    totalDays: "14",
    classTime: "17:30",
    graceMinutes: "15",
    earlyMinutes: "60",
    durationMinutes: "90",
    classDays: [...ALL_WEEKDAYS],
    courseRound: 1,
    requireApproval: false,
  };
}

function draftFromCourse(course: CourseRow): CourseDraft {
  const s = toEthiopianDate(String(course.start_date).slice(0, 10));
  const e = toEthiopianDate(String(course.end_date).slice(0, 10));
  return {
    title: course.title,
    description: course.description || "",
    startEth: { year: s.year, month: s.month, day: s.day },
    endEth: { year: e.year, month: e.month, day: e.day },
    totalDays: String(course.total_days),
    classTime: course.class_time || "17:30",
    graceMinutes: String(course.grace_minutes ?? 15),
    earlyMinutes: String(course.early_minutes ?? 60),
    durationMinutes: String(course.duration_minutes ?? 90),
    classDays: normalizeClassDays(course.class_days),
    courseRound: Number(course.course_round) === 2 ? 2 : 1,
    requireApproval: Boolean(course.require_approval),
  };
}

export default function AdminCoursesView({
  authHeaders,
  buildAuthQuery,
  initData,
}: AdminCoursesViewProps) {
  const [loading, setLoading] = useState(true);
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [heldDaysCount, setHeldDaysCount] = useState(0);
  const [today, setToday] = useState("");
  const [sessionDate, setSessionDate] = useState("");

  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">(
    "closed"
  );
  const [draft, setDraft] = useState<CourseDraft>(makeInitialDraft);
  const [savingCourse, setSavingCourse] = useState(false);

  const [qrPanel, setQrPanel] = useState<
    "none" | "enroll" | "session" | "notify" | "migrate" | "grades" | "staff" | "approvals"
  >("none");
  const [sourceCourseId, setSourceCourseId] = useState<string>("");
  const [migrating, setMigrating] = useState(false);
  const [migrateResult, setMigrateResult] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [manualBadge, setManualBadge] = useState("");
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [updatingEnrollmentId, setUpdatingEnrollmentId] = useState<
    number | null
  >(null);
  const [editingEnrollmentId, setEditingEnrollmentId] = useState<number | null>(
    null
  );
  const [editStudentName, setEditStudentName] = useState("");
  const [editStudentPhone, setEditStudentPhone] = useState("");
  const [savingStudentEdit, setSavingStudentEdit] = useState(false);

  const handleSaveStudentEdit = async (enrollmentId: number) => {
    if (!selectedCourseId || !editStudentName.trim()) return;
    setSavingStudentEdit(true);
    try {
      const res = await fetch("/api/admin/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          action: "edit_enrollment",
          enrollmentId,
          fullName: editStudentName.trim(),
          phoneNumber: editStudentPhone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ማስተካከል አልተቻለም።");
      setEditingEnrollmentId(null);
      await fetchCourses(selectedCourseId, activeDate);
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : "ማስተካከል አልተቻለም።");
    } finally {
      setSavingStudentEdit(false);
    }
  };
  const [sortBy, setSortBy] = useState<CourseSortOption>("name");
  const [notifyAudience, setNotifyAudience] = useState<
    "all" | "absent_today" | "high_absent"
  >("all");
  const [notifyCustomMessage, setNotifyCustomMessage] = useState("");
  const [sendingNotify, setSendingNotify] = useState(false);
  const [notifyResult, setNotifyResult] = useState<string | null>(null);

  const fetchCourses = async (
    cid: number | null = selectedCourseId,
    targetDate: string = sessionDate
  ) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (cid) params.set("courseId", String(cid));
      if (targetDate) params.set("sessionDate", targetDate);
      const qs = params.toString();
      const res = await fetch(`/api/admin/courses${qs ? `?${qs}` : ""}`, {
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load courses.");
      setCourses(data.courses || []);
      setRoster(data.roster || []);
      setHeldDaysCount(data.heldDaysCount || 0);
      setToday(data.today || "");
      if (!targetDate && data.sessionDate) {
        setSessionDate(data.sessionDate);
      }
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCourseId, sessionDate]);

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  const activeDate = sessionDate || today;

  const computedDays = countScheduledDays(
    toGregorianYmd(
      draft.startEth.year,
      draft.startEth.month,
      draft.startEth.day
    ),
    toGregorianYmd(draft.endEth.year, draft.endEth.month, draft.endEth.day),
    draft.classDays
  );

  const toggleWeekday = (day: number) => {
    const exists = draft.classDays.includes(day);
    if (exists && draft.classDays.length === 1) return; // Require at least 1 day
    const next = exists
      ? draft.classDays.filter((d) => d !== day)
      : [...draft.classDays, day];
    setDraft({ ...draft, classDays: next });
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCourse(true);
    try {
      const startDate = toGregorianYmd(
        draft.startEth.year,
        draft.startEth.month,
        draft.startEth.day
      );
      const endDate = toGregorianYmd(
        draft.endEth.year,
        draft.endEth.month,
        draft.endEth.day
      );

      if (formMode === "edit" && selectedCourseId) {
        const res = await fetch("/api/admin/courses", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            courseId: selectedCourseId,
            action: "update_course",
            title: draft.title,
            description: draft.description,
            totalDays: Number(draft.totalDays),
            startDate,
            endDate,
            classTime: draft.classTime,
            graceMinutes: Number(draft.graceMinutes),
            earlyMinutes: Number(draft.earlyMinutes),
            durationMinutes: Number(draft.durationMinutes),
            classDays: draft.classDays,
            courseRound: draft.courseRound,
            requireApproval: draft.requireApproval,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "ኮርሱን ማሻሻል አልተቻለም።");
        setFormMode("closed");
        await fetchCourses(selectedCourseId, activeDate);
      } else {
        const res = await fetch("/api/admin/courses", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            title: draft.title,
            description: draft.description,
            totalDays: Number(draft.totalDays),
            startDate,
            endDate,
            classTime: draft.classTime,
            graceMinutes: Number(draft.graceMinutes),
            earlyMinutes: Number(draft.earlyMinutes),
            durationMinutes: Number(draft.durationMinutes),
            classDays: draft.classDays,
            courseRound: draft.courseRound,
            requireApproval: draft.requireApproval,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "ኮርሱን መፍጠር አልተቻለም።");
        setFormMode("closed");
        setDraft(makeInitialDraft());
        setSelectedCourseId(data.course.id);
        await fetchCourses(data.course.id, activeDate);
      }
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setSavingCourse(false);
    }
  };

  const handleRotateSession = async (courseId: number) => {
    await fetch("/api/admin/courses", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ courseId, action: "rotate_session" }),
    });
    await fetchCourses(courseId, activeDate);
  };

  const submitScannedBadge = async (qrText: string) => {
    if (!selectedCourseId || !qrText.trim()) return;
    setScanResult(null);
    try {
      const res = await fetch("/api/admin/courses/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          qrText,
          sessionDate: activeDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ስካን አልተሳካም።");
      playScanFeedback(data.status === "late" ? "late" : "present");
      setScanResult({ ok: true, text: data.message });
      setManualBadge("");
      await fetchCourses(selectedCourseId, activeDate);
    } catch (err) {
      playScanFeedback("error");
      setScanResult({ ok: false, text: (err as Error).message });
    }
  };

  const handleUsherScanQr = () => {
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
      alert(
        "ካሜራ QR ስካነር የሚሰራው በTelegram App ውስጥ ነው። ከታች በእጅ (Manual) መመዝገብ ይችላሉ።"
      );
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
    setUpdatingEnrollmentId(enrollmentId);
    try {
      const res = await fetch("/api/admin/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          action: "manual_attendance",
          enrollmentId,
          status,
          sessionDate: activeDate,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || "ማስተካከል አልተቻለም።");
      }
      await fetchCourses(selectedCourseId, activeDate);
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setUpdatingEnrollmentId(null);
    }
  };

  const handleDeleteCourse = async (courseId: number) => {
    if (!confirm("ይህን ኮርስ እና የአቴንዳንስ መረጃውን ማጥፋት ይፈልጋሉ?")) return;
    await fetch(`/api/admin/courses?courseId=${courseId}`, {
      method: "DELETE",
      headers: authHeaders,
    });
    setSelectedCourseId(null);
    setFormMode("closed");
    await fetchCourses(null);
  };

  const handleMigrateEnrollments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !sourceCourseId) return;
    setMigrating(true);
    setMigrateResult(null);
    try {
      const res = await fetch("/api/admin/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          courseId: selectedCourseId,
          action: "migrate_enrollments",
          sourceCourseId: Number(sourceCourseId),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ተማሪዎችን ማስገባት አልተቻለም።");
      setMigrateResult(data.message);
      await fetchCourses(selectedCourseId, activeDate);
    } catch (err) {
      setMigrateResult(`❌ ${(err as Error).message}`);
    } finally {
      setMigrating(false);
    }
  };

  const handleSendCourseNotify = async (e: React.FormEvent) => {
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
          customMessage: notifyCustomMessage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "መልእክት መላክ አልተቻለም።");
      setNotifyResult(data.message);
      setNotifyCustomMessage("");
    } catch (err) {
      setNotifyResult(`❌ ${(err as Error).message}`);
    } finally {
      setSendingNotify(false);
    }
  };

  const openCourseExport = (courseId: number, format: "report" | "csv") => {
    const baseQ = buildAuthQuery();
    const sep = baseQ ? "&" : "?";
    const url = `${window.location.origin}/api/admin/courses/report${baseQ}${sep}courseId=${courseId}&format=${format}&sort=${encodeURIComponent(sortBy)}`;
    const tg = (
      window as unknown as {
        Telegram?: { WebApp?: { openLink?: (u: string) => void } };
      }
    ).Telegram?.WebApp;
    if (tg?.openLink && initData) {
      tg.openLink(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const activeDateEth = toEthiopianDate(activeDate);
  const activeWeekday = getEthiopianWeekdayName(activeDate);
  const isSelectedDateScheduled = selectedCourse
    ? isScheduledClassDay(activeDate, selectedCourse.class_days)
    : true;

  return (
    <div className="space-y-3">
      {/* Header & Create Button */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm text-gibi-navy flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-gibi-blue" />
            መንፈሳዊ ኮርሶች እና QR አቴንዳንስ
          </h3>
          <p className="text-[11px] text-slate-500">
            ኮርስ ይፍጠሩ፣ ያስተካክሉ፣ ቀናትን ይምረጡ እና በQR ስካን ክትትል ይያዙ
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (formMode === "create") {
              setFormMode("closed");
            } else {
              setDraft(makeInitialDraft());
              setFormMode("create");
            }
          }}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue"
        >
          <Plus className="w-3.5 h-3.5" />
          አዲስ ኮርስ
        </button>
      </div>

      {/* Create / Edit Course Form */}
      {formMode !== "closed" && (
        <form
          onSubmit={handleSaveCourse}
          className="bg-white rounded-2xl border border-gibi-blue/40 p-4 shadow-sm space-y-3"
        >
          <h4 className="font-bold text-xs text-gibi-navy">
            {formMode === "edit"
              ? "✏️ ኮርሱን ማስተካከያ (Edit Course)"
              : "✨ አዲስ መንፈሳዊ ኮርስ መፍጠሪያ"}
          </h4>

          <div className="space-y-2.5">
            <input
              type="text"
              required
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="የኮርሱ ስም (ምሳሌ፦ ትምህርተ ሃይማኖት — ደረጃ 1)"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
            <input
              type="text"
              value={draft.description}
              onChange={(e) =>
                setDraft({ ...draft, description: e.target.value })
              }
              placeholder="አጭር መግለጫ (አማራጭ)..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <EthiopianDatePicker
                label="📅 መጀመሪያ ቀን (በኢትዮጵያ አቆጣጠር)"
                value={draft.startEth}
                onChange={(startEth) => setDraft({ ...draft, startEth })}
              />
              <EthiopianDatePicker
                label="📅 መጨረሻ ቀን (በኢትዮጵያ አቆጣጠር)"
                value={draft.endEth}
                onChange={(endEth) => setDraft({ ...draft, endEth })}
              />
            </div>

            {/* Weekday Schedule Picker */}
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-bold text-gibi-navy">
                  📆 የትምህርት ቀናት በሳምንት (Scheduled Class Days)
                </label>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, classDays: [1, 2, 3, 4] })
                    }
                    className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    ሰኞ–ሐሙስ
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, classDays: [1, 2, 3, 4, 5] })
                    }
                    className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    ሰኞ–ዓርብ
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, classDays: [6, 0] })}
                    className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    ቅዳሜ–እሑድ
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, classDays: [...ALL_WEEKDAYS] })
                    }
                    className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    ሁሉም ቀናት
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ETHIOPIAN_WEEKDAYS.map((w) => {
                  const active = draft.classDays.includes(w.day);
                  return (
                    <button
                      key={w.day}
                      type="button"
                      onClick={() => toggleWeekday(w.day)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition ${
                        active
                          ? "bg-gibi-navy text-white border-gibi-navy"
                          : "bg-white text-slate-600 border-slate-300 hover:bg-slate-100"
                      }`}
                    >
                      {w.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-[10px] font-bold text-slate-600">
                    ጠቅላላ ቀናት (መጨመር/መቀነስ ይቻላል)
                  </label>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    required
                    value={draft.totalDays}
                    onChange={(e) =>
                      setDraft({ ...draft, totalDays: e.target.value })
                    }
                    className="w-20 px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, totalDays: String(computedDays) })
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-blue-50 text-gibi-blue border border-blue-200 text-[10px] font-bold hover:bg-blue-100"
                    title="በተመረጡት የሳምንት ቀናት መሠረት ጠቅላላ ቀናትን አስላ"
                  >
                    <Sparkles className="w-3 h-3" />
                    አስላ ({computedDays})
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  መጀመሪያ ሰዓት ({formatEthiopianTime(draft.classTime)})
                </label>
                <input
                  type="time"
                  required
                  value={draft.classTime}
                  onChange={(e) =>
                    setDraft({ ...draft, classTime: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  የኮርስ ዙር (Round)
                </label>
                <select
                  value={draft.courseRound}
                  onChange={(e) => {
                    const r = Number(e.target.value) === 2 ? 2 : 1;
                    setDraft({
                      ...draft,
                      courseRound: r,
                      requireApproval: r === 2 ? true : draft.requireApproval,
                    });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value={1}>🌱 1ኛ ዙር (Round 1 - መደበኛ)</option>
                  <option value={2}>🎓 2ኛ ዙር (Round 2 - Advanced)</option>
                </select>
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.requireApproval}
                    onChange={(e) =>
                      setDraft({ ...draft, requireApproval: e.target.checked })
                    }
                  />
                  🔒 የአስተባባሪ ፈቃድ ይጠይቅ (Approval)
                </label>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  የመዘግየት ገደብ (Grace Min)
                </label>
                <input
                  type="number"
                  min={0}
                  value={draft.graceMinutes}
                  onChange={(e) =>
                    setDraft({ ...draft, graceMinutes: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  መግቢያ የሚከፈተው (ከመጀመሩ በፊት ደቂቃ)
                </label>
                <input
                  type="number"
                  min={0}
                  value={draft.earlyMinutes}
                  onChange={(e) =>
                    setDraft({ ...draft, earlyMinutes: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  መዝጊያ / የክፍለ ጊዜው ቆይታ (ከጀመረ በኋላ ደቂቃ)
                </label>
                <input
                  type="number"
                  min={10}
                  value={draft.durationMinutes}
                  onChange={(e) =>
                    setDraft({ ...draft, durationMinutes: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            {(() => {
              const preview = getCheckInWindowBounds(
                draft.classTime,
                Number(draft.earlyMinutes),
                Number(draft.graceMinutes),
                Number(draft.durationMinutes)
              );
              return (
                <div className="bg-blue-50 border border-blue-200 text-[11px] text-gibi-navy px-3 py-2 rounded-xl font-semibold">
                  🔓 QR መግቢያ: <b>{preview.openTimeEth}</b> | ✅ በሰዓቱ እስከ:{" "}
                  <b>{formatEthiopianTime(`${String(Math.floor(preview.graceEndMin / 60)).padStart(2, "0")}:${String(preview.graceEndMin % 60).padStart(2, "0")}`)}</b>{" "}
                  | ⛔ ይዘጋል: <b>{preview.closeTimeEth}</b>
                </div>
              );
            })()}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormMode("closed")}
              className="px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-700"
            >
              ተወው
            </button>
            <button
              type="submit"
              disabled={savingCourse}
              className="px-4 py-1.5 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue disabled:opacity-50"
            >
              {savingCourse
                ? "በማስቀመጥ ላይ..."
                : formMode === "edit"
                  ? "ለውጡን አስቀምጥ"
                  : "ኮርሱን ፍጠር"}
            </button>
          </div>
        </form>
      )}

      {/* Course Selector Chips */}
      {loading && courses.length === 0 ? (
        <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
          በመጫን ላይ...
        </div>
      ) : courses.length === 0 ? (
        <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
          ገና ምንም ኮርስ አልተፈጠረም። ከላይ &quot;+ አዲስ ኮርስ&quot; የሚለውን ይጫኑ።
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {courses.map((c) => {
            const isSel = selectedCourseId === c.id;
            const absentToday = Math.max(
              0,
              Number(c.enrolled_count) -
                Number(c.today_present) -
                Number(c.today_late)
            );
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedCourseId(isSel ? null : c.id);
                  setQrPanel("none");
                  setScanResult(null);
                  if (formMode === "edit") setFormMode("closed");
                }}
                className={`text-left p-3.5 rounded-2xl border shadow-sm transition space-y-1.5 ${
                  isSel
                    ? "bg-blue-50/70 border-gibi-navy ring-2 ring-gibi-navy/20"
                    : "bg-white border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-sm text-gibi-navy">
                    {c.title}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 shrink-0">
                    {c.total_days} ቀናት
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {toEthiopianDate(String(c.start_date).slice(0, 10)).formatted}{" "}
                    →{" "}
                    {toEthiopianDate(String(c.end_date).slice(0, 10)).formatted}
                  </span>
                  <span>• {formatEthiopianTime(c.class_time)}</span>
                </p>
                <p className="text-[10px] font-semibold text-gibi-blue">
                  📆 {formatClassDaysLabel(c.class_days)}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5">
                  <span className="inline-flex items-center gap-1 font-bold text-gibi-blue">
                    <Users className="w-3 h-3" /> {c.enrolled_count} ተመዝጋቢ
                  </span>
                  <span className="text-emerald-700 font-bold">
                    ✅ {c.today_present}
                  </span>
                  <span className="text-amber-700 font-bold">
                    ⏰ {c.today_late}
                  </span>
                  <span className="text-red-700 font-bold">
                    ❌ {absentToday}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Course Command Center */}
      {selectedCourse && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-extrabold text-sm text-gibi-navy">
                {selectedCourse.title}
              </h4>
              <p className="text-[11px] text-slate-500">
                📆 {formatClassDaysLabel(selectedCourse.class_days)} • ⏰{" "}
                {formatEthiopianTime(selectedCourse.class_time)} • የተካሄዱ ቀናት:{" "}
                {heldDaysCount} / {selectedCourse.total_days}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleUsherScanQr}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-sm"
              >
                <ScanLine className="w-3.5 h-3.5" />
                Scan Student QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(draftFromCourse(selectedCourse));
                  setFormMode("edit");
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 text-gibi-blue border border-blue-200 text-xs font-bold hover:bg-blue-100"
                title="የኮርሱን ቀናት፣ ሰዓት ወይም ስም አስተካክል"
              >
                <Pencil className="w-3.5 h-3.5" />
                አስተካክል
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrPanel(qrPanel === "enroll" ? "none" : "enroll")
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold hover:bg-slate-200"
              >
                <QrCode className="w-3.5 h-3.5" />
                Registration QR
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrPanel(qrPanel === "session" ? "none" : "session")
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-bold hover:bg-amber-200"
              >
                <QrCode className="w-3.5 h-3.5" />
                Daily Class QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotifyResult(null);
                  setQrPanel(qrPanel === "notify" ? "none" : "notify");
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-bold hover:bg-indigo-100"
              >
                <Bell className="w-3.5 h-3.5" />
                ኖቲፊኬሽን
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrPanel(qrPanel === "grades" ? "none" : "grades")
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold ${
                  qrPanel === "grades"
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100"
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                ውጤት
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrPanel(qrPanel === "staff" ? "none" : "staff")
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold ${
                  qrPanel === "staff"
                    ? "bg-teal-700 text-white border-teal-700"
                    : "bg-teal-50 text-teal-900 border-teal-200 hover:bg-teal-100"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                አስተባባሪዎች
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrPanel(qrPanel === "approvals" ? "none" : "approvals")
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold ${
                  qrPanel === "approvals"
                    ? "bg-violet-700 text-white border-violet-700"
                    : "bg-violet-50 text-violet-900 border-violet-200 hover:bg-violet-100"
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                ማጽደቂያ
                {(selectedCourse.pending_count ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px]">
                    {selectedCourse.pending_count}
                  </span>
                )}
              </button>
              {courses.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setMigrateResult(null);
                    const other = courses.find((c) => c.id !== selectedCourse.id);
                    if (other && !sourceCourseId) {
                      setSourceCourseId(String(other.id));
                    }
                    setQrPanel(qrPanel === "migrate" ? "none" : "migrate");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold hover:bg-emerald-100"
                >
                  <Users className="w-3.5 h-3.5" />
                  ከቀድሞ ኮርስ አምጣ
                </button>
              )}
              <button
                type="button"
                onClick={() => openCourseExport(selectedCourse.id, "report")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-gibi-navy text-white text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5" />
                ፕሪንት
              </button>
              <button
                type="button"
                onClick={() => openCourseExport(selectedCourse.id, "csv")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-gibi-gold text-gibi-navy text-xs font-bold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => handleDeleteCourse(selectedCourse.id)}
                className="p-1.5 rounded-xl bg-red-50 text-red-600 hover:bg-red-100"
                title="ኮርሱን ሰርዝ"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {scanResult && (
            <div
              className={`p-3 rounded-xl text-xs font-bold border ${
                scanResult.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-red-50 border-red-200 text-red-800"
              }`}
            >
              {scanResult.text}
            </div>
          )}

          {/* QR Display Panels */}
          {qrPanel === "enroll" && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col items-center text-center space-y-2">
              <p className="text-xs font-bold text-gibi-navy">
                📱 የኮርስ መመዝገቢያ QR (Course Registration QR)
              </p>
              <QrCodeImage
                value={`${window.location.origin}/?tab=courses&course=${selectedCourse.enroll_code}`}
                size={200}
              />
              <p className="text-[11px] text-slate-600">
                ተማሪዎች ይህን QR ሲቃኙ በቀጥታ በ&quot;{selectedCourse.title}&quot; ይመዘገባሉ።
              </p>
            </div>
          )}

          {qrPanel === "session" && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col items-center text-center space-y-2">
              <div className="flex items-center gap-2">
                <p className="text-xs font-bold text-amber-950">
                  🔄 የዛሬው ({toEthiopianDate(today).formatted}) ክፍል QR (Daily Rotating QR)
                </p>
                <button
                  type="button"
                  onClick={() => handleRotateSession(selectedCourse.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-200 text-amber-950 text-[10px] font-bold hover:bg-amber-300"
                >
                  <RefreshCw className="w-3 h-3" />
                  ኮድ ቀይር
                </button>
              </div>
              <QrCodeImage
                value={`EEGG-SESSION:${selectedCourse.id}:${selectedCourse.active_session_code || ""}`}
                size={210}
              />
              <p className="text-[11px] text-amber-900">
                ተማሪዎች ከስልካቸው &quot;Scan Class QR&quot; ብለው ይህን ሲቃኙ በሰዓቱ/ዘግይቷል ብሎ ይመዘግባቸዋል።
              </p>
            </div>
          )}

          {qrPanel === "grades" && (
            <AdminCourseGradesPanel
              courseId={selectedCourse.id}
              courseTitle={selectedCourse.title}
              authHeaders={authHeaders}
            />
          )}

          {qrPanel === "staff" && (
            <AdminCourseStaffPanel
              courseId={selectedCourse.id}
              courseTitle={selectedCourse.title}
              authHeaders={authHeaders}
            />
          )}

          {qrPanel === "approvals" && (
            <AdminCourseApprovalsPanel
              courseId={selectedCourse.id}
              courseTitle={selectedCourse.title}
              authHeaders={authHeaders}
              onUpdated={() => fetchCourses(selectedCourse.id, activeDate)}
            />
          )}

          {qrPanel === "migrate" && (
            <form
              onSubmit={handleMigrateEnrollments}
              className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3"
            >
              <div>
                <h5 className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-emerald-700" />
                  ከቀድሞ ኮርስ ተማሪዎችን ማስገባት (Migrate / Import Students)
                </h5>
                <p className="text-[11px] text-emerald-800 mt-0.5">
                  ቀድሞ በሌላ ኮርስ የተመዘገቡ ተማሪዎችን ያለምንም ድግግሞሽ በ1 ጠቅታ ወደዚህ ኮርስ ያስገቡ።
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  required
                  value={sourceCourseId}
                  onChange={(e) => setSourceCourseId(e.target.value)}
                  className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-emerald-300 rounded-xl bg-white"
                >
                  <option value="">— የቀድሞ ኮርስ ይምረጡ —</option>
                  {courses
                    .filter((c) => c.id !== selectedCourse.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title} ({c.enrolled_count} ተማሪዎች)
                      </option>
                    ))}
                </select>
                <button
                  type="submit"
                  disabled={migrating || !sourceCourseId}
                  className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50"
                >
                  {migrating ? "በማስገባት ላይ..." : "ሁሉንም አስገባ (Migrate)"}
                </button>
              </div>

              {migrateResult && (
                <div className="bg-white border border-emerald-200 text-emerald-950 px-3 py-2 rounded-xl text-xs font-bold">
                  {migrateResult}
                </div>
              )}
            </form>
          )}

          {qrPanel === "notify" && (
            <form
              onSubmit={handleSendCourseNotify}
              className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-3"
            >
              <div>
                <h5 className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-indigo-700" />
                  በTelegram Bot ኖቲፊኬሽን መላኪያ
                </h5>
                <p className="text-[11px] text-indigo-800 mt-0.5">
                  ለተማሪዎች በቀጥታ በTelegram DM የትምህርት ማስታወሻ ወይም የቀሩበትን ማሳሰቢያ ይላኩ።
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {[
                  { id: "all", label: "📢 ለሁሉም ተመዝጋቢዎች" },
                  { id: "absent_today", label: "❌ ዛሬ ላልተመዘገቡ" },
                  { id: "high_absent", label: "⚠️ 2+ ቀን ለቀሩ" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setNotifyAudience(
                        opt.id as "all" | "absent_today" | "high_absent"
                      )
                    }
                    className={`py-2 px-2.5 rounded-xl text-[11px] font-bold border transition ${
                      notifyAudience === opt.id
                        ? "bg-indigo-700 text-white border-indigo-700"
                        : "bg-white text-indigo-900 border-indigo-200 hover:bg-indigo-100/60"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={notifyCustomMessage}
                onChange={(e) => setNotifyCustomMessage(e.target.value)}
                placeholder="የራስዎን መልእክት መጻፍ ይችላሉ (ባዶ ከተዉት በራሱ የተዘጋጀውን መልእክት ይልካል)..."
                className="w-full px-3 py-2 text-xs border border-indigo-200 rounded-xl bg-white"
              />

              {notifyResult && (
                <div className="bg-white border border-indigo-200 text-indigo-950 px-3 py-2 rounded-xl text-xs font-bold">
                  {notifyResult}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={sendingNotify || roster.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingNotify ? "በመላክ ላይ..." : "አሁን ላክ (Send DM)"}
                </button>
              </div>
            </form>
          )}

          {/* Attendance Date Selector (Today or Past Dates) */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <span className="text-slate-500 font-semibold">
                  የአቴንዳንስ ቀን፦{" "}
                </span>
                <span className="font-bold text-gibi-navy">
                  {activeDateEth.formatted} ({activeWeekday})
                </span>
                {activeDate === today && (
                  <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                    ዛሬ
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSessionDate(today)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                    activeDate === today
                      ? "bg-gibi-navy text-white border-gibi-navy"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  ዛሬ
                </button>
                <button
                  type="button"
                  onClick={() => setSessionDate(shiftYmd(today, -1))}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                    activeDate === shiftYmd(today, -1)
                      ? "bg-gibi-navy text-white border-gibi-navy"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  ትናንት
                </button>
                <button
                  type="button"
                  onClick={() => setShowDatePicker((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Calendar className="w-3 h-3" />
                  {showDatePicker ? "ደብቅ" : "ሌላ ቀን ምረጥ"}
                </button>
              </div>
            </div>

            {showDatePicker && (
              <EthiopianDatePicker
                label="ያለፈ ቀን ወይም ሌላ ቀን ይምረጡ (ለወረቀት አቴንዳንስ ማስገቢያ/ማስተካከያ)"
                value={{
                  year: activeDateEth.year,
                  month: activeDateEth.month,
                  day: activeDateEth.day,
                }}
                onChange={(next) =>
                  setSessionDate(
                    toGregorianYmd(next.year, next.month, next.day)
                  )
                }
              />
            )}

            {!isSelectedDateScheduled && (
              <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-xl">
                ⚠️ {activeWeekday} በዚህ ኮርስ መደበኛ የትምህርት ቀናት (
                {formatClassDaysLabel(selectedCourse.class_days)}) ውስጥ አይደለም።
                (ተጨማሪ ክፍለ ጊዜ ካለ ግን በእጅ መመዝገብ ይችላሉ)
              </p>
            )}
          </div>

          {/* Manual Badge Check-in Fallback */}
          <div className="flex gap-2">
            <input
              type="text"
              value={manualBadge}
              onChange={(e) => setManualBadge(e.target.value)}
              placeholder="የተማሪ Badge ኮድ (ካለ) በእጅ ያስገቡ..."
              className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-xl"
            />
            <button
              type="button"
              onClick={() => submitScannedBadge(manualBadge)}
              className="px-3 py-1.5 rounded-xl bg-slate-800 text-white text-xs font-bold"
            >
              መዝግብ
            </button>
          </div>

          {/* Roster Table */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">
                የተመዘገቡ ተማሪዎች ({roster.length}) — ለ{activeDateEth.formatted}
              </p>
              <div className="inline-flex items-center gap-1.5">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as CourseSortOption)
                  }
                  className="text-[11px] font-bold px-2.5 py-1 border border-slate-300 rounded-lg bg-white text-slate-700"
                >
                  <option value="name">በስም (A–Z)</option>
                  <option value="most_absent">🚨 ብዙ የቀሩ ከላይ</option>
                  <option value="most_late">⏰ ብዙ ያረፈዱ ከላይ</option>
                  <option value="highest_pct">✅ ከፍተኛ ክትትል %</option>
                </select>
              </div>
            </div>

            {roster.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                ገና የተመዘገበ ተማሪ የለም።
              </p>
            ) : (
              sortCourseRoster(roster, heldDaysCount, sortBy).map((r, idx) => {
                const { present, late, absent, pct } = computeAttendanceMetrics(
                  r,
                  heldDaysCount
                );
                const needsAttention = absent >= 2 || (heldDaysCount >= 3 && pct < 75);

                return (
                  <div
                    key={r.enrollment_id}
                    className={`border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 ${
                      needsAttention
                        ? "border-red-300 bg-red-50/40"
                        : "border-slate-200 bg-slate-50/50"
                    }`}
                  >
                    <div>
                      {editingEnrollmentId === r.enrollment_id ? (
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <input
                            type="text"
                            value={editStudentName}
                            onChange={(e) => setEditStudentName(e.target.value)}
                            className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white w-44"
                            placeholder="ሙሉ ስም"
                          />
                          <input
                            type="text"
                            value={editStudentPhone}
                            onChange={(e) =>
                              setEditStudentPhone(e.target.value)
                            }
                            className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white w-28"
                            placeholder="ስልክ"
                          />
                          <button
                            type="button"
                            disabled={
                              savingStudentEdit || !editStudentName.trim()
                            }
                            onClick={() =>
                              handleSaveStudentEdit(r.enrollment_id)
                            }
                            className="px-2 py-1 rounded-lg bg-gibi-navy text-white text-[10px] font-bold disabled:opacity-50"
                          >
                            አስቀምጥ
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingEnrollmentId(null)}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-[10px] font-bold"
                          >
                            ተው
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs font-bold text-gibi-navy flex items-center gap-1.5">
                          <span>
                            {idx + 1}. {r.full_name}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEnrollmentId(r.enrollment_id);
                              setEditStudentName(r.full_name);
                              setEditStudentPhone(r.phone_number);
                            }}
                            title="ስም አስተካክል"
                            className="text-slate-400 hover:text-gibi-navy"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500">
                        📞 {r.phone_number} • ✅ {present} • ⏰ {late} • ❌{" "}
                        {absent} • <b>{pct}%</b>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        disabled={updatingEnrollmentId === r.enrollment_id}
                        onClick={() =>
                          handleManualStatus(r.enrollment_id, "present")
                        }
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 disabled:opacity-50 ${
                          r.today_status === "present"
                            ? "bg-emerald-600 text-white"
                            : "bg-white border border-slate-200 text-slate-600"
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" /> በሰዓቱ
                      </button>
                      <button
                        type="button"
                        disabled={updatingEnrollmentId === r.enrollment_id}
                        onClick={() =>
                          handleManualStatus(r.enrollment_id, "late")
                        }
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 disabled:opacity-50 ${
                          r.today_status === "late"
                            ? "bg-amber-500 text-white"
                            : "bg-white border border-slate-200 text-slate-600"
                        }`}
                      >
                        <Clock className="w-3 h-3" /> ዘግይቷል
                      </button>
                      {r.today_status ? (
                        <button
                          type="button"
                          disabled={updatingEnrollmentId === r.enrollment_id}
                          onClick={() =>
                            handleManualStatus(r.enrollment_id, "absent")
                          }
                          title="የተመዘገበውን አቴንዳንስ አጥፋ (እንዳልተመዘገበ አድርግ)"
                          className="px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" /> አጥፋ
                        </button>
                      ) : (
                        <span
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 ${
                            isSelectedDateScheduled &&
                            activeDate >=
                              String(selectedCourse.start_date).slice(0, 10)
                              ? "bg-red-100 text-red-700 border border-red-200"
                              : "bg-slate-100 text-slate-500 border border-slate-200"
                          }`}
                        >
                          <XCircle className="w-3 h-3" />{" "}
                          {activeDate <
                          String(selectedCourse.start_date).slice(0, 10)
                            ? "ገና አልተጀመረም"
                            : "ቀርቷል / አልተመዘገበም"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
