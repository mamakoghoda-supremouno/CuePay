import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getStore } from "@/lib/db";
import {
  detectPushDeviceType,
  getVapidPublicKey,
  isWebPushConfigured,
  removeClubPushSubscription,
  saveClubPushSubscription,
  summarizePushSubscriptions,
} from "@/lib/push";
import { deletePushSubscriptionSchema, pushSubscriptionSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { clubId } = await requireClubStaff();
    const subs = await getStore().listClubPushSubscriptions(clubId);
    const summary = summarizePushSubscriptions(subs);
    return NextResponse.json({
      configured: isWebPushConfigured(),
      publicKey: getVapidPublicKey() || null,
      subscriptionCount: summary.total,
      mobileSubscriptionCount: summary.mobileCount,
      desktopSubscriptionCount: summary.desktopCount,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { account, clubId } = await requireClubStaff();
    const body = pushSubscriptionSchema.parse(await req.json());
    const userAgent = req.headers.get("user-agent");
    const deviceType = body.deviceType ?? detectPushDeviceType(userAgent);
    const saved = await saveClubPushSubscription({
      clubId,
      accountId: account.id,
      endpoint: body.endpoint,
      keys: body.keys,
      deviceType,
      userAgent,
    });
    const subs = await getStore().listClubPushSubscriptions(clubId);
    const summary = summarizePushSubscriptions(subs);
    return NextResponse.json({
      ok: true,
      subscriptionId: saved.id,
      deviceType: saved.deviceType,
      subscriptionCount: summary.total,
      mobileSubscriptionCount: summary.mobileCount,
      desktopSubscriptionCount: summary.desktopCount,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = deletePushSubscriptionSchema.parse(await req.json());
    await removeClubPushSubscription(clubId, body.endpoint);
    const subs = await getStore().listClubPushSubscriptions(clubId);
    const summary = summarizePushSubscriptions(subs);
    return NextResponse.json({
      ok: true,
      subscriptionCount: summary.total,
      mobileSubscriptionCount: summary.mobileCount,
      desktopSubscriptionCount: summary.desktopCount,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
