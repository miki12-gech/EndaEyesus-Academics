"use client";

import { useEffect, useRef, useState } from "react";
import { QrCode, X } from "lucide-react";
import QrCodeImage from "./QrCodeImage";

interface Badge {
  full_name: string;
  badge_token: string;
}

export default function StudentBadge({ initData, onCourses }: {
  initData: string;
  onCourses: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [badge, setBadge] = useState<Badge | null>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError("");
    setBadge(undefined);
    fetch("/api/courses?view=badge", {
      headers: { "x-telegram-init-data": initData },
      signal: controller.signal,
      cache: "no-store",
    }).then(async res => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (!controller.signal.aborted) setBadge(data.badge ?? null);
    }).catch(err => {
      if (!controller.signal.aborted) {
        setError(err.message || "መታወቂያውን ማምጣት አልተቻለም።");
      }
    });
    return () => controller.abort();
  }, [open, attempt, initData]);

  if (!initData) return null;
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        setOpen(true);
      }} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gibi-gold px-4 py-3 text-sm font-extrabold text-gibi-navy hover:bg-amber-300">
        <QrCode className="h-5 w-5" /> የQR መታወቂያዬን አሳይ
      </button>
      <dialog ref={dialog} aria-labelledby="badge-title" onClose={() => {
        setOpen(false);
        setBadge(undefined);
        setError("");
      }} className="w-[90vw] max-w-sm rounded-3xl p-5 text-center text-gibi-navy shadow-xl backdrop:bg-slate-950/60">
        <div className="flex items-center justify-between">
          <h2 id="badge-title" className="text-lg font-bold">የእኔ መታወቂያ</h2>
          <button type="button" aria-label="ዝጋ" className="grid h-11 w-11 place-items-center rounded-full bg-slate-100" onClick={() => dialog.current?.close()}>
            <X size={21} />
          </button>
        </div>
        <div className="py-5" role="status">
          {error ? (
            <>
              <p className="mb-3 text-rose-800">{error}</p>
              <button className="min-h-11 font-bold underline" onClick={() => setAttempt(n => n + 1)}>ድጋሚ ሞክር</button>
            </>
          ) : badge === undefined ? (
            <p>መታወቂያዎን በማምጣት ላይ…</p>
          ) : badge ? (
            <>
              <QrCodeImage value={`EEGG-BADGE:${badge.badge_token}`} size={256} className="mx-auto max-w-full" />
              <p className="mt-4 text-lg font-bold">{badge.full_name}</p>
              <p className="mt-2 text-sm text-slate-600">ለአቴንዳንስ ኮዱን ለአስተባባሪው ያሳዩ።</p>
            </>
          ) : (
            <>
              <p>የጸደቀ የኮርስ ምዝገባ ሲኖርዎት መታወቂያዎ እዚህ ይታያል።</p>
              <button className="mt-4 min-h-11 font-bold underline" onClick={() => {
                dialog.current?.close();
                onCourses();
              }}>ኮርሶችን እይ</button>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
