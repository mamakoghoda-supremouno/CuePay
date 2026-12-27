import { NextResponse } from "next/server";
import { getClubConfigBySlug, getStore } from "@/lib/db";
import { getAuthenticatedClubStaff, getPlayerSessionCookie } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { perMinuteToHourlyPaisa, resolveTableBillingType } from "@/lib/billing";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ clubSlug: string; tableId: string }> }
) {
  const { clubSlug, tableId } = await context.params;
  const store = getStore();
  const config = await getClubConfigBySlug(clubSlug);

  if (!config) {
    return NextResponse.json({ error: "Snooker club not found" }, { status: 404 });
  }

  const table = await store.getTable(config.id, tableId);
  if (!table) {
    return NextResponse.json({ error: "Table not found" }, { status: 404 });
  }
  const effectiveRpm = table.customRatePerMinutePaisa ?? config.ratePerMinutePaisa;
  const effectiveRpf = table.customRatePerFramePaisa ?? config.ratePerFramePaisa;
  const billingType = resolveTableBillingType(table);

  let activeSessionId: string | null = null;
  let isSessionOwner = false;
  const openSess = await store.getOpenSessionForTable(table.id);

  if (openSess) {
    activeSessionId = openSess.id;
    const cookieToken = await getPlayerSessionCookie(openSess.id);
    const headerToken = req.headers.get("x-session-token");
    const rawToken = headerToken || cookieToken;
    const staff = await getAuthenticatedClubStaff();
    const isClubMgr = Boolean(staff && staff.clubId === config.id);
    if (isClubMgr || (rawToken && sha256(rawToken) === openSess.sessionTokenHash)) {
      isSessionOwner = true;
    }
  }

  return NextResponse.json({
    serverTime: new Date().toISOString(),
    clubName: config.clubName,
    clubSlug: config.clubSlug,
    table: {
      id: table.id,
      tableCode: table.tableCode,
      tableNumber: table.tableNumber,
      name: table.name,
      mode: table.mode,
      billingType,
      status: table.status,
      ratePerMinutePaisa: effectiveRpm,
      hourlyRatePaisa: perMinuteToHourlyPaisa(effectiveRpm),
      ratePerFramePaisa: effectiveRpf,
    },
    resumableSessionId: activeSessionId,
    isSessionOwner,
  });
}
