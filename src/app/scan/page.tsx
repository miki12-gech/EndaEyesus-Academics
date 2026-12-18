"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirmedIds, readQueue, updateQueue, type QueuedScan } from "@/lib/scanQueue";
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

import { evaluateOfflineCheckIn, getCheckInWindowBounds, type OfflineCourse } from "@/lib/courseTime";

interface CachedStudent {
  enrollment_id: number;
  full_name: string;
  phone_number: string;
  badge_token: string;
  known_tokens: string[];
}

interface OfflineBundle {
  downloadedAt: string;
  course: OfflineCourse;
  students: CachedStudent[];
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
      navigator.serviceWorker.register("/sw-scan.js").then(async () => {
        const registration = await navigator.serviceWorker.ready;
        // On the first visit the worker did not intercept the page's assets.
        const assets = performance.getEntriesByType("resource").map(entry => entry.name);
        registration.active?.postMessage({ type: "CACHE_SCAN_ASSETS", assets });
      }).catch(() => {
        setStatusMsg({ ok: false, text: "ገጹን ያለ ኢንተርኔት ለመክፈት ማዘጋጀት አልተቻለም።" });
      });
    }

    const updateOnline = () => setIsOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const params = new URLSearchParams(window.location.search);
    const qCid = Number(params.get("courseId") || 0);
    const qToken = new URLSearchParams(window.location.hash.slice(1)).get("token") || params.get("token") || "";

    let activeCid = qCid;
    let activeToken = qToken;

    if (qCid && qToken) {
      try {
        localStorage.setItem(
          "eegg_offline_last_auth",
          JSON.stringify({ courseId: qCid, token: qToken })
        );
        window.history.replaceState(null, "", `/scan?courseId=${qCid}`);
      } catch {
        setStatusMsg({ ok: false, text: "የስልኩን ማከማቻ ይፈትሹ።" });
      }
    } else {
      try {
        const saved = JSON.parse(
          localStorage.getItem("eegg_offline_last_auth") || "{}"
        );
        if (saved.courseId && saved.token && (!qCid || Number(saved.courseId) === qCid)) {
          activeCid = Number(saved.courseId);
          activeToken = String(saved.token);
        }
      } catch {
        // ignore
      }
    }

    setCourseId(activeCid);
    setToken(activeToken);

    if (activeCid && activeToken) {
      try {
        const cachedBundle = localStorage.getItem(
          `eegg_offline_bundle_${activeCid}`
        );
        if (cachedBundle) setBundle(JSON.parse(cachedBundle));
      } catch {
        // ignore
      }
      try {
        setQueue(readQueue(activeCid));
      } catch {
        setStatusMsg({ ok: false, text: "የተቀመጡ ስካኖችን ማንበብ አልተቻለም። የስልኩን ማከማቻ ይፈትሹ።" });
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

  const handleDownloadBundle = useCallback(async () => {
    if (!courseId || !token) return;
    setDownloading(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/scan-offline?courseId=${courseId}`,
        { headers: { "x-scanner-token": token } }
      );
      const data = await res.json();
      if (res.status === 403) throw new Error("አዲስ የስካነር ሊንክ ከአድሚኑ ይጠይቁ። የተቀመጡ ስካኖች አይጠፉም።");
      if (!res.ok) throw new Error(data.error || "ማውረድ አልተቻለም።");
      const nextBundle: OfflineBundle = {
        downloadedAt: data.downloadedAt,
        course: data.course,
        students: data.students || [],
      };
      localStorage.setItem(
        `eegg_offline_bundle_${courseId}`,
        JSON.stringify(nextBundle)
      );
      setBundle(nextBundle);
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
    (student: CachedStudent, usedToken: string, manual = false) => {
      if (!bundle) return;
      const scannedAtIso = new Date().toISOString();
      const check = evaluateOfflineCheckIn(bundle.course, scannedAtIso);
      if ("error" in check) {
        playScanFeedback("error");
        setStatusMsg({ ok: false, text: check.error || "ምዝገባው ዝግ ነው።" });
        return;
      }
      const { dateStr, status } = check;
      const entry: QueuedScan = {
        id: `${student.enrollment_id}-${Date.now()}`,
        enrollmentId: student.enrollment_id,
        fullName: student.full_name,
        badgeToken: usedToken,
        scannedAtIso,
        manual,
        sessionDate: dateStr,
        status,
      };
      let duplicate = false;
      try {
        setQueue(updateQueue(courseId, current => {
          duplicate = current.some(q => !q.timeError && q.enrollmentId === entry.enrollmentId && q.sessionDate === dateStr);
          return duplicate ? current : [entry, ...current];
        }));
      } catch {
        playScanFeedback("error");
        setStatusMsg({ ok: false, text: "ስካኑ አልተቀመጠም። የስልኩን ማከማቻ ይፈትሹና እንደገና ይሞክሩ።" });
        return;
      }
      if (duplicate) {
        setStatusMsg({ ok: true, text: `${student.full_name} ዛሬ ቀድሞ ተመዝግቧል።` });
        return;
      }
      playScanFeedback(status);
      setStatusMsg({
        ok: true,
        text:
          status === "present"
            ? `✅ ${student.full_name} — በሰዓቱ (Offline ተመዝግቧል)`
            : `⏰ ${student.full_name} — ዘግይቷል (Offline ተመዝግቧል)`,
      });
    },
    [bundle, courseId]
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

  const decodeRef = useRef(handleQrDecoded);
  useEffect(() => {
    decodeRef.current = handleQrDecoded;
  }, [handleQrDecoded]);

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
        if (!video || streamRef.current !== stream) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        video.srcObject = stream;
        video.setAttribute("playsinline", "true");
        void video.play().catch(() => {
          if (streamRef.current === stream) {
            stopCamera();
            setStatusMsg({ ok: false, text: "ካሜራው አልተከፈተም። እንደገና ይሞክሩ።" });
          }
        });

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
                decodeRef.current(code.data);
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
  }, [stopCamera]);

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
      const batchSize = 25;
      let synced = 0;
      let skipped = 0;
      let failed = 0;
      for (let i = 0; i < queue.length; i += batchSize) {
        const sent = queue.slice(i, i + batchSize);
        const res = await fetch("/api/scan-offline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courseId,
            token,
            scans: sent.map(({ id, enrollmentId, badgeToken, scannedAtIso, sessionDate, manual }) =>
              ({ id, enrollmentId, badgeToken, scannedAtIso, sessionDate, manual })),
          }),
        });
        const data = await res.json();
        if (res.status === 403) throw new Error("አዲስ የስካነር ሊንክ ለዚህ ኮርስ ከአድሚኑ ይጠይቁ። ስካኖቹ በስልኩ ተቀምጠዋል።");
        if (!res.ok) throw new Error(data.error || "መላክ አልተቻለም። ድጋሚ ይሞክሩ።");
        const ids = confirmedIds(sent, data);
        const sentIds = new Set(sent.map(item => item.id));
        setQueue(updateQueue(courseId, current => current
          .filter(item => !ids.has(item.id))
          .map(item => sentIds.has(item.id)
            ? { ...item, timeError: data.timeErrors?.[item.id] }
            : item)
        ));
        synced += data.synced;
        skipped += data.skipped;
        failed += data.failed;
      }
      setStatusMsg({
        ok: failed === 0,
        text: `${synced} ተመዝግበዋል። ${skipped} ቀድሞ ተመዝግበዋል።` +
          (failed ? ` ${failed} አልተላኩም። በስልኩ ተቀምጠዋል። ከታች ዝርዝሩን ይፈትሹ።` : ""),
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

  const bounds = bundle && getCheckInWindowBounds(
    bundle.course.class_time, bundle.course.early_minutes ?? 60,
    bundle.course.grace_minutes, bundle.course.duration_minutes ?? 90
  );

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
            <b>{bundle.course.class_time}</b>
            {bounds && (
              <span className="mt-1 block text-sm font-bold text-gibi-navy">
                የአቴንዳንስ ሰዓት · {bounds.openTimeEth} – {bounds.closeTimeEth}
              </span>
            )}
          </p>
        )}
      </div>

      {statusMsg && (
        <div role="status"
          className={`sticky top-2 z-10 rounded-2xl px-4 py-3 text-sm font-bold border ${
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
                <span className="font-bold text-slate-800">
                  {q.fullName} {q.manual && "· በእጅ"}
                  {q.timeError && <span className="block text-rose-800">{q.sessionDate} · {q.timeError}</span>}
                </span>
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
                  onClick={() => {
                    if (window.confirm(`${s.full_name} በክፍል ውስጥ መገኘቱን አረጋግጠው በእጅ ይመዝግቡ?`)) {
                      recordStudentScan(s, s.badge_token, true);
                    }
                  }}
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
