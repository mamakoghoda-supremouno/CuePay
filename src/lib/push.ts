import * as webpushNamespace from "web-push";
import { sha256 } from "@/lib/crypto";
import { getStore } from "@/lib/db";
import type { PushDeviceType, PushSubscriptionRecord } from "@/lib/types";

type WebPushModule = typeof webpushNamespace;
const webpush: WebPushModule =
  (webpushNamespace as unknown as { default?: WebPushModule }).default ?? webpushNamespace;

const MOBILE_UA_REGEX =
  /android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini|webos|windows phone|silk|kindle|playbook|tablet/i;

export function detectPushDeviceType(userAgent?: string | null): PushDeviceType {
  if (!userAgent) return "desktop";
  return MOBILE_UA_REGEX.test(userAgent) ? "mobile" : "desktop";
}

export function summarizePushSubscriptions(subs: PushSubscriptionRecord[]): {
  total: number;
  mobileCount: number;
  desktopCount: number;
} {
  let mobileCount = 0;
  let desktopCount = 0;
  for (const s of subs) {
    const type =
      s.deviceType === "mobile" || s.deviceType === "desktop"
        ? s.deviceType
        : detectPushDeviceType(s.userAgent);
    if (type === "mobile") {
      mobileCount += 1;
    } else {
      desktopCount += 1;
    }
  }
  return {
    total: subs.length,
    mobileCount,
    desktopCount,
  };
}

export interface ClubPushPayload {
  title: string;
  body: string;
  eventType?: "start" | "end" | "test";
  tag?: string;
  url?: string;
  tableId?: string;
  sessionId?: string;
  silent?: boolean;
  requireInteraction?: boolean;
  vibrate?: number[];
}

