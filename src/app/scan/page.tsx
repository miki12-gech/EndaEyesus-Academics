"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import jsQR from "jsqr";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  CloudUpload,
  Download,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from "lucide-react";
import { playScanFeedback } from "@/lib/scanSound";

interface CachedCourse {
  id: number;
  title: string;
  class_time: string;
  grace_minutes: number;
}

interface CachedStudent {
  enrollment_id: number;
  full_name: string;
  phone_number: string;
  telegram_id: string;
  badge_token: string;
  known_tokens: string[];
}

interface OfflineBundle {
  downloadedAt: string;
  course: CachedCourse;
  students: CachedStudent[];
}

interface QueuedScan {
  id: string;
  enrollmentId: number;
  fullName: string;
  badgeToken: string;
  scannedAtIso: string;
  sessionDate: string;
  status: "present" | "late";
}

function getEthiopiaNowLocal() {
  const ethMs = Date.now() + 3 * 60 * 60 * 1000;
  const d = new Date(ethMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    minutesOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function parseClassTimeMin(classTime: string): number {
  const parts = String(classTime || "17:30").split(":");
  const h = Number(parts[0] ?? 17);
  const m = Number(parts[1] ?? 30);
  if (Number.isNaN(h) || Number.isNaN(m)) return 17 * 60 + 30;
  return h * 60 + m;
}

export default function OfflineScannerPage() {
  const [courseId, setCourseId] = useState<number>(0);
  const [token, setToken] = useState<string>("");
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [bundle, setBundle] = useState<OfflineBundle | null>(null);
  const [queue, setQueue] = useState<QueuedScan[]>([]);
  const [downloading, setDownloading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [cameraActive, setCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({
    code: "",
    time: 0,
  });

  // Register Service Worker & restore params
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw-scan.js").catch(() => {});
    }

    const updateOnline = () => setIsOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const params = new URLSearchParams(window.location.search);
    const qCid = Number(params.get("courseId") || 0);
    const qToken = params.get("token") || "";

    let activeCid = qCid;
    let activeToken = qToken;

    if (qCid && qToken) {
      localStorage.setItem(
        "eegg_offline_last_auth",
        JSON.stringify({ courseId: qCid, token: qToken })
      );
    } else {
      try {
        const saved = JSON.parse(
          localStorage.getItem("eegg_offline_last_auth") || "{}"
        );
        if (saved.courseId && saved.token) {
          activeCid = Number(saved.courseId);
          activeToken = String(saved.token);
        }
      } catch {
        // ignore
      }
    }

    setCourseId(activeCid);
    setToken(activeToken);

    if (activeCid) {
      try {
        const cachedBundle = localStorage.getItem(
          `eegg_offline_bundle_${activeCid}`
        );
        if (cachedBundle) setBundle(JSON.parse(cachedBundle));
      } catch {
        // ignore
      }
      try {
        const cachedQueue = localStorage.getItem(
          `eegg_offline_queue_${activeCid}`
        );
        if (cachedQueue) setQueue(JSON.parse(cachedQueue));
      } catch {
        // ignore
      }
    }

    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  const tokenToStudent = useMemo(() => {
    const map = new Map<string, CachedStudent>();
    if (!bundle) return map;
    for (const s of bundle.students) {
      if (s.badge_token) map.set(s.badge_token, s);
      if (Array.isArray(s.known_tokens)) {
        for (const kt of s.known_tokens) {
          if (kt) map.set(kt, s);
        }
      }
    }
    return map;
  }, [bundle]);

  const saveQueue = useCallback(
    (next: QueuedScan[]) => {
      setQueue(next);
      if (courseId) {
        localStorage.setItem(
          `eegg_offline_queue_${courseId}`,
          JSON.stringify(next)
        );
      }
    },
    [courseId]
  );

  const handleDownloadBundle = useCallback(async () => {
    if (!courseId || !token) return;
    setDownloading(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/scan-offline?courseId=${courseId}&token=${encodeURIComponent(token)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ማውረድ አልተቻለም።");
      const nextBundle: OfflineBundle = {
        downloadedAt: data.downloadedAt,
        course: data.course,
        students: data.students || [],
      };
      setBundle(nextBundle);
      localStorage.setItem(
        `eegg_offline_bundle_${courseId}`,
        JSON.stringify(nextBundle)
      );
      setStatusMsg({
        ok: true,
        text: `✅ ${nextBundle.students.length} ተማሪዎች ለOffline ስካን ተቀምጠዋል!`,
      });
    } catch (e: unknown) {
      setStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : "ማውረድ አልተቻለም።",
      });
    } finally {
      setDownloading(false);
    }
  }, [courseId, token]);

  const recordStudentScan = useCallback(
    (student: CachedStudent, usedToken: string) => {
      if (!bundle) return;
      const { dateStr, minutesOfDay } = getEthiopiaNowLocal();
      const classMin = parseClassTimeMin(bundle.course.class_time);
      const graceMin = Number(bundle.course.grace_minutes ?? 15);
      const status: "present" | "late" =
        minutesOfDay <= classMin + graceMin ? "present" : "late";

      const alreadyQueued = queue.some(
        (q) =>
          q.enrollmentId === student.enrollment_id && q.sessionDate === dateStr
      );
      if (alreadyQueued) {
        playScanFeedback("present");
        setStatusMsg({
          ok: true,
          text: `ℹ️ ${student.full_name} ቀድሞ በዛሬው Offline ዝርዝር ተይዟል።`,
        });
        return;
      }

      const entry: QueuedScan = {
        id: `${student.enrollment_id}-${Date.now()}`,
        enrollmentId: student.enrollment_id,
        fullName: student.full_name,
        badgeToken: usedToken,
        scannedAtIso: new Date().toISOString(),
        sessionDate: dateStr,
        status,
      };
      saveQueue([entry, ...queue]);
      playScanFeedback(status);
      setStatusMsg({
        ok: true,
        text:
          status === "present"
            ? `✅ ${student.full_name} — በሰዓቱ (Offline ተመዝግቧል)`
            : `⏰ ${student.full_name} — ዘግይቷል (Offline ተመዝግቧል)`,
      });
    },
    [bundle, queue, saveQueue]
  );

  const handleQrDecoded = useCallback(
    (rawText: string) => {
      const clean = rawText.replace(/^EEGG-BADGE:/, "").trim();
      const now = Date.now();
      if (
        lastScanRef.current.code === clean &&
        now - lastScanRef.current.time < 2500
      ) {
        return;
      }
      lastScanRef.current = { code: clean, time: now };

      const student = tokenToStudent.get(clean);
      if (!student) {
        playScanFeedback("error");
        setStatusMsg({
          ok: false,
          text: "❌ ይህ የQR መታወቂያ በዚህ ኮርስ ዝርዝር ውስጥ አልተገኘም!",
        });
        return;
      }
      recordStudentScan(student, clean);
    },
    [tokenToStudent, recordStudentScan]
  );

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraActive(true);

      setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute("playsinline", "true");
        void video.play();

        const tick = () => {
          if (!videoRef.current || !canvasRef.current || !streamRef.current)
            return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext("2d");
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code && code.data) {
                handleQrDecoded(code.data);
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }, 100);
    } catch {
      setStatusMsg({
        ok: false,
        text: "❌ ካሜራ መክፈት አልተቻለም። የካሜራ ፈቃድ (Permission) ይስጡ።",
      });
    }
  }, [handleQrDecoded]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleSyncQueue = async () => {
    if (!courseId || !token || queue.length === 0) return;
    setSyncing(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/scan-offline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          token,
          scans: queue.map((q) => ({
            enrollmentId: q.enrollmentId,
            badgeToken: q.badgeToken,
            scannedAtIso: q.scannedAtIso,
            sessionDate: q.sessionDate,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync አልተሳካም");
      saveQueue([]);
      setStatusMsg({
        ok: true,
        text: `☁️ ተልኳል! ${data.synced} አዲስ ተመዝግቧል (${data.skipped} ቀድሞ ነበር)።`,
      });
    } catch (e: unknown) {
      setStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : "Sync አልተሳካም።",
      });
    } finally {
      setSyncing(false);
    }
  };

  const filteredStudents = useMemo(() => {
    if (!bundle) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bundle.students;
    return bundle.students.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.phone_number.toLowerCase().includes(q)
    );
  }, [bundle, searchQuery]);

  if (!courseId || !token) {
    return (
      <main className="max-w-md mx-auto p-4 mt-8">
        <div className="bg-white rounded-3xl border border-slate-200 p-6 text-center space-y-2 shadow-sm">
          <h1 className="text-base font-extrabold text-slate-900">
            የOffline QR ስካነር
          </h1>
          <p className="text-xs text-slate-600">
            ይህን ገጽ ለመጠቀም ከአድሚን የተላከውን ትክክለኛ የOffline ስካነር ሊንክ ይክፈቱ።
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-lg mx-auto p-4 space-y-4 pb-16">
      {/* Top Status Card */}
      <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-extrabold text-gibi-navy">
              📷 Offline QR ስካነር
            </h1>
            <p className="text-xs text-slate-600">
              {bundle ? bundle.course.title : `Course #${courseId}`}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
              isOnline
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-amber-50 text-amber-800 border border-amber-200"
            }`}
          >
            {isOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5" /> Online
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5" /> Offline Mode
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={downloading || !isOnline}
            onClick={handleDownloadBundle}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-gibi-navy text-white text-xs font-bold hover:bg-gibi-blue disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading
              ? "በማውረድ ላይ..."
              : bundle
                ? `ዝርዝር አድስ (${bundle.students.length})`
                : "ዝርዝር አውርድ (Cache)"}
          </button>

          <button
            type="button"
            disabled={syncing || !isOnline || queue.length === 0}
            onClick={handleSyncQueue}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            {syncing ? "በመላክ ላይ..." : `ወደ ሰርቨር ላክ (${queue.length})`}
          </button>
        </div>

        {bundle && (
          <p className="text-[11px] text-slate-500">
            በስልኩ የተቀመጡ ተማሪዎች: <b>{bundle.students.length}</b> · የክፍል ሰዓት:{" "}
            <b>{bundle.course.class_time}</b> (ይህን ገጽ ወደ Home Screen Add ያድርጉ)
          </p>
        )}
      </div>

      {statusMsg && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-bold border ${
            statusMsg.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Camera Scanner */}
      {bundle && (
        <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">
              የስልክ ካሜራ QR ስካን
            </span>
            <button
              type="button"
              onClick={cameraActive ? stopCamera : startCamera}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold ${
                cameraActive
                  ? "bg-rose-600 text-white"
                  : "bg-emerald-600 text-white"
              }`}
            >
              {cameraActive ? (
                <>
                  <CameraOff className="w-4 h-4" /> ካሜራ ዝጋ
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" /> ካሜራ ክፈት
                </>
              )}
            </button>
          </div>

          {cameraActive && (
            <div className="relative overflow-hidden rounded-2xl bg-black aspect-square max-h-[320px] mx-auto">
              <video
                ref={videoRef}
                className="w-full h-full object-cover"
                muted
                playsInline
              />
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}
        </div>
      )}

      {/* Queued Offline Scans */}
      {queue.length > 0 && (
        <div className="bg-amber-50/70 rounded-3xl border border-amber-200 p-4 space-y-2">
          <h2 className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            ለመላክ የተዘጋጁ Offline ስካኖች ({queue.length})
          </h2>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {queue.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between bg-white rounded-xl px-3 py-1.5 text-xs border border-amber-100"
              >
                <span className="font-bold text-slate-800">{q.fullName}</span>
                <span
                  className={`font-bold ${
                    q.status === "present"
                      ? "text-emerald-700"
                      : "text-amber-700"
                  }`}
                >
                  {q.status === "present" ? "✅ በሰዓቱ" : "⏰ ዘግይቷል"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manual Tap Fallback */}
      {bundle && (
        <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-sm space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="ስልክ ከጠፋ በስም ፈልገው ይመዝግቡ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {filteredStudents.map((s) => (
              <div
                key={s.enrollment_id}
                className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-bold text-slate-900">{s.full_name}</p>
                  <p className="text-[10px] text-slate-500">{s.phone_number}</p>
                </div>
                <button
                  type="button"
                  onClick={() => recordStudentScan(s, s.badge_token)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold hover:bg-emerald-100"
                >
                  <CheckCircle2 className="w-3 h-3" /> መዝግብ
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
