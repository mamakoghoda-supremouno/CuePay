import type { HouseAccount, MenuBillItem, PaidNowMethod, SettlementMethod } from "@/lib/types";

const VERIFIED_ACCOUNT_KEY = "cuepay_verified_account_v1";
const DASHBOARD_CACHE_PREFIX = "cuepay_dashboard_cache_v1_";
const OFFLINE_QUEUE_PREFIX = "cuepay_offline_queue_v1_";

export interface CachedVerifiedAccount {
  account: HouseAccount;
  clubName: string;
  verifiedAt: string;
}

export type OfflineMutationInput =
  | {
      type: "start_session";
      tableId: string;
      tempSessionId: string;
      playerCount: number;
    }
  | {
      type: "update_players";
      tableId: string;
      sessionId: string;
      playerCount: number;
    }
  | {
      type: "update_frames";
      tableId: string;
      sessionId: string;
      framesPlayed: number;
    }
  | {
      type: "update_menu";
      tableId: string;
      sessionId: string;
      items: MenuBillItem[];
    }
  | {
      type: "end_session";
      tableId: string;
      sessionId: string;
    }
  | {
      type: "settle_session";
      tableId: string;
      sessionId: string;
      method: SettlementMethod;
      paidNowPaisa?: number;
      paidNowMethod?: PaidNowMethod;
      creditCustomerId?: string;
      newCustomerName?: string;
      newCustomerPhone?: string | null;
      creditAuthorizedBy?: string | null;
      creditNote?: string | null;
    };

export type OfflineMutation = OfflineMutationInput & {
  id: string;
  createdAt: string;
};

