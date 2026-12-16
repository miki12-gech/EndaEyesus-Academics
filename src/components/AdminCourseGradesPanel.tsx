"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Award,
  Bell,
  Download,
  Edit3,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  CourseAssessment,
  GradedStudentRow,
  computeLetterGrade,
  roundScore,
} from "@/lib/courseGrading";

interface AdminCourseGradesPanelProps {
  courseId: number;
  courseTitle: string;
  authHeaders: Record<string, string>;
}

export default function AdminCourseGradesPanel({
  courseId,
  courseTitle,
  authHeaders,
}: AdminCourseGradesPanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [assessments, setAssessments] = useState<CourseAssessment[]>([]);
  const [gradedRoster, setGradedRoster] = useState<GradedStudentRow[]>([]);
  const [heldDaysCount, setHeldDaysCount] = useState(0);
  const [totalMax, setTotalMax] = useState(0);

  const [sortBy, setSortBy] = useState<"rank" | "name" | "lowest">("rank");
  const [searchQuery, setSearchQuery] = useState("");

  // Add assessment form
  const [newTitle, setNewTitle] = useState("");
  const [newMaxScore, setNewMaxScore] = useState("15");
  const [newIsAttendance, setNewIsAttendance] = useState(false);
  const [savingAssessment, setSavingAssessment] = useState(false);

  // Edit assessment
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editMaxScore, setEditMaxScore] = useState("");
  const [editIsAttendance, setEditIsAttendance] = useState(false);

  // Draft scores: key = `${enrollment_id}:${assessment_id}` -> string
  const [draftScores, setDraftScores] = useState<Record<string, string>>({});
  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(new Set());
  const [savingScores, setSavingScores] = useState(false);
  const [notifying, setNotifying] = useState(false);

  const fetchGrades = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/courses/grades?courseId=${courseId}&sort=${sortBy}`,
        { headers: authHeaders }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load grades");

      setAssessments(data.assessments || []);
      setGradedRoster(data.gradedRoster || []);
      setHeldDaysCount(Number(data.heldDaysCount || 0));
      setTotalMax(Number(data.totalMax || 0));

      const initialDrafts: Record<string, string> = {};
      for (const row of data.gradedRoster || []) {
        for (const a of data.assessments || []) {
          const key = `${row.enrollment_id}:${a.id}`;
          initialDrafts[key] = String(row.scores?.[a.id] ?? 0);
        }
      }
      setDraftScores(initialDrafts);
      setDirtyKeys(new Set());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Error loading grades");
    } finally {
      setLoading(false);
    }
  }, [courseId, sortBy, authHeaders]);

  useEffect(() => {
    fetchGrades();
  }, [fetchGrades]);

  const handleAddAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxVal = Number(newMaxScore);
    if (!newTitle.trim() || Number.isNaN(maxVal) || maxVal <= 0) return;

    setSavingAssessment(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_assessment",
          courseId,
          title: newTitle.trim(),
          maxScore: maxVal,
          isAttendance: newIsAttendance,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add assessment");
      setNewTitle("");
      setNewMaxScore("15");
      setNewIsAttendance(false);
      setStatusMsg("አዲስ የምዘና አይነት ተጨምሯል።");
      await fetchGrades();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to add assessment");
    } finally {
      setSavingAssessment(false);
    }
  };

  const handleAddDefaultTemplate = async () => {
    setSavingAssessment(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_default_template",
          courseId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to apply template");
      setStatusMsg("መደበኛ የምዘና አብነት (10+15+15+60 = 100) ተጨምሯል።");
      await fetchGrades();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to apply template");
    } finally {
      setSavingAssessment(false);
    }
  };

  const handleStartEdit = (a: CourseAssessment) => {
    setEditingId(a.id);
    setEditTitle(a.title);
    setEditMaxScore(String(a.max_score));
    setEditIsAttendance(a.is_attendance);
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const maxVal = Number(editMaxScore);
    if (!editTitle.trim() || Number.isNaN(maxVal) || maxVal <= 0) return;

    setSavingAssessment(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_assessment",
          assessmentId: editingId,
          title: editTitle.trim(),
          maxScore: maxVal,
          isAttendance: editIsAttendance,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update");
      setEditingId(null);
      setStatusMsg("የምዘናው መረጃ ተስተካክሏል።");
      await fetchGrades();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to update");
    } finally {
      setSavingAssessment(false);
    }
  };

  const handleDeleteAssessment = async (a: CourseAssessment) => {
    if (
      !window.confirm(
        `"${a.title}" እና የተመዘገቡ ውጤቶቹ ይጥፉ?`
      )
    ) {
      return;
    }
    setSavingAssessment(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_assessment",
          assessmentId: a.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete");
      setStatusMsg("ምዘናው ተሰርዟል።");
      await fetchGrades();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setSavingAssessment(false);
    }
  };

  const handleScoreChange = (
    enrollmentId: number,
    assessmentId: number,
    value: string
  ) => {
    const key = `${enrollmentId}:${assessmentId}`;
    setDraftScores((prev) => ({ ...prev, [key]: value }));
    setDirtyKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const handleSaveScores = async () => {
    if (dirtyKeys.size === 0) return;
    setSavingScores(true);
    setError(null);
    setStatusMsg(null);
    try {
      const payloadScores: Array<{
        enrollmentId: number;
        assessmentId: number;
        score: number;
      }> = [];

      for (const key of dirtyKeys) {
        const [eStr, aStr] = key.split(":");
        const enrollmentId = Number(eStr);
        const assessmentId = Number(aStr);
        const raw = Number(draftScores[key] ?? 0);
        if (!Number.isNaN(raw)) {
          payloadScores.push({ enrollmentId, assessmentId, score: raw });
        }
      }

      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_scores",
          courseId,
          scores: payloadScores,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save scores");
      setStatusMsg(`${data.saved || payloadScores.length} ውጤቶች በተሳካ ሁኔታ ተቀምጠዋል።`);
      await fetchGrades();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to save scores");
    } finally {
      setSavingScores(false);
    }
  };

  const handleExport = async (format: "csv" | "report") => {
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/courses/grades?courseId=${courseId}&format=${format}&sort=${sortBy}`,
        { headers: authHeaders }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (format === "csv") {
        const a = document.createElement("a");
        a.href = url;
        a.download = `course-${courseId}-grades.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        window.open(url, "_blank");
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleNotifyGrades = async () => {
    if (
      !window.confirm(
        `ለሁሉም የ"${courseTitle}" ተማሪዎች ውጤታቸውን እና ደረጃቸውን በTelegram DM ይላክ?`
      )
    ) {
      return;
    }
    setNotifying(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/courses/grades", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "notify_grades",
          courseId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send notifications");
      setStatusMsg(
        `የውጤት መልዕክት ተልኳል: ${data.sent} ተሳክቷል፣ ${data.failed} አልተላከም።`
      );
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to notify");
    } finally {
      setNotifying(false);
    }
  };

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return gradedRoster;
    return gradedRoster.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        r.phone_number.toLowerCase().includes(q)
    );
  }, [gradedRoster, searchQuery]);

  const computeLiveTotals = (row: GradedStudentRow) => {
    let total = 0;
    for (const a of assessments) {
      const key = `${row.enrollment_id}:${a.id}`;
      const raw = Number(draftScores[key] ?? row.scores[a.id] ?? 0);
      const safe = Number.isNaN(raw)
        ? 0
        : Math.min(a.max_score, Math.max(0, raw));
      total += safe;
    }
    const totalScore = roundScore(total);
    const pct = totalMax > 0 ? roundScore((totalScore / totalMax) * 100) : 0;
    const letter = computeLetterGrade(pct);
    const passed = pct >= 50;
    return { totalScore, pct, letter, passed };
  };

  return (
    <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/40 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Award className="w-4 h-4 text-amber-600" />
            የውጤት እና ደረጃ መዝገብ — {courseTitle}
          </h4>
          <p className="text-[11px] text-slate-600">
            የተካሄዱ ቀናት: {heldDaysCount} · ጠቅላላ ነጥብ (Total Max):{" "}
            <span className="font-bold text-slate-900">{totalMax}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleExport("report")}
            disabled={assessments.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            ፕሪንት (PDF)
          </button>
          <button
            type="button"
            onClick={() => handleExport("csv")}
            disabled={assessments.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={handleNotifyGrades}
            disabled={notifying || assessments.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50"
          >
            <Bell className="w-3.5 h-3.5" />
            {notifying ? "በመላክ ላይ..." : "ውጤት በTelegram ላክ"}
          </button>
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

      {/* Assessment Builder */}
      <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-800">
            የምዘና አይነቶች ({assessments.length})
          </span>
          {assessments.length === 0 && (
            <button
              type="button"
              onClick={handleAddDefaultTemplate}
              disabled={savingAssessment}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold hover:bg-amber-200 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              መደበኛ አብነት (10+15+15+60) ጨምር
            </button>
          )}
        </div>

        {assessments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {assessments.map((a) =>
              editingId === a.id ? (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-1.5 text-xs"
                >
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="px-2 py-1 rounded border border-slate-300 bg-white w-36 text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    value={editMaxScore}
                    onChange={(e) => setEditMaxScore(e.target.value)}
                    className="px-2 py-1 rounded border border-slate-300 bg-white w-16 text-xs"
                  />
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                    <input
                      type="checkbox"
                      checked={editIsAttendance}
                      onChange={(e) => setEditIsAttendance(e.target.checked)}
                    />
                    Auto QR
                  </label>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    disabled={savingAssessment}
                    className="px-2 py-1 rounded bg-emerald-600 text-white font-bold"
                  >
                    አስቀምጥ
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="p-1 text-slate-500 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div
                  key={a.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
                >
                  <span className="font-bold text-slate-800">{a.title}</span>
                  <span className="text-slate-500">({a.max_score})</span>
                  {a.is_attendance && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                      Auto QR
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleStartEdit(a)}
                    className="text-slate-400 hover:text-slate-700"
                    title="አስተካክል"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteAssessment(a)}
                    className="text-rose-400 hover:text-rose-600"
                    title="አጥፋ"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )
            )}
          </div>
        )}

        <form
          onSubmit={handleAddAssessment}
          className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100"
        >
          <input
            type="text"
            placeholder="የምዘና ስም (ለምሳሌ: Quiz 1)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
          <input
            type="number"
            min={1}
            step="0.5"
            placeholder="ከስንት"
            value={newMaxScore}
            onChange={(e) => setNewMaxScore(e.target.value)}
            className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
          <label className="inline-flex items-center gap-1 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={newIsAttendance}
              onChange={(e) => setNewIsAttendance(e.target.checked)}
            />
            ከQR ክትትል በራስ-ሰር
          </label>
          <button
            type="submit"
            disabled={savingAssessment || !newTitle.trim()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            ጨምር
          </button>
        </form>
      </div>

      {/* Controls & Save Bar */}
      {assessments.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="ተማሪ ፈልግ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs w-44"
            />
            <select
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as "rank" | "name" | "lowest")
              }
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium"
            >
              <option value="rank">ቅደም ተከተል: በደረጃ (Rank)</option>
              <option value="name">ቅደም ተከተል: በስም (A-Z)</option>
              <option value="lowest">ቅደም ተከተል: ዝቅተኛ ውጤት</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleSaveScores}
            disabled={savingScores || dirtyKeys.size === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {savingScores
              ? "በማስቀመጥ ላይ..."
              : `ውጤቶችን አስቀምጥ${dirtyKeys.size > 0 ? ` (${dirtyKeys.size})` : ""}`}
          </button>
        </div>
      )}

      {/* Roster Table */}
      {loading ? (
        <p className="text-xs text-slate-500 py-4 text-center">
          የውጤት መዝገብ በመጫን ላይ...
        </p>
      ) : assessments.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">
          ውጤት ለማስገባት መጀመሪያ ከላይ የምዘና አይነት ይጨምሩ ወይም &ldquo;መደበኛ አብነት&rdquo; ይጠቀሙ።
        </p>
      ) : filteredRoster.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">
          ምንም ተማሪ አልተገኘም።
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2 px-2.5 font-bold">ደረጃ</th>
                <th className="py-2 px-2.5 font-bold min-w-[140px]">ተማሪ</th>
                {assessments.map((a) => (
                  <th
                    key={a.id}
                    className="py-2 px-2 font-bold text-center min-w-[85px]"
                  >
                    <div>{a.title}</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      /{a.max_score}
                      {a.is_attendance ? " · Auto" : ""}
                    </div>
                  </th>
                ))}
                <th className="py-2 px-2.5 font-bold text-right">ድምር</th>
                <th className="py-2 px-2.5 font-bold text-right">%</th>
                <th className="py-2 px-2.5 font-bold text-center">ግሬድ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRoster.map((row) => {
                const live = computeLiveTotals(row);
                return (
                  <tr key={row.enrollment_id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-2.5 font-extrabold text-slate-800 whitespace-nowrap">
                      {row.rank === 1
                        ? "🏆 1ኛ"
                        : row.rank === 2
                          ? "🥈 2ኛ"
                          : row.rank === 3
                            ? "🥉 3ኛ"
                            : `${row.rank}ኛ`}
                    </td>
                    <td className="py-2 px-2.5">
                      <div className="font-bold text-slate-900">
                        {row.full_name}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {row.phone_number}
                      </div>
                    </td>
                    {assessments.map((a) => {
                      const key = `${row.enrollment_id}:${a.id}`;
                      const isDirty = dirtyKeys.has(key);
                      return (
                        <td key={a.id} className="py-1.5 px-1.5 text-center">
                          <input
                            type="number"
                            min={0}
                            max={a.max_score}
                            step="0.5"
                            value={draftScores[key] ?? "0"}
                            onChange={(e) =>
                              handleScoreChange(
                                row.enrollment_id,
                                a.id,
                                e.target.value
                              )
                            }
                            className={`w-16 px-1.5 py-1 rounded-lg border text-center text-xs font-semibold tabular-nums ${
                              isDirty
                                ? "border-amber-400 bg-amber-50"
                                : "border-slate-200 bg-white"
                            }`}
                          />
                        </td>
                      );
                    })}
                    <td className="py-2 px-2.5 text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                      {live.totalScore} / {totalMax}
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold text-slate-700 whitespace-nowrap tabular-nums">
                      {live.pct}%
                    </td>
                    <td className="py-2 px-2.5 text-center whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                          live.passed
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {live.letter}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
