import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getClubConfig } from "@/lib/db";
import { sendClubPushNotification } from "@/lib/push";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const { clubId } = await requireClubStaff();
    const club = await getClubConfig(clubId);
    const clubLabel = club?.clubName || "CuePay";
    const result = await sendClubPushNotification(clubId, {
      title: "CuePay — Test Notification",
      body: `${clubLabel}: High-priority push alerts & sound are active on this device.`,
      eventType: "test",
      tag: `cuepay-test-${Date.now()}`,
      url: "/dashboard",
      silent: false,
      requireInteraction: true,
      vibrate: [250, 100, 250, 100, 250],
    });

    let diagnostic: string | null = null;
    if (!result.configured) {
      diagnostic = "VAPID keys (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured on the server.";
    } else if (result.total === 0) {
      diagnostic = "0 devices subscribed in Firestore for this club. Click Enable Notifications on this device first.";
    } else if (result.errors.length > 0) {
      diagnostic = result.errors[0];
    }

    return NextResponse.json({
      ok: true,
      ...result,
      diagnostic,
    });
  } catch (err) {
    console.error("[CuePay /api/push/test Error]", err);
    return handleApiError(err);
  }
}
