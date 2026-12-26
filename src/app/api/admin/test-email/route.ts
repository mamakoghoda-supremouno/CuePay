import { NextResponse } from "next/server";
import { getSmtpConfigSummary, sendOwnerTestEmail } from "@/lib/mailer";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function runDirectSmtpTest(req: Request) {
  const ip = getRequestIp(req.headers);
  const rl = checkRateLimit(`admin-test-email:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many SMTP test requests. Please wait a minute." },
      { status: 429 }
    );
  }

  const smtp = getSmtpConfigSummary();
  const result = await sendOwnerTestEmail();

  if (!result.sent) {
    return NextResponse.json(
      {
        ok: false,
        sent: false,
        to: result.to || smtp.ownerEmail,
        smtp,
        error: result.error || "SMTP send failed",
        code: result.code ?? null,
        responseCode: result.responseCode ?? null,
        response: result.response ?? null,
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    sent: true,
    to: result.to || smtp.ownerEmail,
    smtp,
    messageId: result.messageId ?? null,
    response: result.response ?? null,
    accepted: result.accepted ?? [],
    rejected: result.rejected ?? [],
  });
}

export async function GET(req: Request) {
  return runDirectSmtpTest(req);
}

export async function POST(req: Request) {
  return runDirectSmtpTest(req);
}
