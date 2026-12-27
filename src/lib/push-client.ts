"use client";

import { playCuePayChime, unlockCuePayAudio } from "@/lib/sound";
import type { PushDeviceType } from "@/lib/types";

const CLIENT_MOBILE_UA_REGEX =
  /android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini|webos|windows phone|silk|kindle|playbook|tablet/i;

export function detectClientDeviceType(): PushDeviceType {
  if (typeof navigator === "undefined") return "desktop";
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (typeof uaData?.mobile === "boolean") {
    return uaData.mobile ? "mobile" : "desktop";
  }
  return CLIENT_MOBILE_UA_REGEX.test(navigator.userAgent || "") ? "mobile" : "desktop";
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface PushStatusResult {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  configured: boolean;
  deviceType: PushDeviceType;
  subscriptionCount: number;
  mobileSubscriptionCount: number;
  desktopSubscriptionCount: number;
  lastError?: string | null;
}

export async function getDevicePushStatus(): Promise<PushStatusResult> {
  const deviceType = detectClientDeviceType();
  if (typeof window === "undefined" || !("Notification" in window)) {
    return {
      supported: false,
      permission: "unsupported",
      subscribed: false,
      configured: false,
      deviceType,
      subscriptionCount: 0,
      mobileSubscriptionCount: 0,
      desktopSubscriptionCount: 0,
      lastError: "Browser Notification API unavailable",
    };
  }

  const permission = Notification.permission;
  let subscribed = false;
  let configured = false;
  let subscriptionCount = 0;
  let mobileSubscriptionCount = 0;
  let desktopSubscriptionCount = 0;
  let lastError: string | null = null;

  try {
    const res = await fetch("/api/push/subscribe", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        configured?: boolean;
        subscriptionCount?: number;
        mobileSubscriptionCount?: number;
        desktopSubscriptionCount?: number;
      };
      configured = Boolean(json.configured);
      subscriptionCount = Number(json.subscriptionCount || 0);
      mobileSubscriptionCount = Number(json.mobileSubscriptionCount || 0);
      desktopSubscriptionCount = Number(json.desktopSubscriptionCount || 0);
    } else {
      lastError = `Status check failed (HTTP ${res.status})`;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : "Could not check push status";
  }

  try {
    if ("serviceWorker" in navigator && "PushManager" in window) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      subscribed = Boolean(sub);
    }
  } catch (err) {
    subscribed = false;
    lastError = err instanceof Error ? err.message : "Could not inspect PushManager";
  }

  return {
    supported: true,
    permission,
    subscribed,
    configured,
    deviceType,
    subscriptionCount,
    mobileSubscriptionCount,
    desktopSubscriptionCount,
    lastError,
  };
}

export async function enableDevicePushNotifications(options?: {
  forceResubscribe?: boolean;
}): Promise<{
  ok: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  configured: boolean;
  deviceType: PushDeviceType;
  subscriptionCount: number;
  mobileSubscriptionCount: number;
  desktopSubscriptionCount: number;
  message: string;
  errorDetail?: string;
}> {
  const deviceType = detectClientDeviceType();
  const forceResubscribe = Boolean(options?.forceResubscribe);

  if (typeof window === "undefined" || !("Notification" in window)) {
    return {
      ok: false,
      permission: "unsupported",
      subscribed: false,
      configured: false,
      deviceType,
      subscriptionCount: 0,
      mobileSubscriptionCount: 0,
      desktopSubscriptionCount: 0,
      message: "Notifications are not supported in this browser.",
    };
  }

  unlockCuePayAudio();

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }

  if (permission !== "granted") {
    return {
      ok: false,
      permission,
      subscribed: false,
      configured: false,
      deviceType,
      subscriptionCount: 0,
      mobileSubscriptionCount: 0,
      desktopSubscriptionCount: 0,
      message:
        permission === "denied"
          ? "Notifications are blocked in your browser settings. Please allow notifications for this site."
          : "Notification permission was dismissed.",
    };
  }

  playCuePayChime(false);

  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return {
      ok: true,
      permission,
      subscribed: false,
      configured: false,
      deviceType,
      subscriptionCount: 0,
      mobileSubscriptionCount: 0,
      desktopSubscriptionCount: 0,
      message: "Browser notifications & chime enabled (PushManager unavailable in this browser).",
    };
  }

  try {
    const metaRes = await fetch("/api/push/subscribe", { cache: "no-store" });
    const meta = (await metaRes.json().catch(() => ({}))) as {
      configured?: boolean;
      publicKey?: string | null;
      subscriptionCount?: number;
      mobileSubscriptionCount?: number;
      desktopSubscriptionCount?: number;
      error?: string;
    };
    const publicKey = (meta.publicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
    const configured = Boolean(meta.configured && publicKey);

    if (!publicKey) {
      const errMsg = "NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing on the server.";
      console.error(`[CuePay Push] ${errMsg}`);
      return {
        ok: false,
        permission,
        subscribed: false,
        configured: false,
        deviceType,
        subscriptionCount: Number(meta.subscriptionCount || 0),
        mobileSubscriptionCount: Number(meta.mobileSubscriptionCount || 0),
        desktopSubscriptionCount: Number(meta.desktopSubscriptionCount || 0),
        message: "Browser alerts enabled, but server VAPID keys are missing for background push.",
        errorDetail: errMsg,
      };
    }

    let reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) {
      reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } else {
      await reg.update().catch(() => undefined);
    }
    const activeReg = await navigator.serviceWorker.ready;
    const expectedKey = urlBase64ToUint8Array(publicKey);

    let sub = await activeReg.pushManager.getSubscription();
    if (sub) {
      const existingKey = sub.options?.applicationServerKey;
      const keysMatch =
        existingKey &&
        existingKey.byteLength === expectedKey.byteLength &&
        new Uint8Array(existingKey).every((b, i) => b === expectedKey[i]);

      if (forceResubscribe || !keysMatch) {
        const staleEndpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => undefined);
        if (staleEndpoint) {
          await fetch("/api/push/subscribe", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: staleEndpoint }),
          }).catch(() => undefined);
        }
        sub = null;
      }
    }

    if (!sub) {
      sub = await activeReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }

    const subJson = sub.toJSON();
    if (!sub.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      throw new Error("Browser returned an incomplete PushSubscription without p256dh/auth keys.");
    }

    // Always upsert/refresh this device's subscription in Firestore with deviceType & fresh updatedAt
    const saveRes = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
        deviceType,
      }),
    });
    const saveJson = (await saveRes.json().catch(() => ({}))) as {
      deviceType?: PushDeviceType;
      subscriptionCount?: number;
      mobileSubscriptionCount?: number;
      desktopSubscriptionCount?: number;
      error?: string;
    };
    if (!saveRes.ok) {
      throw new Error(saveJson.error || `Failed to save push subscription (HTTP ${saveRes.status})`);
    }

    const savedType = saveJson.deviceType || deviceType;
    return {
      ok: true,
      permission,
      subscribed: true,
      configured,
      deviceType: savedType,
      subscriptionCount: Number(saveJson.subscriptionCount || 1),
      mobileSubscriptionCount: Number(saveJson.mobileSubscriptionCount || (savedType === "mobile" ? 1 : 0)),
      desktopSubscriptionCount: Number(saveJson.desktopSubscriptionCount || (savedType === "desktop" ? 1 : 0)),
      message: forceResubscribe
        ? `Refreshed & re-subscribed this ${savedType} device for instant push alerts!`
        : `Push notifications enabled & saved for this ${savedType} device!`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error("[CuePay Push Subscribe Error]", err);
    return {
      ok: false,
      permission,
      subscribed: false,
      configured: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      deviceType,
      subscriptionCount: 0,
      mobileSubscriptionCount: 0,
      desktopSubscriptionCount: 0,
      message: `Permission granted & chime active, but background Web Push subscription failed: ${detail}`,
      errorDetail: detail,
    };
  }
}