function hasStorage(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

export function saveVerifiedAccountCache(account: HouseAccount, clubName: string): void {
  if (!hasStorage()) return;
  try {
    const payload: CachedVerifiedAccount = {
      account,
      clubName,
      verifiedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(VERIFIED_ACCOUNT_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function loadVerifiedAccountCache(): CachedVerifiedAccount | null {
  if (!hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(VERIFIED_ACCOUNT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedVerifiedAccount;
    if (!parsed?.account?.id || parsed.account.status !== "active") return null;
    if (
      parsed.account.subscriptionExpiresAt &&
      new Date(parsed.account.subscriptionExpiresAt).getTime() <= Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearVerifiedAccountCache(clubId?: string | null): void {
  if (!hasStorage()) return;
  try {
    window.localStorage.removeItem(VERIFIED_ACCOUNT_KEY);
    if (clubId) {
      window.localStorage.removeItem(`${DASHBOARD_CACHE_PREFIX}${clubId}`);
      window.localStorage.removeItem(`${OFFLINE_QUEUE_PREFIX}${clubId}`);
    }
  } catch {
    // ignore
  }
}

export function saveDashboardCache<T>(clubId: string, snapshot: T): void {
  if (!hasStorage() || !clubId) return;
  try {
    window.localStorage.setItem(`${DASHBOARD_CACHE_PREFIX}${clubId}`, JSON.stringify(snapshot));
  } catch {
    // ignore quota errors
  }
}

export function loadDashboardCache<T>(clubId: string): T | null {
  if (!hasStorage() || !clubId) return null;
  try {
    const raw = window.localStorage.getItem(`${DASHBOARD_CACHE_PREFIX}${clubId}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function loadOfflineQueue(clubId: string): OfflineMutation[] {
  if (!hasStorage() || !clubId) return [];
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_QUEUE_PREFIX}${clubId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutation[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(clubId: string, queue: OfflineMutation[]): void {
  if (!hasStorage() || !clubId) return;
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(`${OFFLINE_QUEUE_PREFIX}${clubId}`);
    } else {
      window.localStorage.setItem(`${OFFLINE_QUEUE_PREFIX}${clubId}`, JSON.stringify(queue));
    }
  } catch {
    // ignore
  }
}

export function enqueueOfflineMutation(
  clubId: string,
  mutation: OfflineMutationInput
): OfflineMutation[] {
  const existing = loadOfflineQueue(clubId);
  const full = {
    ...mutation,
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  } as OfflineMutation;

  // Coalesce repeated frame/menu/player updates for the same session so sync is fast & deterministic
  let next: OfflineMutation[];
  if (full.type === "update_frames" || full.type === "update_menu" || full.type === "update_players") {
    const filtered = existing.filter(
      (item) => !(item.type === full.type && item.sessionId === full.sessionId)
    );
    next = [...filtered, full];
  } else {
    next = [...existing, full];
  }
  saveOfflineQueue(clubId, next);
  return next;
}

/**
 * Replays queued offline mutations sequentially against CuePay APIs once internet returns.
 * Resolves optimistic temporary session IDs (`opt_...`) to real server session IDs automatically.
 */
export async function flushOfflineQueue(clubId: string): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  const queue = loadOfflineQueue(clubId);
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  const sessionIdMap = new Map<string, string>();
  const remaining: OfflineMutation[] = [];
  let syncedCount = 0;

  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    try {
      if (op.type === "start_session") {
        const res = await fetch("/api/sessions/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tableId: op.tableId, playerCount: op.playerCount }),
        });
        if (res.ok) {
          const json = await res.json();
          if (json?.session?.id) {
            sessionIdMap.set(op.tempSessionId, String(json.session.id));
          }
          syncedCount += 1;
          continue;
        }
        if (res.status >= 400 && res.status < 500) {
          // Session may already exist or conflict; skip stale mutation rather than blocking queue
          continue;
        }
        remaining.push(...queue.slice(i));
        break;
      }

      const resolvedSessionId = sessionIdMap.get(op.sessionId) || op.sessionId;
      if (resolvedSessionId.startsWith("opt_")) {
        // Parent start_session was not resolved; drop orphaned temp mutation
        continue;
      }

      let res: Response;
      if (op.type === "update_players") {
        res = await fetch(`/api/sessions/${resolvedSessionId}/players`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ playerCount: op.playerCount }),
        });
      } else if (op.type === "update_frames") {
        res = await fetch(`/api/sessions/${resolvedSessionId}/frames`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ framesPlayed: op.framesPlayed }),
        });
      } else if (op.type === "update_menu") {
        res = await fetch(`/api/sessions/${resolvedSessionId}/menu`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: op.items.map((item) => ({
              id: item.id,
              name: item.name,
              qty: item.qty,
              ratePaisa: item.ratePaisa,
            })),
          }),
        });
      } else if (op.type === "end_session") {
        res = await fetch(`/api/sessions/${resolvedSessionId}/end`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "approve" }),
        });
      } else {
        res = await fetch(`/api/sessions/${resolvedSessionId}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            method: op.method,
            ...(op.paidNowPaisa !== undefined ? { paidNowPaisa: op.paidNowPaisa } : {}),
            ...(op.paidNowMethod ? { paidNowMethod: op.paidNowMethod } : {}),
            ...(op.creditCustomerId ? { creditCustomerId: op.creditCustomerId } : {}),
            ...(op.newCustomerName ? { newCustomerName: op.newCustomerName } : {}),
            ...(op.newCustomerPhone !== undefined ? { newCustomerPhone: op.newCustomerPhone } : {}),
            ...(op.creditAuthorizedBy !== undefined ? { creditAuthorizedBy: op.creditAuthorizedBy } : {}),
            ...(op.creditNote !== undefined ? { creditNote: op.creditNote } : {}),
          }),
        });
      }

      if (res.ok) {
        syncedCount += 1;
      } else if (res.status >= 500) {
        remaining.push(...queue.slice(i));
        break;
      }
      // 4xx (e.g. already settled) is safely skipped
    } catch {
      // Network dropped again mid-sync; preserve remaining mutations
      remaining.push(...queue.slice(i));
      break;
    }
  }

  saveOfflineQueue(clubId, remaining);
  return { syncedCount, remainingCount: remaining.length };
}
