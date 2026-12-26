import { NextResponse } from "next/server";
import {
  getAccountByEmail,
  getConfiguredOwnerEmail,
  isPendingAccountStatus,
  isPlatformOwnerAccount,
} from "@/lib/auth";
import { emailCheckSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-check:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Too many attempts. Please wait a minute." }, { status: 429 });
    }

    const body = emailCheckSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();

    // Never expose internal master account on public email lookup
    if (email === getConfiguredOwnerEmail()) {
      return NextResponse.json({ state: "not_found", email });
    }

    const account = await getAccountByEmail(email);
    if (!account || isPlatformOwnerAccount(account)) {
      return NextResponse.json({ state: "not_found", email });
    }

    if (isPendingAccountStatus(account.status)) {
      return NextResponse.json({
        state: "pending_verification",
        email,
        clubName: account.clubName,
      });
    }

    if (account.status === "suspended") {
      return NextResponse.json({
        state: "suspended",
        email,
        clubName: account.clubName,
      });
    }

    if (account.isExpired) {
      return NextResponse.json({
        state: "expired",
        email,
        clubName: account.clubName,
        subscriptionTier: account.subscriptionTier,
        subscriptionExpiresAt: account.subscriptionExpiresAt,
      });
    }

    if (!account.passwordSet) {
      return NextResponse.json({
        state: "needs_password",
        email,
        clubName: account.clubName,
      });
    }

    return NextResponse.json({
      state: "ready_password",
      email,
      clubName: account.clubName,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
