import { NextResponse } from "next/server";
import { getAuthenticatedClubStaff, getPlayerSessionCookie } from "@/lib/auth";
import { getLivePlayerSession } from "@/lib/house-engine";
import { getStore } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { sessionId } = await context.params;
    const row = await getStore().getSessionById(sessionId);
    if (!row) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const url = new URL(req.url);
    const rawToken =
      req.headers.get("x-session-token") ||
      url.searchParams.get("token") ||
      (await getPlayerSessionCookie(sessionId));
    const staff = await getAuthenticatedClubStaff();
    const isClubStaff = Boolean(staff && staff.clubId === row.clubId);
    const hasValidToken = Boolean(rawToken && sha256(rawToken) === row.sessionTokenHash);

    const live = await getLivePlayerSession(sessionId);
    if (!live) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    return NextResponse.json({
      ...live,
      isClubStaff,
      canEnd: live.session.status === "active",
      hasPlayerToken: hasValidToken,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
