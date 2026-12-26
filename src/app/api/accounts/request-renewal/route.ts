import { NextResponse } from "next/server";
import { getAccountByEmail, getAuthenticatedAccount, isPlatformOwnerAccount } from "@/lib/auth";
import { sendOwnerRenewalRequestAlert } from "@/lib/mailer";
import { isValidEmailAddress } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-renew:${ip}`, 5, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Paid verification request already sent. Please wait a few minutes." }, { status: 429 });
    }

    let account = await getAuthenticatedAccount();
    if (!account || isPlatformOwnerAccount(account)) {
      const body = (await req.json().catch(() => ({}))) as { email?: string };
      const email = (body.email || "").trim().toLowerCase();
      if (!isValidEmailAddress(email)) {
        return NextResponse.json({ error: "Valid registered email address required." }, { status: 400 });
      }
      const found = await getAccountByEmail(email);
      if (!found || isPlatformOwnerAccount(found)) {
        return NextResponse.json({ error: "No club account found for this email address." }, { status: 404 });
      }
      account = found;
    }

    const emailResult = await sendOwnerRenewalRequestAlert(account);
    if (!emailResult.sent) {
      return NextResponse.json(
        { error: `Could not send paid verification email: ${emailResult.error || "SMTP error"}` },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, messageId: emailResult.messageId ?? null });
  } catch (err) {
    return handleApiError(err);
  }
}
