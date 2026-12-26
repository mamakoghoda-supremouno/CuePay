import { NextResponse } from "next/server";
import { getAuthenticatedClubStaff } from "@/lib/auth";
import { dismissEndGameRequest, endTableSession, requestEndTableSession } from "@/lib/house-engine";
import { endGameSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

/**
 * Anti-Fraud End-Game Endpoint:
 * - Authenticated Club Staff (Manager or Waiter):
 *   - action === "reject": dismisses a player's End Game request; timer keeps ticking
 *   - action === "approve" (or omitted): approves & stops timer, freezes final bill, moves to checkout
 * - Players (non-staff):
 *   - NEVER stops the timer! Records `end_requested_at` and immediately alerts Manager & Waiter (SSE + Firestore).
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { sessionId } = await context.params;
    const body = endGameSchema.parse(await req.json().catch(() => ({})));
    const staff = await getAuthenticatedClubStaff();

    if (staff && body.action !== "request") {
      if (body.action === "reject") {
        const dismissed = await dismissEndGameRequest({
          sessionId,
          staffClubId: staff.clubId,
        });
        return NextResponse.json({
          ...dismissed,
          dismissed: true,
        });
      }

      const ended = await endTableSession({
        sessionId,
        staffClubId: staff.clubId,
      });
      return NextResponse.json({
        ...ended,
        approved: true,
      });
    }

    // Player request — rate limit & NEVER stop the timer directly
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`end-req:${ip}:${sessionId}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "End Game request already sent — waiting for Manager / Waiter confirmation." },
        { status: 429 }
      );
    }

    const requested = await requestEndTableSession({ sessionId });
    return NextResponse.json({
      ...requested,
      requested: true,
      message: "End Game requested — waiting for Manager / Waiter confirmation.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
