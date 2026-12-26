import { NextResponse } from "next/server";
import { registerClubByEmail, setAccountCookie } from "@/lib/auth";
import { verifyEmailDomainMx } from "@/lib/email-validation";
import { sendOwnerNewAccountAlert } from "@/lib/mailer";
import { accountRegisterSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-reg:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Too many registration attempts. Please wait a minute." }, { status: 429 });
    }

    // 1. Validate unique Email (Gmail) + Private Password
    const body = accountRegisterSchema.parse(await req.json());

    // 2. Verify email domain MX records
    const mxCheck = await verifyEmailDomainMx(body.email);
    if (!mxCheck.valid) {
      return NextResponse.json(
        { error: mxCheck.error || "Please enter a valid Gmail or email address." },
        { status: 400 }
      );
    }

    // 3. Create manager account in Cloud Firestore with scrypt-hashed password & status `pending_verification`
    const account = await registerClubByEmail(body);

    // 4. Bind persistent device cookie so Verification Pending screen auto-redirects immediately on approval
    await setAccountCookie(account.id, account.sessionVersion);

    // 5. Notify owner via SMTP (non-blocking for user's pending screen if SMTP is temporarily unavailable)
    const emailResult = await sendOwnerNewAccountAlert(account).catch((err) => ({
      sent: false,
      error: err instanceof Error ? err.message : String(err),
      messageId: undefined as string | undefined,
    }));

    return NextResponse.json(
      {
        account,
        pending: true,
        emailAlertSent: Boolean(emailResult.sent),
        emailAlertError: emailResult.sent ? null : emailResult.error ?? null,
        messageId: emailResult.messageId ?? null,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
