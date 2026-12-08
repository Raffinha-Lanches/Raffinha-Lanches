export function getOperationalDayCutoffMs(now: Date = new Date()): number {
  const fiveAmToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    5,
    0,
    0,
    0
  );
  if (now.getTime() >= fiveAmToday.getTime()) {
    return fiveAmToday.getTime();
  }
  const fiveAmYesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
    5,
    0,
    0,
    0
  );
  return fiveAmYesterday.getTime();
}

export function getFirestoreTimestampMs(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (ts instanceof Date) {
    return ts.getTime();
  }
  return null;
}

export function isWithinOperationalDay(ts: unknown, cutoffMs: number): boolean {
  const ms = getFirestoreTimestampMs(ts);
  // Null timestamp means optimistic local write before serverTimestamp resolves
  if (ms === null) return true;
  return ms >= cutoffMs;
}
