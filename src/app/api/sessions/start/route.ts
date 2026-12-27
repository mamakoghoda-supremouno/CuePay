import { NextResponse } from "next/server";
import { getAuthenticatedClubStaff, setPlayerSessionCookie } from "@/lib/auth";
import { startTableSession } from "@/lib/house-engine";
import { startGameSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import { checkRateLimit, getRequestIp } from "@/lib/rate-limit";

export async function POST(req: Request) {
  try {
    const ip = getRequestIp(req.headers);
    const rl = checkRateLimit(`start:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Too many start requests. Please wait a moment." }, { status: 429 });
    }
    const body = startGameSchema.parse(await req.json());
    const staff = await getAuthenticatedClubStaff();

    const started = await startTableSession({
      tableId: body.tableId,
      clubId: body.clubSlug ? undefined : staff?.clubId,
      clubSlug: body.clubSlug,
      playerCount: body.playerCount,
    });

    await setPlayerSessionCookie(started.session.id, started.sessionToken);

    return NextResponse.json(
      {
        session: {
          id: started.session.id,
          tableId: started.session.tableId,
          status: started.session.status,
          mode: started.session.mode,
          billingType: started.session.billingType,
          sessionNumber: started.session.sessionNumber,
          playerCount: started.session.playerCount,
          ratePerMinutePaisa: started.session.ratePerMinutePaisa,
          ratePerFramePaisa: started.session.ratePerFramePaisa,
          framesPlayed: started.session.framesPlayed,
          menuItems: started.session.menuItems,
          menuSubtotalPaisa: started.session.menuSubtotalPaisa,
          startedAt: started.session.startedAt,
          startedAtMs: started.session.startedAtMs,
        },
        table: started.table,
        sessionToken: started.sessionToken,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
