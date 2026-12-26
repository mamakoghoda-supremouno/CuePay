"use client";

/**
 * Millisecond-accurate NTP-style server clock synchronization.
 * Measures round-trip time (RTT) via `performance.now()` and computes:
 *   estimatedServerNow = serverNow + rtt / 2
 *   clockOffset = estimatedServerNow - Date.now()
 *   getSyncedNow() => Date.now() + clockOffset
 */

let clockOffset = 0;
let bestRttMs = Infinity;
let lastSyncAt = 0;
let activeSubscribers = 0;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let inflightSync: Promise<number> | null = null;

export function getClockOffset(): number {
  return clockOffset;
}

export function getSyncedNow(): number {
  return Date.now() + clockOffset;
}

export async function syncServerClock(force = false): Promise<number> {
  if (typeof window === "undefined") return 0;
  if (inflightSync) return inflightSync;

  inflightSync = (async () => {
    try {
      const t0 = performance.now();
      const res = await fetch("/api/time", { cache: "no-store" });
      const t1 = performance.now();
      if (!res.ok) return clockOffset;
      const json = (await res.json()) as { serverNow?: number };
      if (typeof json.serverNow !== "number" || !Number.isFinite(json.serverNow)) {
        return clockOffset;
      }
      const rtt = Math.max(0, t1 - t0);
      const estimatedServerNow = json.serverNow + rtt / 2;
      const sampleOffset = estimatedServerNow - Date.now();

      // Always accept on first sync, forced refresh, stale (> 55s), or tighter RTT;
      // otherwise blend smoothly to reject sudden network spikes.
      if (lastSyncAt === 0 || force || Date.now() - lastSyncAt > 55_000 || rtt <= bestRttMs * 1.35) {
        clockOffset = sampleOffset;
        bestRttMs = Math.min(bestRttMs, rtt);
      } else {
        clockOffset = clockOffset * 0.7 + sampleOffset * 0.3;
      }
      lastSyncAt = Date.now();
      return clockOffset;
    } catch {
      return clockOffset;
    } finally {
      inflightSync = null;
    }
  })();

  return inflightSync;
}

/**
 * Starts immediate server clock sync and refreshes every 60 seconds.
 * Returns a cleanup function for React `useEffect`.
 */
export function startClockSync(): () => void {
  if (typeof window === "undefined") return () => {};
  activeSubscribers += 1;

  // Immediate sync on load
  void syncServerClock(lastSyncAt === 0);

  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      void syncServerClock(true);
    }, 60_000);
  }

  return () => {
    activeSubscribers = Math.max(0, activeSubscribers - 1);
    if (activeSubscribers === 0 && refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  };
}
