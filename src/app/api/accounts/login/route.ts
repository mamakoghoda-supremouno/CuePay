import { NextResponse } from "next/server";
import { loginManagerWithPassword, setAccountCookie } from "@/lib/auth";
import { passwordLoginSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Unified Sign In (Owner + Managers).
 * Issues a permanent (~10-year) signed HttpOnly device cookie.
 */
export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-login:${ip}`, 25, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = passwordLoginSchema.parse(await req.json());
    const { account, pending, isOwner } = await loginManagerWithPassword({
      email: body.email,
      password: body.password,
    });

    await setAccountCookie(account.id, account.sessionVersion);

    return NextResponse.json({
      ok: true,
      isOwner,
      pending,
      account,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
