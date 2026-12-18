"use client";

import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Pencil,
  QrCode,
  RefreshCw,
  ScanLine,
  XCircle,
} from "lucide-react";
import QrCodeImage from "@/components/QrCodeImage";
import {
  formatEthiopianTime,
  toEthiopianDate,
} from "@/lib/ethiopianCalendar";
import {
  formatClassDaysLabel,
  getCheckInWindowBounds,
  getEthiopianWeekdayName,
  isScheduledClassDay,
} from "@/lib/courseTime";
import { playScanFeedback } from "@/lib/scanSound";

interface SpiritualCourse {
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
  held_days: number;
}

interface GradeSummaryItem {
  title: string;
  maxScore: number;
  score: number;
  isAttendance: boolean;
}

interface GradeSummary {
  assessments: GradeSummaryItem[];
  totalScore: number;
  totalMax: number;
  percentage: number;
  letterGrade: string;
  passed: boolean;
  rank: number;
  totalStudents: number;
}

interface Enrollment {
  id: number;
  course_id: number;
  full_name: string;
  phone_number: string;
  badge_token: string;
  primary_badge_token?: string;
  approval_status?: string;
  present_count: number;
  late_count: number;
  today_status: "present" | "late" | null;
  gradeSummary?: GradeSummary | null;
}

interface CoursesStudentViewProps {
  initData: string;
  defaultFullName?: string;
  defaultPhone?: string;
  highlightEnrollCode?: string;
}