export async function showLocalOsNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  tableId?: string;
  requireInteraction?: boolean;
  vibrate?: number[];
}): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: params.tag || `cuepay-${params.tableId || "alert"}-${Date.now()}`,
    renotify: true,
    requireInteraction: params.requireInteraction ?? true,
    silent: false,
    vibrate: params.vibrate ?? [250, 100, 250, 100, 250],
    data: {
      url: params.url || "/dashboard",
      tableId: params.tableId || null,
    },
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // fall through to window Notification constructor
  }

  try {
    new Notification(params.title, options);
    return true;
  } catch {
    return false;
  }
}

export async function triggerTestNotificationAndSound(clubName?: string): Promise<{
  ok: boolean;
  message: string;
  diagnostic?: string | null;
}> {
  unlockCuePayAudio();
  playCuePayChime(true);

  let permission: NotificationPermission | "unsupported" =
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported";

  if (permission === "default") {
    const enabled = await enableDevicePushNotifications();
    permission = enabled.permission;
  }

  let serverSent = 0;
  let serverDiagnostic: string | null = null;
  try {
    const res = await fetch("/api/push/test", { method: "POST" });
    const json = (await res.json().catch(() => ({}))) as {
      sent?: number;
      diagnostic?: string | null;
      error?: string;
    };
    if (!res.ok) {
      serverDiagnostic = json.error || `Server test push failed (HTTP ${res.status})`;
      console.error("[CuePay Test Push Error]", serverDiagnostic);
    } else {
      serverSent = Number(json.sent || 0);
      serverDiagnostic = json.diagnostic ?? null;
    }
  } catch (err) {
    serverDiagnostic = err instanceof Error ? err.message : "Network error calling /api/push/test";
    console.error("[CuePay Test Push Network Error]", err);
  }

  let shownLocally = false;
  if (permission === "granted" && serverSent === 0) {
    shownLocally = await showLocalOsNotification({
      title: "CuePay — Test Notification",
      body: `${clubName || "CuePay"}: Chime & OS notification banner are working!`,
      tag: "cuepay-test-notification",
      url: "/",
      requireInteraction: false,
      vibrate: [150, 80, 150],
    });
  }

  if (serverSent > 0) {
    return {
      ok: true,
      message: `Chime played & real Web Push sent to ${serverSent} ${serverSent === 1 ? "device" : "devices"}!`,
      diagnostic: serverDiagnostic,
    };
  }
  if (shownLocally) {
    return {
      ok: true,
      message: serverDiagnostic
        ? `Chime played & local OS notification shown (${serverDiagnostic})`
        : "Chime played & local OS notification shown on this device!",
      diagnostic: serverDiagnostic,
    };
  }
  return {
    ok: !serverDiagnostic,
    message:
      serverDiagnostic ||
      (permission === "denied"
        ? "Chime played! Allow browser notifications in site settings to also show OS banners."
        : "Chime played! Click Enable Notifications to subscribe this device."),
    diagnostic: serverDiagnostic,
  };
}
