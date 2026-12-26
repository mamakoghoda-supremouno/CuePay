import { NextResponse } from "next/server";
import {
  assertAccountCanAccessClubDashboard,
  clearAccountCookie,
  getAuthenticatedSession,
  isPendingAccountStatus,
  isPlatformOwnerAccount,
} from "@/lib/auth";
import { getClubConfig } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const { account, revokedByLock } = await getAuthenticatedSession();

  // If Owner locked the user, immediately clear their active session cookie and interrupt interface visibility!
  if (revokedByLock) {
    await clearAccountCookie();
    return NextResponse.json({
      account: null,
      isOwner: false,
      canAccessDashboard: false,
      lockedOut: true,
      lockReason: "suspended",
      lockedAccountEmail: account?.email || null,
      clubName: account?.clubName || "CuePay",
      clubSlug: null,
      theme: "dark",
    });
  }

  const isOwner = isPlatformOwnerAccount(account);

  let canAccessDashboard = false;
  let lockReason: "unauthenticated" | "pending" | "suspended" | "expired" | null = null;

  if (!account) {
    lockReason = "unauthenticated";
  } else if (!isOwner) {
    try {
      assertAccountCanAccessClubDashboard(account);
      canAccessDashboard = true;
    } catch {
      if (isPendingAccountStatus(account.status)) lockReason = "pending";
      else if (account.status === "suspended") lockReason = "suspended";
      else if (account.isExpired) lockReason = "expired";
    }
  }

  const club = !isOwner && account?.clubId ? await getClubConfig(account.clubId) : null;

  return NextResponse.json({
    account,
    isOwner,
    canAccessDashboard,
    lockedOut: false,
    lockReason,
    clubName: club?.clubName || account?.clubName || "CuePay",
    clubSlug: club?.clubSlug || null,
    theme: club?.theme || "dark",
  });
}
