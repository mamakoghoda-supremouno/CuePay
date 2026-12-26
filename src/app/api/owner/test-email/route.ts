import { NextResponse } from "next/server";
import { requirePlatformOwner } from "@/lib/auth";
import { getSmtpConfigSummary, sendOwnerTestEmail } from "@/lib/mailer";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    await requirePlatformOwner();
    const smtp = getSmtpConfigSummary();
    const result = await sendOwnerTestEmail();
    if (!result.sent) {
      return NextResponse.json(
        {
          ok: false,
          error: result.error || "SMTP send failed",
          code: result.code ?? null,
          responseCode: result.responseCode ?? null,
          smtp,
        },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      messageId: result.messageId,
      response: result.response ?? null,
      to: result.to,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
