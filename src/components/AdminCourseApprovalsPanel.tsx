"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Search, Send, UserCheck, UserX } from "lucide-react";

interface ApprovalStudent {
  id: number;
  full_name: string;
  phone_number: string;
  telegram_id: string | null;
  telegram_username: string | null;
  approval_status: string;
  enrolled_at: string;
}

interface AdminCourseApprovalsPanelProps {
  courseId: number;
  courseTitle: string;
  authHeaders: Record<string, string>;
  onUpdated?: () => void;
}

export default function AdminCourseApprovalsPanel({
  courseId,
  courseTitle,
  authHeaders,
  onUpdated,
}: AdminCourseApprovalsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<ApprovalStudent[]>([]);
  const [approved, setApproved] = useState<ApprovalStudent[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Polite removal modal/inline state
  const [removingStudent, setRemovingStudent] =
    useState<ApprovalStudent | null>(null);
  const [removeMessage, setRemoveMessage] = useState("");

  const fetchApprovals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/courses/approvals?courseId=${courseId}`,
        { headers: authHeaders }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load approvals");
      setPending(data.pending || []);
      setApproved(data.approved || []);
      setRequireApproval(Boolean(data.course?.require_approval));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load approvals");
    } finally {
      setLoading(false);
    }
  }, [courseId, authHeaders]);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals]);

  const handleApprove = async (student: ApprovalStudent) => {
    setBusyId(student.id);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/approvals", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          enrollmentId: student.id,
          action: "approve",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to approve");
      setStatusMsg(`✅ ${student.full_name} ጸድቋል እና የTelegram መልዕክት ተልኳል።`);
      await fetchApprovals();
      onUpdated?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to approve");
    } finally {
      setBusyId(null);
    }
  };

  const openRemoveDialog = (student: ApprovalStudent) => {
    setRemovingStudent(student);
    setRemoveMessage(
      `ሰላም ${student.full_name}፤\n\n"${courseTitle}" 2ኛ ዙር (Advanced) ኮርስ ስለሆነ እና ከዚህ ቀደም 1ኛ ዙርን ላጠናቀቁ የተዘጋጀ በመሆኑ ምዝገባዎ ከዚህ ኮርስ ተሰርዟል።\n\nለእርስዎ የሚስማማ የ1ኛ ዙር መንፈሳዊ ኮርስ እየተዘጋጀ ስለሆነ ሲጀመር እናሳውቅዎታለን። ስለተረዱን እናመሰግናለን!`
    );
  };

  const handleConfirmRemove = async () => {
    if (!removingStudent) return;
    setBusyId(removingStudent.id);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/approvals", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          enrollmentId: removingStudent.id,
          action: "remove_with_message",
          message: removeMessage.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove");
      setStatusMsg(
        `👋 ${removingStudent.full_name} በትህትና መልዕክት ተልኮለት ከኮርሱ ወጥቷል።`
      );
      setRemovingStudent(null);
      await fetchApprovals();
      onUpdated?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to remove");
    } finally {
      setBusyId(null);
    }
  };

  const filteredApproved = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return approved;
    return approved.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.phone_number.toLowerCase().includes(q)
    );
  }, [approved, searchQuery]);

  return (
    <div className="mt-4 rounded-2xl border border-violet-200 bg-violet-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-violet-700" />
            የምዝገባ ማጽደቂያ እና በትህትና ማሰናበቻ — {courseTitle}
          </h4>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {requireApproval
              ? "🔒 ይህ ኮርስ የአስተባባሪ ፈቃድ (Approval) ይጠይቃል።"
              : "🔓 ይህ ኮርስ በቀጥታ ምዝገባ ክፍት ነው።"}
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900">
            ⏳ በመጠባበቅ ላይ: {pending.length}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900">
            ✅ የጸደቁ: {approved.length}
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-medium">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700 font-medium">
          {statusMsg}
        </div>
      )}

      {/* Polite Remove Composer */}
      {removingStudent && (
        <div className="rounded-2xl border border-rose-300 bg-white p-3.5 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold text-rose-900">
              👋 ለ {removingStudent.full_name} የሚላክ የትህትና መልዕክት
            </p>
            <button
              type="button"
              onClick={() => setRemovingStudent(null)}
              className="text-xs text-slate-500 hover:text-slate-800 font-bold"
            >
              ዝጋ
            </button>
          </div>
          <textarea
            rows={5}
            value={removeMessage}
            onChange={(e) => setRemoveMessage(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyId === removingStudent.id}
              onClick={handleConfirmRemove}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {busyId === removingStudent.id
                ? "በመላክ ላይ..."
                : "መልዕክቱን ላክ እና ከኮርሱ አውጣ"}
            </button>
            <button
              type="button"
              onClick={() => setRemovingStudent(null)}
              className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
            >
              ተው
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-slate-500 text-center py-3">በመጫን ላይ...</p>
      ) : (
        <div className="space-y-4">
          {/* Pending Section */}
          <div className="space-y-1.5">
            <h5 className="text-xs font-extrabold text-amber-900">
              ⏳ ለማጽደቅ የሚጠባበቁ ({pending.length})
            </h5>
            {pending.length === 0 ? (
              <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl p-3 text-center">
                ምንም በመጠባበቅ ላይ ያለ ምዝገባ የለም።
              </p>
            ) : (
              pending.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">{s.full_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.phone_number}
                      {s.telegram_username ? ` · @${s.telegram_username}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => handleApprove(s)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      አጽድቅ
                    </button>
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => openRemoveDialog(s)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold hover:bg-rose-100 disabled:opacity-50"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      በትህትና አሰናብት
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Approved Section (for removing unauthorized early registrants) */}
          <div className="space-y-2 pt-2 border-t border-violet-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="text-xs font-extrabold text-slate-800">
                ✅ የጸደቁ ተማሪዎች ({approved.length})
              </h5>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="ተማሪ ፈልግ..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs w-44"
                />
              </div>
            </div>

            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {filteredApproved.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">{s.full_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.phone_number}
                      {s.telegram_username ? ` · @${s.telegram_username}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === s.id}
                    onClick={() => openRemoveDialog(s)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold hover:bg-rose-100 disabled:opacity-50"
                  >
                    <UserX className="w-3 h-3" />
                    በትህትና አሰናብት
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
