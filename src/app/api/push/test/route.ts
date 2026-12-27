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
      body: `${clubLabel}: Device push alerts & sound are active on this device.`,
      tag: "cuepay-test-notification",
      url: "/",
      silent: false,
    });
    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
