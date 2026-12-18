"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Plus, Shield, Trash2, Users } from "lucide-react";
import type { CourseStaffRole } from "@/lib/courseAccess";

interface StaffMember {
  id: number;
  course_id: number;
  telegram_username: string;
  telegram_id: string | null;
  role: CourseStaffRole;
  added_by: string | null;
  created_at: string;
}

interface AdminCourseStaffPanelProps {
  courseId: number;
  courseTitle: string;
  authHeaders: Record<string, string>;
}

const ROLE_LABELS: Record<CourseStaffRole, string> = {
  attendance: "📷 አቴንዳንስ ስካነር (Attendance)",
  grades: "📊 ውጤት መዝጋቢ (Grades)",
  approvals: "✅ ምዝገባ አጽዳቂ እና መልዕክት ላኪ (Approvals)",
  both: "⭐ ሁሉም (Coordinator)",
};

export default function AdminCourseStaffPanel({
  courseId,
  courseTitle,
  authHeaders,
}: AdminCourseStaffPanelProps) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [usernameInput, setUsernameInput] = useState("");
  const [roleInput, setRoleInput] = useState<CourseStaffRole>("attendance");
  const [saving, setSaving] = useState(false);

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/courses/staff?courseId=${courseId}`,
        { headers: authHeaders }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load staff");
      setStaff(data.staff || []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load staff");
    } finally {
      setLoading(false);
    }
  }, [courseId, authHeaders]);

  useEffect(() => {
    fetchStaff();
  }, [fetchStaff]);

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/staff", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          telegramUsername: usernameInput.trim(),
          role: roleInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add staff");
      setUsernameInput("");
      setStatusMsg(
        `@${data.member.telegram_username} እንደ ${ROLE_LABELS[roleInput]} ተመድቧል።`
      );
      await fetchStaff();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to add staff");
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (
    member: StaffMember,
    newRole: CourseStaffRole
  ) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/courses/staff", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          telegramUsername: member.telegram_username,
          role: newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update role");
      await fetchStaff();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to update role");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (member: StaffMember) => {
    if (
      !window.confirm(
        `@${member.telegram_username} ከ"${courseTitle}" አስተባባሪነት ይነሳ?`
      )
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/courses/staff?id=${member.id}`,
        { method: "DELETE", headers: authHeaders }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove staff");
      await fetchStaff();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to remove staff");
    } finally {
      setSaving(false);
    }
  };

  const handleCopyOfflineLink = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/admin/courses/offline-link?courseId=${courseId}`,
        { headers: authHeaders }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate link");
      const url = `${window.location.origin}/scan?courseId=${courseId}#token=${data.token}`;
      await navigator.clipboard.writeText(url);
      setStatusMsg(
        "📲 የስካነር ሊንኩ ተቀድቷል። ለ7 ቀናት ይሠራል። ለአቴንዳንስ አስተባባሪው ይላኩት — በWi-Fi አንዴ ከፍቶ ዝርዝሩን ካወረደ በኋላ ያለ ኢንተርኔት (Offline) ስካን ማድረግ ይችላል።"
      );
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to copy offline link");
    }
  };

  return (
    <div className="mt-4 rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-teal-700" />
            የኮርስ አስተባባሪዎች (Staff Delegation) — {courseTitle}
          </h4>
          <p className="text-sm text-slate-600 mt-0.5">
            በTelegram <span className="font-bold">@username</span> በመመደብ ለአቴንዳንስ ስካነር እና ለውጤት መዝጋቢ የተለያየ ፈቃድ ይስጡ። ስሙን ያረጋግጡ። ፖርታሉን ለመጀመሪያ ጊዜ ሲከፍት ፈቃዱ ከTelegram ID ጋር በቋሚነት ይያያዛል።
          </p>
        </div>
        <button
          type="button"
          onClick={handleCopyOfflineLink}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-teal-300 text-teal-800 text-xs font-bold hover:bg-teal-100"
        >
          <Copy className="w-3.5 h-3.5" />
          Offline ስካነር ሊንክ ቅዳ
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-medium">
          {error}
        </div>
      )}
      {statusMsg && (
        <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700 font-medium">
          {statusMsg}
        </div>
      )}

      <form
        onSubmit={handleAddStaff}
        className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2.5"
      >
        <input
          type="text"
          aria-label="የቴሌግራም ተጠቃሚ ስም"
          placeholder="@username (ለምሳሌ: abebe_k)"
          value={usernameInput}
          onChange={(e) => setUsernameInput(e.target.value)}
          className="flex-1 min-h-11 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
        />
        <select
          aria-label="የአስተባባሪው ፈቃድ"
          value={roleInput}
          onChange={(e) => setRoleInput(e.target.value as CourseStaffRole)}
          className="min-h-11 max-w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium bg-white"
        >
          <option value="attendance">📷 አቴንዳንስ ስካነር ብቻ</option>
          <option value="grades">📊 ውጤት መዝጋቢ ብቻ</option>
          <option value="approvals">✅ ምዝገባ አጽዳቂ እና መልዕክት ላኪ</option>
          <option value="both">⭐ ሁሉም (Scan + Grades + Approvals)</option>
        </select>
        <button
          type="submit"
          disabled={saving || !usernameInput.trim()}
          className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          መድብ
        </button>
      </form>

      {loading ? (
        <p className="text-xs text-slate-500 text-center py-2">በመጫን ላይ...</p>
      ) : staff.length === 0 ? (
        <p className="text-xs text-slate-500 text-center py-2">
          ለዚህ ኮርስ የተመደበ አስተባባሪ የለም።
        </p>
      ) : (
        <div className="space-y-1.5">
          {staff.map((m) => (
            <div
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                <Shield className="w-3.5 h-3.5 text-teal-600" />
                <span className="font-bold text-slate-900 break-all">
                  @{m.telegram_username}
                </span>
                {m.telegram_id ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-xs font-semibold">
                    መለያ · {m.telegram_id}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-xs">
                    የመጀመሪያ መግቢያ በመጠበቅ ላይ
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                <select
                  aria-label={`የ@${m.telegram_username} ፈቃድ`}
                  value={m.role}
                  disabled={saving}
                  onChange={(e) =>
                    handleRoleChange(m, e.target.value as CourseStaffRole)
                  }
                  className="min-h-11 min-w-0 max-w-full flex-1 px-2 py-1 rounded-lg border border-slate-200 text-sm font-medium bg-slate-50"
                >
                  <option value="attendance">📷 አቴንዳንስ ስካነር</option>
                  <option value="grades">📊 ውጤት መዝጋቢ</option>
                  <option value="approvals">✅ ምዝገባ አጽዳቂ &amp; መልዕክት</option>
                  <option value="both">⭐ ሁሉም</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleDelete(m)}
                  disabled={saving}
                  className="grid h-11 w-11 place-items-center text-rose-700 hover:text-rose-700"
                  title="አስተባባሪን አንሳ"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
