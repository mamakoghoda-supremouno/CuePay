import { getClubConfig, getStore, newId } from "@/lib/db";
import { calculatePayAsYouGoBill, hourlyToPerMinutePaisa, perMinuteToHourlyPaisa } from "@/lib/billing";
import { randomToken, sha256 } from "@/lib/crypto";
import { emitHouseEvent } from "@/lib/realtime";
import { formatNepalDate, rupeesToPaisa } from "@/lib/money";
import { getServerAppBaseUrl } from "@/lib/server-url";
import { slugify } from "@/lib/utils";
import type {
  HouseAccount,
  HouseConfig,
  LiveTableCardData,
  SettledBillRecord,
  SettlementMethod,
  SnookerTable,
  TableSession,
  ThemeMode,
} from "@/lib/types";

export const TRIAL_DURATION_DAYS = 2;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 86_400_000; // 48 hours

export class HouseEngineError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = "HOUSE_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function buildTableQrPath(clubSlug: string, tableCode: string): string {
  return `/play/${clubSlug}/${tableCode}`;
}

export async function getDashboardSnapshot(clubId: string, serverNow = new Date()) {
  const store = getStore();
  const baseUrl = getServerAppBaseUrl();

  const [config, clubTables, allSessions] = await Promise.all([
    getClubConfig(clubId),
    store.listClubTables(clubId, false),
    store.listClubSessions(clubId),
  ]);
  if (!config) {
    throw new HouseEngineError("Club workspace not found", 404, "CLUB_NOT_FOUND");
  }

  const openByTable = new Map<string, TableSession>();
  for (const s of allSessions) {
    if (s.status === "active" || s.status === "awaiting_payment") {
      openByTable.set(s.tableId, s);
    }
  }

  const tablesById = new Map<string, SnookerTable>();
  for (const t of clubTables) tablesById.set(t.id, t);

  const tables: LiveTableCardData[] = clubTables.map((t) => {
    const effectiveRpm = t.customRatePerMinutePaisa ?? config.ratePerMinutePaisa;
    const sess = openByTable.get(t.id) || null;
    const qrPath = buildTableQrPath(config.clubSlug, t.tableCode);

    let activeSession: LiveTableCardData["activeSession"] = null;
    if (sess) {
      const elapsedSeconds =
        sess.status === "awaiting_payment" && sess.durationSeconds !== null
          ? sess.durationSeconds
          : Math.max(0, Math.floor((serverNow.getTime() - sess.startedAtMs) / 1000));

      const bill = calculatePayAsYouGoBill(
        {
          ratePerMinutePaisa: sess.ratePerMinutePaisa,
        },
        elapsedSeconds
      );

      activeSession = {
        id: sess.id,
        status: sess.status,
        playerCount: sess.playerCount,
        ratePerMinutePaisa: sess.ratePerMinutePaisa,
        startedAt: sess.startedAt,
        startedAtMs: sess.startedAtMs,
        endRequestedAt: sess.endRequestedAt,
        endedAt: sess.endedAt,
        durationSeconds: elapsedSeconds,
        currentAmountPaisa:
          sess.status === "awaiting_payment" && sess.finalAmountPaisa !== null
            ? sess.finalAmountPaisa
            : bill.totalPaisa,
        rawAmountPaisa: bill.rawChargePaisa,
      };
    }

    return {
      ...t,
      effectiveRatePerMinutePaisa: effectiveRpm,
      effectiveHourlyRatePaisa: perMinuteToHourlyPaisa(effectiveRpm),
      qrPath,
      qrFullUrl: `${baseUrl}${qrPath}`,
      activeSession,
    };
  });

  const queuedBills = tables.filter((t) => t.status === "awaiting_payment" && t.activeSession);
  const endGameRequests = tables.filter(
    (t) => t.status === "active" && Boolean(t.activeSession?.endRequestedAt)
  );

  const ktmToday = formatNepalDate(serverNow);
  const startOfTodayMs = new Date(`${ktmToday}T00:00:00+05:45`).getTime();

  const paidSessions = allSessions
    .filter((s) => s.status === "paid" && s.paidAt)
    .sort((a, b) => new Date(b.paidAt!).getTime() - new Date(a.paidAt!).getTime());

  const todayPaid = paidSessions.filter((s) => new Date(s.paidAt!).getTime() >= startOfTodayMs);

  let todayCashPaisa = 0;
  let todayQrPaisa = 0;
  let todayKhaltiPaisa = 0;
  let todayEsewaPaisa = 0;
  let todayBankQrPaisa = 0;

  for (const s of todayPaid) {
    const amt = Number(s.finalAmountPaisa || 0);
    if (s.paymentMethod === "cash") {
      todayCashPaisa += amt;
    } else {
      todayQrPaisa += amt;
      if (s.paymentMethod === "khalti") todayKhaltiPaisa += amt;
      else if (s.paymentMethod === "esewa") todayEsewaPaisa += amt;
      else todayBankQrPaisa += amt;
    }
  }

  const recentSettled: SettledBillRecord[] = paidSessions.slice(0, 25).map((s) => {
    const tbl = tablesById.get(s.tableId);
    return {
      id: s.id,
      tableId: s.tableId,
      tableNumber: tbl?.tableNumber ?? 0,
      tableName: tbl?.name ?? "Table",
      playerCount: s.playerCount,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationSeconds: s.durationSeconds ?? 0,
      finalAmountPaisa: s.finalAmountPaisa ?? 0,
      paymentMethod: s.paymentMethod || "cash",
      settledByName: s.settledByName,
      paidAt: s.paidAt!,
    };
  });

  return {
    serverTime: serverNow.toISOString(),
    baseUrl,
    config,
    tables,
    queuedBills,
    endGameRequests,
    stats: {
      totalTables: tables.length,
      availableTables: tables.filter((t) => t.status === "available").length,
      activeTables: tables.filter((t) => t.status === "active").length,
      queuedTables: queuedBills.length,
      endRequestCount: endGameRequests.length,
      queuedTotalPaisa: queuedBills.reduce((sum, t) => sum + (t.activeSession?.currentAmountPaisa ?? 0), 0),
      todayCashPaisa,
      todayQrPaisa,
      todayKhaltiPaisa,
      todayEsewaPaisa,
      todayBankQrPaisa,
      todayTotalPaisa: todayCashPaisa + todayQrPaisa,
      todaySettledCount: todayPaid.length,
    },
    recentSettled,
  };
}

