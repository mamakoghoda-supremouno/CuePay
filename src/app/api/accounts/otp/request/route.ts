import { NextResponse } from "next/server";
import { issueLoginOtp } from "@/lib/auth";
import { sendLoginOtpEmail } from "@/lib/mailer";
import { otpRequestSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const ipLimit = checkRateLimit(`otp-req-ip:${ip}`, 15, 10 * 60_000);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: "Too many One-Time Code requests from this device. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = otpRequestSchema.parse(await req.json());

    const emailLimit = checkRateLimit(`otp-req-email:${body.email}`, 5, 10 * 60_000);
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: "Too many One-Time Code requests for this email. Please wait a few minutes and check your inbox." },
        { status: 429 }
      );
    }

    const issued = await issueLoginOtp({
      email: body.email,
      scope: body.scope,
      forPasswordReset: body.scope === "manager",
    });

    const emailResult = await sendLoginOtpEmail({
      to: issued.email,
      code: issued.code,
      clubName: issued.account.clubName || issued.account.fullName || "CuePay Club",
      isOwner: issued.isOwner,
      expiresInMinutes: 10,
    });

    if (!emailResult.sent) {
      return NextResponse.json(
        {
          error: `Could not send 6-digit One-Time Code via Gmail SMTP: ${emailResult.error || "Unknown SMTP error"}`,
          code: emailResult.code || "SMTP_FAILED",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      sent: true,
      email: issued.email,
      isOwner: issued.isOwner,
      clubName: issued.account.clubName || issued.account.fullName,
      expiresAt: issued.expiresAt,
      expiresInMinutes: 10,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
