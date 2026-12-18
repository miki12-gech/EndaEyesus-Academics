export interface QueuedScan {
  id: string;
  enrollmentId: number;
  fullName: string;
  badgeToken: string;
  manual?: boolean;
  timeError?: string;
  scannedAtIso: string;
  sessionDate: string;
  status: "present" | "late";
}

export function readQueue(courseId: number): QueuedScan[] {
  const raw = localStorage.getItem(`eegg_offline_queue_${courseId}`);
  const queue = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(queue) || queue.some(item => !item?.id)) {
    throw new Error("የተቀመጡ ስካኖችን ማንበብ አልተቻለም።");
  }
  return queue;
}

// Read the current queue at write time. The camera callback and outstanding
// requests can both outlive the React render that started them.
export function updateQueue(courseId: number, change: (current: QueuedScan[]) => QueuedScan[]) {
  const next = change(readQueue(courseId));
  localStorage.setItem(`eegg_offline_queue_${courseId}`, JSON.stringify(next));
  return next;
}

export function confirmedIds(
  sent: QueuedScan[],
  result: { ok: boolean; synced: number; skipped: number; failed: number; confirmed?: string[] }
) {
  const ids = new Set(result.confirmed);
  const sentIds = new Set(sent.map(item => item.id));
  if (!result.ok || !Array.isArray(result.confirmed) ||
      ![result.synced, result.skipped, result.failed].every(n => Number.isInteger(n) && n >= 0) ||
      ids.size !== result.synced + result.skipped ||
      ids.size + result.failed !== sent.length ||
      [...ids].some(id => !sentIds.has(id))) {
    throw new Error("መረጃው መድረሱን ማረጋገጥ አልተቻለም። እንደገና ይላኩ።");
  }
  return ids;
}