export default function CoursesStudentView({
  initData,
  defaultFullName = "",
  defaultPhone = "",
  highlightEnrollCode = "",
}: CoursesStudentViewProps) {
  const [loading, setLoading] = useState(true);
  const [courses, setCourses] = useState<SpiritualCourse[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [today, setToday] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const [enrollingCourseId, setEnrollingCourseId] = useState<number | null>(
    null
  );
  const [nameInput, setNameInput] = useState(defaultFullName);
  const [phoneInput, setPhoneInput] = useState(defaultPhone);
  const [showBadgeCourseId, setShowBadgeCourseId] = useState<number | null>(
    null
  );
  const [editingCourseId, setEditingCourseId] = useState<number | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [roundFilter, setRoundFilter] = useState<"all" | 1 | 2>("all");

  const handleSaveEdit = async (courseId: number) => {
    if (!editFullName.trim()) return;
    setSavingEdit(true);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch("/api/courses", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(initData ? { "x-telegram-init-data": initData } : {}),
        },
        body: JSON.stringify({
          courseId,
          fullName: editFullName.trim(),
          phoneNumber: editPhone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ስም ማስተካከል አልተቻለም።");
      setEditingCourseId(null);
      setBannerMsg("ስምዎ በተሳካ ሁኔታ ተስተካክሏል።");
      await fetchCourses();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "ስም ማስተካከል አልተቻለም።");
    } finally {
      setSavingEdit(false);
    }
  };

  useEffect(() => {
    if (defaultFullName && !nameInput) setNameInput(defaultFullName);
    if (defaultPhone && !phoneInput) setPhoneInput(defaultPhone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultFullName, defaultPhone]);

  const fetchCourses = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/courses", {
        headers: initData ? { "x-telegram-init-data": initData } : {},
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ኮርሶችን ማምጣት አልተቻለም።");
      setCourses(data.courses || []);
      setEnrollments(data.enrollments || []);
      setToday(data.today || "");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initData]);

  const handleEnroll = async (courseId: number) => {
    setEnrollingCourseId(courseId);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(initData ? { "x-telegram-init-data": initData } : {}),
        },
        body: JSON.stringify({
          action: "enroll",
          courseId,
          fullName: nameInput,
          phoneNumber: phoneInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "መመዝገብ አልተቻለም።");
      setBannerMsg(data.message);
      setShowBadgeCourseId(courseId);
      await fetchCourses();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnrollingCourseId(null);
    }
  };

  const handleSelfScan = () => {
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
        "QR ስካነር የሚሰራው በTelegram App ውስጥ ብቻ ነው። ከሌለዎት የግል QR መታወቂያዎን (My QR Badge) ለበር ተቆጣጣሪው ያሳዩ!"
      );
      return;
    }

    tg.showScanQrPopup(
      { text: "የዛሬውን የመንፈሳዊ ኮርስ QR ኮድ ይቃኙ" },
      (qrText: string) => {
        tg.closeScanQrPopup?.();
        void (async () => {
          setError(null);
          setBannerMsg(null);
          try {
            const res = await fetch("/api/courses", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(initData ? { "x-telegram-init-data": initData } : {}),
              },
              body: JSON.stringify({ action: "self_checkin", qrText }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Check-in አልተሳካም።");
            playScanFeedback(data.status === "late" ? "late" : "present");
            setBannerMsg(data.message);
            await fetchCourses();
          } catch (err) {
            playScanFeedback("error");
            setError((err as Error).message);
          }
        })();
        return true;
      }
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Action Card */}
      <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-sm text-gibi-navy flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-gibi-blue" />
            መንፈሳዊ ኮርሶች እና QR አቴንዳንስ
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            ይመዝገቡ፣ የግል QR መታወቂያዎን ያግኙ እና ዕለታዊ ክትትልዎን ይከታተሉ
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchCourses}
            className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200"
            title="አድስ"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={handleSelfScan}
            className="inline-flex min-h-11 items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue shadow-sm"
          >
            <ScanLine className="w-4 h-4 text-gibi-gold" />
            የክፍሉን QR ቃኝ
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3.5 rounded-2xl text-xs font-bold">
          {bannerMsg}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-800 p-3.5 rounded-2xl text-xs font-bold">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-3xl p-8 text-center text-xs text-slate-500 border border-slate-200">
          ኮርሶችን በማምጣት ላይ...
        </div>
      ) : error && !courses.length ? (
        <button type="button" onClick={fetchCourses} className="min-h-11 rounded-xl border bg-white px-4 text-sm font-bold text-gibi-navy">ድጋሚ ሞክር</button>
      ) : courses.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 text-center text-xs text-slate-500 border border-slate-200">
          በአሁኑ ጊዜ ክፍት የሆነ መንፈሳዊ ኮርስ የለም።
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm">
            <button
              type="button"
              onClick={() => setRoundFilter("all")}
              className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs font-bold transition ${
                roundFilter === "all"
                  ? "bg-gibi-navy text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              ሁሉም ({courses.length})
            </button>
            <button
              type="button"
              onClick={() => setRoundFilter(1)}
              className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs font-bold transition ${
                roundFilter === 1
                  ? "bg-emerald-700 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              🌱 1ኛ ዙር (ጀማሪ)
            </button>
            <button
              type="button"
              onClick={() => setRoundFilter(2)}
              className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs font-bold transition ${
                roundFilter === 2
                  ? "bg-violet-700 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              🎓 2ኛ ዙር (Advanced)
            </button>
          </div>
          {courses
            .filter(
              (c) =>
                roundFilter === "all" ||
                (Number(c.course_round) === 2 ? 2 : 1) === roundFilter
            )
            .map((c) => {
            const enrollment = enrollments.find((e) => e.course_id === c.id);
            const isHighlighted =
              highlightEnrollCode &&
              c.enroll_code.toUpperCase() === highlightEnrollCode.toUpperCase();
            const startStr = String(c.start_date).slice(0, 10);
            const endStr = String(c.end_date).slice(0, 10);
            const held = Number(c.held_days || 0);
            const present = Number(enrollment?.present_count || 0);
            const late = Number(enrollment?.late_count || 0);
            const attended = present + late;
            const absent = Math.max(0, held - attended);
            const pct = held > 0 ? Math.round((attended / held) * 100) : 100;
            const showBadge = showBadgeCourseId === c.id;

            return (
              <div
                key={c.id}
                className={`bg-white rounded-3xl border p-4 shadow-sm space-y-3 ${
                  isHighlighted
                    ? "border-gibi-gold ring-2 ring-gibi-gold/30"
                    : "border-slate-200"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-extrabold text-sm text-gibi-navy">
                        {c.title}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                          Number(c.course_round) === 2
                            ? "bg-violet-100 text-violet-800"
                            : "bg-sky-100 text-sky-800"
                        }`}
                      >
                        {Number(c.course_round) === 2
                          ? "🎓 2ኛ ዙር"
                          : "🌱 1ኛ ዙር"}
                      </span>
                      {enrollment && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                            enrollment.approval_status === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {enrollment.approval_status === "pending"
                            ? "⏳ በመጠባበቅ ላይ"
                            : "✓ ተመዝግበዋል"}
                        </span>
                      )}
                    </div>
                    {c.description && (
                      <p className="text-xs text-slate-600 mt-1">
                        {c.description}
                      </p>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-gibi-blue">
                    {c.total_days} ቀናት
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-gibi-blue" />
                    {toEthiopianDate(startStr).formatted} →{" "}
                    {toEthiopianDate(endStr).formatted}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                    {formatEthiopianTime(c.class_time)} (+{c.grace_minutes} ደቂቃ)
                  </span>
                  <span className="font-semibold text-gibi-blue">
                    📆 {formatClassDaysLabel(c.class_days)}
                  </span>
                  {(() => {
                    const win = getCheckInWindowBounds(
                      c.class_time,
                      Number(c.early_minutes ?? 60),
                      Number(c.grace_minutes ?? 15),
                      Number(c.duration_minutes ?? 90)
                    );
                    return (
                      <span className="text-slate-500">
                        🔓 መግቢያ: {win.openTimeEth} – {win.closeTimeEth}
                      </span>
                    );
                  })()}
                </div>

                {today && today < startStr ? (
                  <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
                    📅 ኮርሱ ገና አልተጀመረም — የሚጀምረው{" "}
                    {toEthiopianDate(startStr).formatted} (
                    {getEthiopianWeekdayName(startStr)}) ነው።
                  </p>
                ) : (
                  today &&
                  !isScheduledClassDay(today, c.class_days) && (
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                      ℹ️ ዛሬ ({getEthiopianWeekdayName(today)}) መደበኛ የኮርሱ ቀን አይደለም።
                    </p>
                  )
                )}

                {enrollment ? (
                  enrollment.approval_status === "pending" ? (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
                      <p className="font-extrabold">
                        ⏳ ምዝገባዎ የአስተባባሪዎችን ፈቃድ በመጠባበቅ ላይ ነው (Pending Approval)
                      </p>
                      <p className="text-xs text-amber-900">
                        ይህ 2ኛ ዙር / ፈቃድ የሚጠይቅ ኮርስ ስለሆነ፣ አስተባባሪዎች ሲያጸድቁት በTelegram መልዕክት ይደርስዎታል እና QR መታወቂያዎ ይከፈታል።
                      </p>
                    </div>
                  ) : (
                  <div className="space-y-3">
                    {/* Today's Status */}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                      <div className="text-xs">
                        {today && today < startStr ? (
                          <>
                            <span className="text-slate-500">የኮርሱ ሁኔታ፦ </span>
                            <span className="font-bold text-amber-800">
                              ገና አልተጀመረም ({toEthiopianDate(startStr).formatted}{" "}
                              ይጀምራል)
                            </span>
                          </>
                        ) : today && today > endStr ? (
                          <>
                            <span className="text-slate-500">የኮርሱ ሁኔታ፦ </span>
                            <span className="font-bold text-slate-700">
                              ተጠናቋል
                            </span>
                          </>
                        ) : today && !isScheduledClassDay(today, c.class_days) ? (
                          <>
                            <span className="text-slate-500">
                              የዛሬ ({toEthiopianDate(today).formatted}) ሁኔታ፦{" "}
                            </span>
                            <span className="font-bold text-slate-600">
                              ዛሬ የትምህርት ቀን አይደለም
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-slate-500">
                              የዛሬ ({toEthiopianDate(today).formatted}) ሁኔታ፦{" "}
                            </span>
                            {enrollment.today_status === "present" ? (
                              <span className="font-bold text-emerald-700">
                                ✅ በሰዓቱ ተገኝተዋል (Present)
                              </span>
                            ) : enrollment.today_status === "late" ? (
                              <span className="font-bold text-amber-700">
                                ⏰ ዘግይተው ተመዝግበዋል (Late)
                              </span>
                            ) : (
                              <span className="font-bold text-slate-600">
                                ⏳ ገና አልተመዘገበም
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingCourseId === c.id) {
                              setEditingCourseId(null);
                            } else {
                              setEditingCourseId(c.id);
                              setEditFullName(enrollment.full_name);
                              setEditPhone(enrollment.phone_number);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100"
                        >
                          <Pencil className="w-3 h-3" />
                          ስም አስተካክል
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setShowBadgeCourseId(showBadge ? null : c.id)
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue"
                        >
                          <QrCode className="w-3.5 h-3.5 text-gibi-gold" />
                          {showBadge ? "QR ደብቅ" : "የኔ QR መታወቂያ"}
                        </button>
                      </div>
                    </div>

                    {/* Inline Edit Name & Phone */}
                    {editingCourseId === c.id && (
                      <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3 space-y-2">
                        <p className="text-xs font-bold text-slate-800">
                          የተመዘገበውን ስም እና ስልክ ማስተካከያ
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editFullName}
                            onChange={(e) => setEditFullName(e.target.value)}
                            placeholder="ሙሉ ስም (ከነ አባት)..."
                            className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                          <input
                            type="tel"
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="ስልክ ቁጥር..."
                            className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingEdit || !editFullName.trim()}
                            onClick={() => handleSaveEdit(c.id)}
                            className="px-3 py-1.5 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue disabled:opacity-50"
                          >
                            {savingEdit ? "በማስቀመጥ ላይ..." : "አስቀምጥ"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCourseId(null)}
                            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-bold"
                          >
                            ተው
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Personal QR Badge */}
                    {showBadge && (
                      <div className="bg-gradient-to-br from-gibi-navy to-blue-900 text-white rounded-2xl p-4 flex flex-col items-center text-center space-y-2">
                        <p className="text-xs font-bold text-amber-200">
                          የግል የአቴንዳንስ መታወቂያ (Personal QR Badge)
                        </p>
                        <QrCodeImage
                          value={`EEGG-BADGE:${enrollment.primary_badge_token || enrollment.badge_token}`}
                          size={190}
                        />
                        <p className="text-xs font-bold">
                          {enrollment.full_name}
                        </p>
                        <p className="text-xs text-blue-200">
                          በበር ላይ ለአስተባባሪው ያሳዩ (Screenshot ማድረግ ይችላሉ — ለሁሉም ኮርሶች የሚያገለግል ቋሚ QR ነው)
                        </p>
                      </div>
                    )}

                    {/* Attendance Summary */}
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2">
                        <p className="text-xs text-emerald-700 font-semibold flex items-center justify-center gap-0.5">
                          <CheckCircle2 className="w-3 h-3" /> በሰዓቱ
                        </p>
                        <p className="text-base font-extrabold text-emerald-800">
                          {present}
                        </p>
                      </div>
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-2">
                        <p className="text-xs text-amber-700 font-semibold flex items-center justify-center gap-0.5">
                          <Clock className="w-3 h-3" /> ዘግይቷል
                        </p>
                        <p className="text-base font-extrabold text-amber-800">
                          {late}
                        </p>
                      </div>
                      <div className="bg-red-50 border border-red-200 rounded-xl p-2">
                        <p className="text-xs text-red-700 font-semibold flex items-center justify-center gap-0.5">
                          <XCircle className="w-3 h-3" /> ቀርቷል
                        </p>
                        <p className="text-base font-extrabold text-red-800">
                          {absent}
                        </p>
                      </div>
                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-2">
                        <p className="text-xs text-gibi-blue font-semibold">
                          ክትትል %
                        </p>
                        <p className="text-base font-extrabold text-gibi-navy">
                          {pct}%
                        </p>
                      </div>
                    </div>

                    {/* Grade & Rank Card */}
                    {enrollment.gradeSummary && (
                      <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-white p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-extrabold text-slate-900">
                              📊 የውጤት እና ደረጃ መግለጫ
                            </p>
                            <p className="text-xs text-slate-600">
                              ጠቅላላ:{" "}
                              <span className="font-bold text-slate-900">
                                {enrollment.gradeSummary.totalScore} /{" "}
                                {enrollment.gradeSummary.totalMax}
                              </span>{" "}
                              ({enrollment.gradeSummary.percentage}%)
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="px-2.5 py-1 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 text-xs font-extrabold">
                              🏆 ደረጃ: {enrollment.gradeSummary.rank}ኛ /{" "}
                              {enrollment.gradeSummary.totalStudents}
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-xl text-xs font-extrabold ${
                                enrollment.gradeSummary.passed
                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                                  : "bg-rose-100 text-rose-800 border border-rose-200"
                              }`}
                            >
                              {enrollment.gradeSummary.letterGrade} ·{" "}
                              {enrollment.gradeSummary.passed
                                ? "አልፏል"
                                : "ወድቋል"}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {enrollment.gradeSummary.assessments.map((item, idx) => (
                            <div
                              key={idx}
                              className="rounded-xl bg-white border border-slate-200 px-2.5 py-1.5"
                            >
                              <p className="text-xs text-slate-500 truncate">
                                {item.title}
                              </p>
                              <p className="text-xs font-extrabold text-slate-900">
                                {item.score}{" "}
                                <span className="text-xs font-normal text-slate-400">
                                  / {item.maxScore}
                                </span>
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  )
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                    <p className="text-xs font-bold text-gibi-navy">
                      ለዚህ ኮርስ ለመመዝገብ መረጃዎን ያረጋግጡ፦
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        placeholder="ሙሉ ስም (ከነ አባት)..."
                        className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                      />
                      <input
                        type="tel"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="ስልክ ቁጥር (09...)..."
                        className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleEnroll(c.id)}
                      disabled={enrollingCourseId === c.id}
                      className="w-full py-2.5 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue transition disabled:opacity-50"
                    >
                      {enrollingCourseId === c.id
                        ? "በመመዝገብ ላይ..."
                        : "በዚህ ኮርስ ተመዝገብ (Enroll & Get QR)"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
