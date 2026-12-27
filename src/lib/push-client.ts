"use client";

import { playCuePayChime } from "@/lib/sound";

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
  subscriptionCount: number;
}

export async function getDevicePushStatus(): Promise<PushStatusResult> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return {
      supported: false,
      permission: "unsupported",
      subscribed: false,
      configured: false,
      subscriptionCount: 0,
    };
  }

  const permission = Notification.permission;
  let subscribed = false;
  let configured = false;
  let subscriptionCount = 0;

  try {
    const res = await fetch("/api/push/subscribe", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        configured?: boolean;
        subscriptionCount?: number;
      };
      configured = Boolean(json.configured);
      subscriptionCount = Number(json.subscriptionCount || 0);
    }
  } catch {
    // ignore offline
  }

  try {
    if ("serviceWorker" in navigator && "PushManager" in window) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      subscribed = Boolean(sub);
    }
  } catch {
    subscribed = false;
  }

  return {
    supported: true,
    permission,
    subscribed,
    configured,
    subscriptionCount,
  };
}

export async function enableDevicePushNotifications(): Promise<{
  ok: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  subscriptionCount: number;
  message: string;
}> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return {
      ok: false,
      permission: "unsupported",
      subscribed: false,
      subscriptionCount: 0,
      message: "Notifications are not supported in this browser.",
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }

  if (permission !== "granted") {
    return {
      ok: false,
      permission,
      subscribed: false,
      subscriptionCount: 0,
      message:
        permission === "denied"
          ? "Notifications are blocked in your browser settings. Please allow notifications for this site."
          : "Notification permission was dismissed.",
    };
  }

  // Unlock chime audio on this user gesture
  playCuePayChime(false);

  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return {
      ok: true,
      permission,
      subscribed: false,
      subscriptionCount: 0,
      message: "Browser notifications & chime enabled on this device.",
    };
  }

  try {
    const metaRes = await fetch("/api/push/subscribe", { cache: "no-store" });
    const meta = (await metaRes.json().catch(() => ({}))) as {
      configured?: boolean;
      publicKey?: string | null;
      subscriptionCount?: number;
    };
    const publicKey = (meta.publicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();

    if (!publicKey) {
      return {
        ok: true,
        permission,
        subscribed: false,
        subscriptionCount: Number(meta.subscriptionCount || 0),
        message:
          "Browser notifications & chime enabled (set VAPID keys on the server for background push).",
      };
    }

    const reg =
      (await navigator.serviceWorker.getRegistration("/")) ||
      (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const subJson = sub.toJSON();
    if (!sub.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      throw new Error("Push subscription missing encryption keys");
    }

    const saveRes = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
      }),
    });
    const saveJson = (await saveRes.json().catch(() => ({}))) as {
      subscriptionCount?: number;
      error?: string;
    };
    if (!saveRes.ok) {
      throw new Error(saveJson.error || "Could not save push subscription");
    }

    return {
      ok: true,
      permission,
      subscribed: true,
      subscriptionCount: Number(saveJson.subscriptionCount || 1),
      message: "Push notifications enabled! You will receive alerts even when CuePay is in the background.",
    };
  } catch {
    // Graceful fallback when running in browsers without a push service (e.g. headless/private mode)
    return {
      ok: true,
      permission,
      subscribed: false,
      subscriptionCount: 0,
      message: "Device notification permission & chime enabled (OS notifications active on this browser).",
    };
  }
}

export async function showLocalOsNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  tableId?: string;
}): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: params.tag || "cuepay-alert",
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [200, 100, 200],
    data: {
      url: params.url || "/",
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
}> {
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
  try {
    const res = await fetch("/api/push/test", { method: "POST" });
    if (res.ok) {
      const json = (await res.json()) as { sent?: number };
      serverSent = Number(json.sent || 0);
    }
  } catch {
    // ignore network error; still test local OS notification
  }

  let shownLocally = false;
  if (permission === "granted" && serverSent === 0) {
    shownLocally = await showLocalOsNotification({
      title: "CuePay — Test Notification",
      body: `${clubName || "CuePay"}: Chime & OS notification banner are working!`,
      tag: "cuepay-test-notification",
      url: "/",
    });
  }

  if (serverSent > 0) {
    return {
      ok: true,
      message: `Chime played & push notification sent to ${serverSent} ${serverSent === 1 ? "device" : "devices"}!`,
    };
  }
  if (shownLocally) {
    return {
      ok: true,
      message: "Chime played & OS notification triggered on this device!",
    };
  }
  return {
    ok: true,
    message:
      permission === "denied"
        ? "Chime played! Allow browser notifications in site settings to also show OS banners."
        : "Chime played! Click Enable Notifications to also receive OS banners.",
  };
}
