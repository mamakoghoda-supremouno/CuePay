import { NextResponse } from "next/server";
import { setAccountCookie, verifyLoginOtp } from "@/lib/auth";
import { otpVerifySchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const ipLimit = checkRateLimit(`otp-ver-ip:${ip}`, 20, 10 * 60_000);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: "Too many verification attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = otpVerifySchema.parse(await req.json());

    const emailLimit = checkRateLimit(`otp-ver-email:${body.email}`, 10, 10 * 60_000);
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: "Too many verification attempts for this email. Please request a fresh code later." },
        { status: 429 }
      );
    }

    const { account, isOwner } = await verifyLoginOtp({
      email: body.email,
      code: body.code,
      scope: body.scope,
    });

    await setAccountCookie(account.id, account.sessionVersion);

    return NextResponse.json({
      ok: true,
      account,
      isOwner,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