export function getVapidPublicKey(): string {
  return (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
}

export function getVapidPrivateKey(): string {
  return (process.env.VAPID_PRIVATE_KEY || "").trim();
}

export function getVapidSubject(): string {
  return (
    process.env.VAPID_SUBJECT ||
    `mailto:${process.env.ADMIN_OWNER_EMAIL || "hridayaadhikari700@gmail.com"}`
  ).trim();
}

export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

export function subscriptionDocId(endpoint: string): string {
  return `psub_${sha256(endpoint).slice(0, 32)}`;
}

let vapidInitializedKey = "";

function ensureVapidConfigured(): boolean {
  const pub = getVapidPublicKey();
  const priv = getVapidPrivateKey();
  const sub = getVapidSubject();
  if (!pub || !priv) return false;
  const sig = `${sub}|${pub}|${priv}`;
  if (vapidInitializedKey !== sig) {
    webpush.setVapidDetails(sub, pub, priv);
    vapidInitializedKey = sig;
  }
  return true;
}

export async function saveClubPushSubscription(params: {
  clubId: string;
  accountId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceType?: PushDeviceType | null;
  userAgent?: string | null;
}): Promise<PushSubscriptionRecord> {
  const nowIso = new Date().toISOString();
  const cleanUa = params.userAgent ? params.userAgent.slice(0, 300) : null;
  const resolvedDeviceType: PushDeviceType =
    params.deviceType === "mobile" || params.deviceType === "desktop"
      ? params.deviceType
      : detectPushDeviceType(cleanUa);

  const record: PushSubscriptionRecord = {
    id: subscriptionDocId(params.endpoint),
    clubId: params.clubId,
    accountId: params.accountId,
    endpoint: params.endpoint,
    keys: {
      p256dh: params.keys.p256dh,
      auth: params.keys.auth,
    },
    deviceType: resolvedDeviceType,
    userAgent: cleanUa,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await getStore().savePushSubscription(record);
  return record;
}

export async function removeClubPushSubscription(clubId: string, endpoint: string): Promise<void> {
  await getStore().deletePushSubscription(clubId, subscriptionDocId(endpoint));
}

export async function sendClubPushNotification(
  clubId: string,
  payload: ClubPushPayload
): Promise<{
  configured: boolean;
  total: number;
  mobileTotal: number;
  desktopTotal: number;
  sent: number;
  mobileSent: number;
  desktopSent: number;
  failed: number;
  removed: number;
  errors: string[];
}> {
  if (!ensureVapidConfigured()) {
    const missing = [
      !getVapidPublicKey() ? "NEXT_PUBLIC_VAPID_PUBLIC_KEY" : null,
      !getVapidPrivateKey() ? "VAPID_PRIVATE_KEY" : null,
    ]
      .filter(Boolean)
      .join(", ");
    const msg = `Web Push VAPID keys missing (${missing})`;
    console.error(`[CuePay WebPush] ${msg}`);
    return {
      configured: false,
      total: 0,
      mobileTotal: 0,
      desktopTotal: 0,
      sent: 0,
      mobileSent: 0,
      desktopSent: 0,
      failed: 0,
      removed: 0,
      errors: [msg],
    };
  }

  const store = getStore();
  const subs = await store.listClubPushSubscriptions(clubId);
  const summary = summarizePushSubscriptions(subs);

  if (subs.length === 0) {
    console.warn(`[CuePay WebPush] No push subscriptions saved in Firestore for club ${clubId}`);
    return {
      configured: true,
      total: 0,
      mobileTotal: 0,
      desktopTotal: 0,
      sent: 0,
      mobileSent: 0,
      desktopSent: 0,
      failed: 0,
      removed: 0,
      errors: [],
    };
  }

  const prefix = payload.eventType || "alert";
  const uniqueTag = payload.tag || `${prefix}-${payload.tableId || "table"}-${Date.now()}`;

  const jsonPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    eventType: prefix,
    tag: uniqueTag,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    url: payload.url || "/dashboard",
    tableId: payload.tableId || null,
    sessionId: payload.sessionId || null,
    silent: false,
    requireInteraction: payload.requireInteraction ?? true,
    vibrate: payload.vibrate ?? [250, 100, 250, 100, 250],
    sentAt: new Date().toISOString(),
  });

  let sent = 0;
  let mobileSent = 0;
  let desktopSent = 0;
  let failed = 0;
  let removed = 0;
  const errors: string[] = [];

  // Dispatch concurrently to EVERY active subscription (all mobile + all desktop devices)
  await Promise.all(
    subs.map(async (sub) => {
      const subType: PushDeviceType =
        sub.deviceType === "mobile" || sub.deviceType === "desktop"
          ? sub.deviceType
          : detectPushDeviceType(sub.userAgent);
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          jsonPayload,
          {
            TTL: 120,
            urgency: "high",
            headers: {
              Urgency: "high",
              TTL: "120",
            },
          }
        );
        sent += 1;
        if (subType === "mobile") {
          mobileSent += 1;
        } else {
          desktopSent += 1;
        }
      } catch (err) {
        failed += 1;
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        const errMsg = err instanceof Error ? err.message : String(err);
        const detail = `[${subType}:${sub.id}] Push endpoint failed (HTTP ${statusCode || "ERR"}): ${errMsg}`;
        console.error(`[CuePay WebPush] ${detail}`);
        errors.push(detail);
        if (statusCode === 404 || statusCode === 410) {
          await store.deletePushSubscription(clubId, sub.id).catch(() => {});
          removed += 1;
        }
      }
    })
  );

  console.info(
    `[CuePay WebPush] Dispatched "${payload.title}" for club ${clubId}: total=${subs.length} (mobile=${summary.mobileCount}, desktop=${summary.desktopCount}) | sent=${sent} (mobile=${mobileSent}, desktop=${desktopSent}) | failed=${failed} | removed=${removed}`
  );

  return {
    configured: true,
    total: subs.length,
    mobileTotal: summary.mobileCount,
    desktopTotal: summary.desktopCount,
    sent,
    mobileSent,
    desktopSent,
    failed,
    removed,
    errors,
  };
}
