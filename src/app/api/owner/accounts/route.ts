import { NextResponse } from "next/server";
import { isPendingAccountStatus, requirePlatformOwner } from "@/lib/auth";
import { listAllManagedAccounts, manageAccountSubscription } from "@/lib/house-engine";
import { isSmtpConfigured, sendAccountApprovedEmail } from "@/lib/mailer";
import { ownerAccountActionSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const owner = await requirePlatformOwner();
    const accounts = await listAllManagedAccounts();
    const stats = {
      total: accounts.length,
      pending: accounts.filter((a) => isPendingAccountStatus(a.status)).length,
      active: accounts.filter((a) => a.status === "active" && !a.isExpired).length,
      trial: accounts.filter((a) => a.status === "active" && !a.isExpired && a.subscriptionTier === "trial").length,
      paid: accounts.filter((a) => a.status === "active" && !a.isExpired && a.subscriptionTier === "paid").length,
      expired: accounts.filter((a) => a.status === "active" && a.isExpired).length,
      suspended: accounts.filter((a) => a.status === "suspended").length,
    };
    return NextResponse.json({
      owner,
      accounts,
      stats,
      smtpConfigured: isSmtpConfigured(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const owner = await requirePlatformOwner();
    const body = ownerAccountActionSchema.parse(await req.json());
    const updated = await manageAccountSubscription({
      accountId: body.accountId,
      action: body.action,
      days: body.days,
      tier: body.tier,
      ownerEmail: owner.email || "hridayaadhikari700@gmail.com",
    });
    if (
      updated &&
      (body.action === "approve" ||
        body.action === "add_days" ||
        body.action === "extend_1m" ||
        body.action === "extend_3m" ||
        body.action === "extend_1y")
    ) {
      sendAccountApprovedEmail(updated).catch(() => {});
    }
    return NextResponse.json({ account: updated, ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