export async function startTableSession(params: {
  tableId: string;
  clubId?: string;
  clubSlug?: string;
  playerCount?: number;
  serverNow?: Date;
}): Promise<{ session: TableSession; table: SnookerTable; sessionToken: string }> {
  const now = params.serverNow ?? new Date();
  const safePlayers = Math.min(20, Math.max(1, Math.floor(params.playerCount ?? 2)));
  const store = getStore();

  let resolvedClubId = params.clubId ?? null;
  let preloadedClub: HouseConfig | null = null;
  if (!resolvedClubId && params.clubSlug) {
    preloadedClub = await store.getClubBySlug(params.clubSlug);
    resolvedClubId = preloadedClub?.id ?? null;
  }

  // Batch independent Firestore reads in parallel when clubId is already known
  const [table, configFromClubId] = await Promise.all([
    store.getTable(resolvedClubId, params.tableId),
    !preloadedClub && resolvedClubId ? store.getClubById(resolvedClubId) : Promise.resolve(preloadedClub),
  ]);
  if (!table) {
    throw new HouseEngineError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  const [config, existingOpen] = await Promise.all([
    configFromClubId && configFromClubId.id === table.clubId
      ? Promise.resolve(configFromClubId)
      : store.getClubById(table.clubId),
    store.getOpenSessionForTable(table.id),
  ]);
  if (!config) {
    throw new HouseEngineError("Club workspace not found", 404, "CLUB_NOT_FOUND");
  }

  if (table.status === "active") {
    throw new HouseEngineError(`${table.name} is already active`, 409, "TABLE_ACTIVE");
  }
  if (table.status === "awaiting_payment") {
    throw new HouseEngineError(
      `${table.name} has an unsettled bill in the payment queue. Settle it before starting a new game.`,
      409,
      "TABLE_AWAITING_PAYMENT"
    );
  }

  if (existingOpen) {
    throw new HouseEngineError(`${table.name} was just started by someone else`, 409, "CONCURRENT_START");
  }

  const effectiveRpm = table.customRatePerMinutePaisa ?? config.ratePerMinutePaisa;
  const sessionId = newId("sess");
  const rawToken = randomToken(24);
  const tokenHash = sha256(rawToken);
  const startedAtMs = now.getTime();
  const nowIso = now.toISOString();

  // Batch session creation + table status update in parallel
  const [session, updatedTable] = await Promise.all([
    store.createSession({
      id: sessionId,
      clubId: table.clubId,
      tableId: table.id,
      sessionTokenHash: tokenHash,
      status: "active",
      playerCount: safePlayers,
      ratePerMinutePaisa: effectiveRpm,
      startedAt: nowIso,
      startedAtMs,
      endRequestedAt: null,
      endedAt: null,
      durationSeconds: null,
      finalAmountPaisa: null,
      paymentMethod: null,
      settledByAccountId: null,
      settledByName: null,
      paidAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    store.updateTable(
      table.clubId,
      table.id,
      { status: "active", isVisible: true },
      { endRequestedAt: null, activeSessionId: sessionId },
      table
    ),
  ]);

  emitHouseEvent("table_started", {
    clubId: updatedTable.clubId,
    tableId: updatedTable.id,
    tableNumber: updatedTable.tableNumber,
    tableName: updatedTable.name,
    sessionId: session.id,
    message: `${updatedTable.name} started (${session.playerCount} players)`,
  });

  return { session, table: updatedTable, sessionToken: rawToken };
}

/**
 * Anti-Fraud Player End-Game Request:
 * Players CANNOT stop the timer directly!
 * Keeps status = 'active' and timer ticking, sets `endRequestedAt`,
 * and immediately alerts Manager & Waiter screens (via Cloud Firestore + SSE).
 */
export async function requestEndTableSession(params: {
  sessionId: string;
  serverNow?: Date;
}): Promise<{ session: TableSession; table: SnookerTable }> {
  const now = params.serverNow ?? new Date();
  const store = getStore();

  const session = await store.getSessionById(params.sessionId);
  if (!session) {
    throw new HouseEngineError("Session not found", 404, "SESSION_NOT_FOUND");
  }
  const table = await store.getTable(session.clubId, session.tableId);
  if (!table) {
    throw new HouseEngineError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  if (session.status !== "active") {
    return { session, table };
  }

  const reqTime = session.endRequestedAt || now.toISOString();
  const [updatedSession] = await Promise.all([
    store.updateSession(session.id, { endRequestedAt: reqTime }, session),
    store.updateTable(
      table.clubId,
      table.id,
      {},
      { endRequestedAt: reqTime, activeSessionId: session.id },
      table
    ),
  ]);

  emitHouseEvent("end_game_requested", {
    clubId: table.clubId,
    tableId: table.id,
    tableNumber: table.tableNumber,
    tableName: table.name,
    sessionId: updatedSession.id,
    message: `${table.name} — Player requested End Game! Waiting for confirmation.`,
  });

  return { session: updatedSession, table };
}

/**
 * Manager or Waiter dismisses/rejects an accidental or fraudulent player End-Game request.
 * Timer continues running uninterrupted.
 */
export async function dismissEndGameRequest(params: {
  sessionId: string;
  staffClubId: string;
}): Promise<{ session: TableSession; table: SnookerTable }> {
  const store = getStore();
  const session = await store.getSessionById(params.sessionId);
  if (!session || session.clubId !== params.staffClubId) {
    throw new HouseEngineError("Session not found in your club", 404, "SESSION_NOT_FOUND");
  }
  const table = await store.getTable(session.clubId, session.tableId);
  if (!table) {
    throw new HouseEngineError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  if (session.status !== "active") {
    return { session, table };
  }

  const [updatedSession] = await Promise.all([
    store.updateSession(session.id, { endRequestedAt: null }, session),
    store.updateTable(
      table.clubId,
      table.id,
      {},
      { endRequestedAt: null, activeSessionId: session.id },
      table
    ),
  ]);

  emitHouseEvent("end_game_dismissed", {
    clubId: table.clubId,
    tableId: table.id,
    tableNumber: table.tableNumber,
    tableName: table.name,
    sessionId: updatedSession.id,
    message: `${table.name} — End Game request dismissed; game continues.`,
  });

  return { session: updatedSession, table };
}

/**
 * Staff-Only End Game Approval / Stop Timer:
 * Only authenticated Manager or Waiter for that club can stop the timer,
 * freeze the final bill, and move the table to Checkout (`awaiting_payment`).
 */
export async function endTableSession(params: {
  sessionId: string;
  staffClubId: string | null | undefined;
  serverNow?: Date;
}): Promise<{ session: TableSession; table: SnookerTable }> {
  const now = params.serverNow ?? new Date();
  const store = getStore();

  const session = await store.getSessionById(params.sessionId);
  if (!session) {
    throw new HouseEngineError("Session not found", 404, "SESSION_NOT_FOUND");
  }

  const isAuthorizedClubStaff = Boolean(params.staffClubId && params.staffClubId === session.clubId);
  if (!isAuthorizedClubStaff) {
    throw new HouseEngineError(
      "Only Manager or Waiter can approve End Game and stop the timer.",
      403,
      "STAFF_APPROVAL_REQUIRED"
    );
  }

  const table = await store.getTable(session.clubId, session.tableId);
  if (!table) {
    throw new HouseEngineError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  if (session.status !== "active") {
    return { session, table };
  }

  const durationSeconds = Math.max(0, Math.floor((now.getTime() - session.startedAtMs) / 1000));
  const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, durationSeconds);

  const [updatedSession, updatedTable] = await Promise.all([
    store.updateSession(
      session.id,
      {
        status: "awaiting_payment",
        endRequestedAt: null,
        endedAt: now.toISOString(),
        durationSeconds,
        finalAmountPaisa: bill.totalPaisa,
      },
      session
    ),
    store.updateTable(
      table.clubId,
      table.id,
      { status: "awaiting_payment" },
      { endRequestedAt: null, activeSessionId: session.id },
      table
    ),
  ]);

  emitHouseEvent("table_ended", {
    clubId: updatedTable.clubId,
    tableId: updatedTable.id,
    tableNumber: updatedTable.tableNumber,
    tableName: updatedTable.name,
    sessionId: updatedSession.id,
    message: `${updatedTable.name} ended — Checkout ready`,
  });

  return { session: updatedSession, table: updatedTable };
}

const METHOD_LABELS: Record<SettlementMethod, string> = {
  khalti: "Khalti",
  esewa: "eSewa",
  bank_qr: "Bank / Business QR",
  qr: "QR Pay",
  cash: "Cash",
};

export async function settleTablePayment(params: {
  sessionId: string;
  clubId: string;
  method: SettlementMethod;
  settledBy?: { id: string; fullName: string; role: string } | null;
  serverNow?: Date;
}): Promise<{ session: TableSession; table: SnookerTable }> {
  const now = params.serverNow ?? new Date();
  const store = getStore();

  const session = await store.getSessionById(params.sessionId);
  if (!session || session.clubId !== params.clubId) {
    throw new HouseEngineError("Session not found in your club", 404, "SESSION_NOT_FOUND");
  }

  const table = await store.getTable(session.clubId, session.tableId);
  if (!table) {
    throw new HouseEngineError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  if (session.status === "paid") {
    return { session, table };
  }

  let durationSeconds = session.durationSeconds;
  let finalAmountPaisa = session.finalAmountPaisa;
  let endedAt = session.endedAt;

  if (session.status === "active") {
    endedAt = now.toISOString();
    durationSeconds = Math.max(0, Math.floor((now.getTime() - session.startedAtMs) / 1000));
    const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, durationSeconds);
    finalAmountPaisa = bill.totalPaisa;
  }

  const settledByLabel = params.settledBy
    ? `${params.settledBy.fullName} (${params.settledBy.role === "waiter" ? "Waiter" : "Manager"})`
    : null;

  const [updatedSession, updatedTable] = await Promise.all([
    store.updateSession(
      session.id,
      {
        status: "paid",
        endRequestedAt: null,
        endedAt,
        durationSeconds: durationSeconds ?? 0,
        finalAmountPaisa: finalAmountPaisa ?? 0,
        paymentMethod: params.method,
        settledByAccountId: params.settledBy?.id ?? null,
        settledByName: settledByLabel,
        paidAt: now.toISOString(),
      },
      session
    ),
    store.updateTable(
      table.clubId,
      table.id,
      { status: "available" },
      { endRequestedAt: null, activeSessionId: null },
      table
    ),
  ]);

  const via = METHOD_LABELS[params.method] || params.method;
  const byText = params.settledBy ? ` by ${params.settledBy.fullName}` : "";
  emitHouseEvent("payment_settled", {
    clubId: updatedTable.clubId,
    tableId: updatedTable.id,
    tableNumber: updatedTable.tableNumber,
    tableName: updatedTable.name,
    sessionId: updatedSession.id,
    message: `${updatedTable.name} paid via ${via}${byText} — Table available`,
  });

  return { session: updatedSession, table: updatedTable };
}

export async function updateSessionPlayerCount(
  clubId: string,
  sessionId: string,
  playerCount: number
): Promise<TableSession> {
  const safe = Math.min(20, Math.max(1, Math.floor(playerCount)));
  const store = getStore();
  const session = await store.getSessionById(sessionId);
  if (!session || session.clubId !== clubId) {
    throw new HouseEngineError("Session not found in your club", 404, "SESSION_NOT_FOUND");
  }
  const updated = await store.updateSession(sessionId, { playerCount: safe }, session);
  emitHouseEvent("table_updated", { clubId, tableId: updated.tableId, sessionId: updated.id });
  return updated;
}

export async function getLivePlayerSession(sessionId: string, serverNow = new Date()) {
  const store = getStore();
  const session = await store.getSessionById(sessionId);
  if (!session) return null;
  const [table, config] = await Promise.all([
    store.getTable(session.clubId, session.tableId),
    getClubConfig(session.clubId),
  ]);
  if (!table || !config) return null;

  const elapsedSeconds =
    session.status !== "active" && session.durationSeconds !== null
      ? session.durationSeconds
      : Math.max(0, Math.floor((serverNow.getTime() - session.startedAtMs) / 1000));

  const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, elapsedSeconds);

  const { sessionTokenHash: _hidden, ...safeSession } = session;
  void _hidden;

  return {
    serverTime: serverNow.toISOString(),
    clubId: config.id,
    clubName: config.clubName,
    clubSlug: config.clubSlug,
    paymentQrs: {
      esewaQrImage: config.esewaQrImage,
      khaltiQrImage: config.khaltiQrImage,
      bankQrImage: config.bankQrImage,
    },
    table: {
      id: table.id,
      tableCode: table.tableCode,
      tableNumber: table.tableNumber,
      name: table.name,
      status: table.status,
    },
    session: safeSession,
    elapsedSeconds,
    bill: {
      ...bill,
      totalPaisa:
        session.status !== "active" && session.finalAmountPaisa !== null
          ? session.finalAmountPaisa
          : bill.totalPaisa,
    },
  };
}

export async function updateClubThemeMode(clubId: string, theme: ThemeMode): Promise<HouseConfig> {
  const cfg = await getStore().updateClub(clubId, { theme });
  emitHouseEvent("vault_updated", { clubId, payload: { theme } });
  return cfg;
}

export interface TableConfigUpdateInput {
  tableId: string;
  name?: string;
  customRatePerMinutePaisa?: number | null;
  ratePerMin?: number | null;
  ratePerHr?: number | null;
  customQrImage?: string | null;
}

function resolveCustomRatePaisa(input: {
  customRatePerMinutePaisa?: number | null;
  ratePerMin?: number | null;
  ratePerHr?: number | null;
}): number | null | undefined {
  if (input.customRatePerMinutePaisa !== undefined) {
    return input.customRatePerMinutePaisa;
  }
  if (input.ratePerMin !== undefined) {
    return input.ratePerMin === null ? null : rupeesToPaisa(Math.max(0, input.ratePerMin));
  }
  if (input.ratePerHr !== undefined) {
    return input.ratePerHr === null
      ? null
      : hourlyToPerMinutePaisa(rupeesToPaisa(Math.max(0, input.ratePerHr)));
  }
  return undefined;
}

export async function updateVaultSettings(
  clubId: string,
  input: {
    clubName?: string;
    activeTableCount?: number;
    ratePerMinutePaisa?: number;
    esewaQrImage?: string | null;
    khaltiQrImage?: string | null;
    bankQrImage?: string | null;
    theme?: ThemeMode;
    applyDefaultRateToAll?: boolean;
    tables?: TableConfigUpdateInput[];
  }
): Promise<HouseConfig> {
  const store = getStore();
  const existingClub = await store.getClubById(clubId);
  if (!existingClub) {
    throw new HouseEngineError("Club workspace not found", 404, "CLUB_NOT_FOUND");
  }

  let nextSlug: string | undefined;
  if (input.clubName?.trim() && input.clubName.trim() !== existingClub.clubName) {
    const baseSlug = slugify(input.clubName.trim()) || existingClub.clubSlug;
    let candidate = baseSlug;
    let suffix = 2;
    while (await store.clubSlugExists(candidate, clubId)) {
      candidate = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    nextSlug = candidate;
  }

  const updated = await store.updateClub(clubId, {
    clubName: input.clubName?.trim() || undefined,
    clubSlug: nextSlug,
    activeTableCount: input.activeTableCount,
    ratePerMinutePaisa: input.ratePerMinutePaisa,
    esewaQrImage: input.esewaQrImage,
    khaltiQrImage: input.khaltiQrImage,
    bankQrImage: input.bankQrImage,
    theme: input.theme,
  });

  const postOps: Promise<unknown>[] = [];
  if (input.clubName?.trim()) {
    postOps.push(store.updateAccountsClubName(clubId, input.clubName.trim()));
  }
  if (typeof input.activeTableCount === "number") {
    postOps.push(store.syncClubTableCount(clubId, input.activeTableCount));
  }
  if (postOps.length > 0) {
    await Promise.all(postOps);
  }

  // Apply per-table custom names/rates and/or reset all tables to club default rate
  if (input.applyDefaultRateToAll || (input.tables && input.tables.length > 0)) {
    const clubTables = await store.listClubTables(clubId, true);
    const byIdOrCode = new Map<string, SnookerTable>();
    for (const t of clubTables) {
      byIdOrCode.set(t.id, t);
      byIdOrCode.set(t.tableCode, t);
    }

    const patchByTableId = new Map<string, { table: SnookerTable; name?: string; customRate?: number | null }>();

    if (input.applyDefaultRateToAll) {
      for (const t of clubTables) {
        if (t.customRatePerMinutePaisa !== null) {
          patchByTableId.set(t.id, { table: t, customRate: null });
        }
      }
    }

    if (input.tables && input.tables.length > 0) {
      for (const item of input.tables) {
        const target = byIdOrCode.get(item.tableId);
        if (!target) continue;
        const prev = patchByTableId.get(target.id) ?? { table: target };
        const trimmedName = item.name?.trim();
        if (trimmedName) {
          prev.name = trimmedName;
        }
        if (!input.applyDefaultRateToAll) {
          const resolvedRate = resolveCustomRatePaisa(item);
          if (resolvedRate !== undefined) {
            prev.customRate = resolvedRate;
          }
        }
        patchByTableId.set(target.id, prev);
      }
    }

    if (patchByTableId.size > 0) {
      await store.batchUpdateTables(
        clubId,
        Array.from(patchByTableId.values()).map(({ table, name, customRate }) => ({
          tableId: table.id,
          patch: {
            name,
            customRatePerMinutePaisa: customRate,
          },
          knownTable: table,
        }))
      );
    }
  }

  emitHouseEvent("vault_updated", { clubId, message: "Vault settings updated" });
  return updated;
}

export async function updateTableConfig(
  clubId: string,
  input: TableConfigUpdateInput
): Promise<SnookerTable> {
  const store = getStore();
  const existing = await store.getTable(clubId, input.tableId);
  if (!existing) {
    throw new HouseEngineError("Table not found in your club", 404, "TABLE_NOT_FOUND");
  }
  const resolvedRate = resolveCustomRatePaisa(input);
  const updated = await store.updateTable(
    clubId,
    existing.id,
    {
      name: input.name?.trim() || undefined,
      customRatePerMinutePaisa: resolvedRate,
      customQrImage: input.customQrImage,
    },
    undefined,
    existing
  );

  emitHouseEvent("table_updated", {
    clubId,
    tableId: updated.id,
    tableNumber: updated.tableNumber,
    tableName: updated.name,
  });

  return updated;
}

export async function updateTablesBatchConfig(
  clubId: string,
  items: TableConfigUpdateInput[]
): Promise<SnookerTable[]> {
  const store = getStore();
  const clubTables = await store.listClubTables(clubId, true);
  const byIdOrCode = new Map<string, SnookerTable>();
  for (const t of clubTables) {
    byIdOrCode.set(t.id, t);
    byIdOrCode.set(t.tableCode, t);
  }

  const entries: Array<{
    tableId: string;
    patch: {
      name?: string;
      customRatePerMinutePaisa?: number | null;
      customQrImage?: string | null;
    };
    knownTable: SnookerTable;
  }> = [];

  for (const item of items) {
    const existing = byIdOrCode.get(item.tableId);
    if (!existing) {
      throw new HouseEngineError(`Table not found in your club: ${item.tableId}`, 404, "TABLE_NOT_FOUND");
    }
    const resolvedRate = resolveCustomRatePaisa(item);
    entries.push({
      tableId: existing.id,
      patch: {
        name: item.name?.trim() || undefined,
        customRatePerMinutePaisa: resolvedRate,
        customQrImage: item.customQrImage,
      },
      knownTable: existing,
    });
  }

  const updatedTables = await store.batchUpdateTables(clubId, entries);
  emitHouseEvent("vault_updated", { clubId, message: "Table names & rates updated" });
  return updatedTables;
}

// ============================================================
// Platform Owner (Hridaya Adhikari) Account & Subscription Engine
// Strictly scoped to accounts & subscriptions — zero club data or password access.
// ============================================================

export async function listAllManagedAccounts(nowMs = Date.now()): Promise<HouseAccount[]> {
  return getStore().listManagedAccounts(nowMs);
}

export async function manageAccountSubscription(params: {
  accountId: string;
  action: "approve" | "extend_1m" | "extend_3m" | "extend_1y" | "suspend" | "activate" | "delete";
  ownerEmail: string;
  serverNow?: Date;
}): Promise<HouseAccount | null> {
  const now = params.serverNow ?? new Date();
  const store = getStore();

  const current = await store.getAccountById(params.accountId, now.getTime());
  if (!current) {
    throw new HouseEngineError("Account not found", 404, "ACCOUNT_NOT_FOUND");
  }
  if (current.role === "platform_owner") {
    throw new HouseEngineError("Cannot modify Platform Owner account", 400, "PROTECTED_ACCOUNT");
  }

  if (params.action === "delete") {
    if (current.clubId) {
      emitHouseEvent("account_locked", {
        clubId: current.clubId,
        accountId: params.accountId,
        message: "Your account has been removed by the Platform Owner.",
      });
    }
    const { clubId } = await store.deleteAccount(params.accountId);
    if (clubId) {
      const remaining = await store.countAccountsInClub(clubId);
      if (remaining === 0) {
        await store.deleteClub(clubId);
      }
    }
    return null;
  }

  let updatedStored;
  if (params.action === "suspend") {
    updatedStored = await store.updateAccount(
      params.accountId,
      {
        status: "suspended",
        incrementSessionVersion: true,
      },
      now.getTime()
    );
  } else if (params.action === "activate") {
    const exp = current.subscriptionExpiresAt || new Date(now.getTime() + TRIAL_DURATION_MS).toISOString();
    const tier = current.subscriptionTier === "none" ? "trial" : current.subscriptionTier;
    updatedStored = await store.updateAccount(
      params.accountId,
      {
        status: "active",
        subscriptionTier: tier,
        approvedAt: current.approvedAt ?? now.toISOString(),
        approvedBy: current.approvedBy ?? params.ownerEmail,
        subscriptionExpiresAt: exp,
      },
      now.getTime()
    );
  } else if (params.action === "approve") {
    const trialExpiry = new Date(now.getTime() + TRIAL_DURATION_MS).toISOString();
    updatedStored = await store.updateAccount(
      params.accountId,
      {
        status: "active",
        subscriptionTier: "trial",
        approvedAt: current.approvedAt ?? now.toISOString(),
        approvedBy: params.ownerEmail,
        subscriptionExpiresAt: trialExpiry,
      },
      now.getTime()
    );
  } else {
    const daysToAdd =
      params.action === "extend_1y"
        ? 365
        : params.action === "extend_3m"
        ? 90
        : 30;
    const baseMs = Math.max(
      now.getTime(),
      current.subscriptionExpiresAt ? new Date(current.subscriptionExpiresAt).getTime() : now.getTime()
    );
    const nextExpiry = new Date(baseMs + daysToAdd * 86_400_000).toISOString();
    updatedStored = await store.updateAccount(
      params.accountId,
      {
        status: "active",
        subscriptionTier: "paid",
        approvedAt: current.approvedAt ?? now.toISOString(),
        approvedBy: params.ownerEmail,
        subscriptionExpiresAt: nextExpiry,
      },
      now.getTime()
    );
  }

  const { passwordHash: _pw, ...mapped } = updatedStored;
  void _pw;

  if (params.action === "suspend") {
    emitHouseEvent("account_locked", {
      clubId: mapped.clubId ?? undefined,
      accountId: mapped.id,
      message: "Your account has been locked by the Platform Owner. You have been signed out.",
    });
  }

  return mapped;
}
