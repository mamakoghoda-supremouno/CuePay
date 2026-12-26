import { NextResponse } from "next/server";
import { setAccountCookie, setupManagerPassword } from "@/lib/auth";
import { setupPasswordSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`acc-setup-pw:${ip}`, 15, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Too many attempts. Please wait a few minutes." }, { status: 429 });
    }

    const body = setupPasswordSchema.parse(await req.json());
    const account = await setupManagerPassword({
      email: body.email,
      password: body.password,
    });

    // Remember this device for 30 days with signed httpOnly cookie
    await setAccountCookie(account.id, account.sessionVersion);

    return NextResponse.json({
      ok: true,
      account,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
