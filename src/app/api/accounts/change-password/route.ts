import { NextResponse } from "next/server";
import {
  changeAuthenticatedPassword,
  clearAccountCookie,
  getAuthenticatedSession,
  setAccountCookie,
} from "@/lib/auth";
import { changePasswordSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-change-pw:${ip}`, 15, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many password change attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const { account, revokedByLock } = await getAuthenticatedSession();
    if (revokedByLock) {
      await clearAccountCookie();
      return NextResponse.json(
        { error: "Your account has been locked. You have been signed out.", code: "ACCOUNT_SUSPENDED" },
        { status: 403 }
      );
    }
    if (!account) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const body = changePasswordSchema.parse(await req.json());
    const updated = await changeAuthenticatedPassword({
      accountId: account.id,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    });

    // Keep persistent 10-year session seamlessly intact on this device
    await setAccountCookie(updated.id, updated.sessionVersion);

    return NextResponse.json({
      ok: true,
      message: "Your password has been updated. Your session remains active.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
