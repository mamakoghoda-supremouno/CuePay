import { NextResponse } from "next/server";
import { resetManagerPasswordWithOtp, setAccountCookie } from "@/lib/auth";
import { resetPasswordOtpSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-reset-pw:${ip}`, 15, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Too many password reset attempts. Please wait a few minutes." }, { status: 429 });
    }

    const body = resetPasswordOtpSchema.parse(await req.json());
    const account = await resetManagerPasswordWithOtp({
      email: body.email,
      code: body.code,
      newPassword: body.newPassword,
    });

    const canAutoSignIn = account.status === "active" && !account.isExpired;
    if (canAutoSignIn) {
      await setAccountCookie(account.id, account.sessionVersion);
    }

    return NextResponse.json({
      ok: true,
      signedIn: canAutoSignIn,
      account,
      message: canAutoSignIn
        ? "Password updated! Signing you into CuePay."
        : "Password updated! You can now sign in with your new password.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
