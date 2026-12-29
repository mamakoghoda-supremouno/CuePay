import { getClubConfig, getStore, newId } from "@/lib/db";
import {
  calculateMenuSubtotalPaisa,
  calculatePayAsYouGoBill,
  calculatePoolFrameBill,
  formatCompactNprAmount,
  hourlyToPerMinutePaisa,
  normalizeMenuItems,
  perMinuteToHourlyPaisa,
  resolveTableBillingType,
} from "@/lib/billing";
import { randomToken, sha256 } from "@/lib/crypto";
import { emitHouseEvent } from "@/lib/realtime";
import { formatNepalDate, formatNpr, rupeesToPaisa } from "@/lib/money";
import { sendClubPushNotification } from "@/lib/push";
import { getServerAppBaseUrl } from "@/lib/server-url";
import { slugify } from "@/lib/utils";
import type {
  ClubExpense,
  CreditCustomer,
  CreditLedgerEntry,
  CreditRepaymentMethod,
  ExpensePeriod,
  HouseAccount,
  HouseConfig,
  LiveTableCardData,
  MenuBillItem,
  PaidNowMethod,
  PnlSummary,
  SettledBillRecord,
  SettlementMethod,
  SnookerTable,
  TableMode,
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

function computeSessionCharges(sess: TableSession, elapsedSeconds: number) {
  const menuItems = sess.menuItems || [];
  const menuSubtotalPaisa = calculateMenuSubtotalPaisa(menuItems);
  const isFrameBilling = sess.billingType === "frame";
  const computedPlayFeePaisa = isFrameBilling
    ? calculatePoolFrameBill(sess.ratePerFramePaisa, sess.framesPlayed).totalPaisa
    : calculatePayAsYouGoBill({ ratePerMinutePaisa: sess.ratePerMinutePaisa }, elapsedSeconds).totalPaisa;

  const breakdownText = isFrameBilling
    ? calculatePoolFrameBill(sess.ratePerFramePaisa, sess.framesPlayed).breakdownText
    : calculatePayAsYouGoBill({ ratePerMinutePaisa: sess.ratePerMinutePaisa }, elapsedSeconds).breakdownText;

  const playCostPaisa =
    sess.status !== "active" && sess.playFeePaisa !== null
      ? sess.playFeePaisa
      : computedPlayFeePaisa;

  const totalPaisa =
    sess.status !== "active" && sess.finalAmountPaisa !== null
      ? sess.finalAmountPaisa
      : playCostPaisa + menuSubtotalPaisa;

  return {
    menuItems,
    menuSubtotalPaisa,
    playCostPaisa,
    totalPaisa,
    breakdownText,
  };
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
    const billingType = resolveTableBillingType(t);
    const effectiveRpm = t.customRatePerMinutePaisa ?? config.ratePerMinutePaisa;
    const effectiveRpf = t.customRatePerFramePaisa ?? config.ratePerFramePaisa;
    const sess = openByTable.get(t.id) || null;
    const qrPath = buildTableQrPath(config.clubSlug, t.tableCode);

    let activeSession: LiveTableCardData["activeSession"] = null;
    if (sess) {
      const elapsedSeconds =
        sess.status === "awaiting_payment" && sess.durationSeconds !== null
          ? sess.durationSeconds
          : Math.max(0, Math.floor((serverNow.getTime() - sess.startedAtMs) / 1000));

      const charges = computeSessionCharges(sess, elapsedSeconds);

      activeSession = {
        id: sess.id,
        status: sess.status,
        mode: sess.mode,
        billingType: sess.billingType,
        sessionNumber: sess.sessionNumber,
        playerCount: sess.playerCount,
        ratePerMinutePaisa: sess.ratePerMinutePaisa,
        ratePerFramePaisa: sess.ratePerFramePaisa,
        framesPlayed: sess.framesPlayed,
        menuItems: charges.menuItems,
        menuSubtotalPaisa: charges.menuSubtotalPaisa,
        playCostPaisa: charges.playCostPaisa,
        startedAt: sess.startedAt,
        startedAtMs: sess.startedAtMs,
        endRequestedAt: sess.endRequestedAt,
        endedAt: sess.endedAt,
        durationSeconds: elapsedSeconds,
        currentAmountPaisa: charges.totalPaisa,
        rawAmountPaisa: charges.playCostPaisa,
      };
    }

    return {
      ...t,
      billingType,
      effectiveRatePerMinutePaisa: effectiveRpm,
      effectiveHourlyRatePaisa: perMinuteToHourlyPaisa(effectiveRpm),
      effectiveRatePerFramePaisa: effectiveRpf,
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
  let todayCreditPaisa = 0;

  for (const s of todayPaid) {
    const amt = Number(s.finalAmountPaisa || 0);
    if (s.paymentMethod === "cash") {
      todayCashPaisa += amt;
    } else if (s.paymentMethod === "credit") {
      todayCreditPaisa += amt;
    } else if (s.paymentMethod === "split") {
      const paidNow = Math.max(0, Math.min(amt, Number(s.paidNowPaisa || 0)));
      const creditPart = Math.max(0, Number(s.creditAmountPaisa ?? amt - paidNow));
      todayCreditPaisa += creditPart;
      if (s.paidNowMethod === "cash" || !s.paidNowMethod) {
        todayCashPaisa += paidNow;
      } else {
        todayQrPaisa += paidNow;
        if (s.paidNowMethod === "khalti") todayKhaltiPaisa += paidNow;
        else if (s.paidNowMethod === "esewa") todayEsewaPaisa += paidNow;
        else todayBankQrPaisa += paidNow;
      }
    } else {
      todayQrPaisa += amt;
      if (s.paymentMethod === "khalti") todayKhaltiPaisa += amt;
      else if (s.paymentMethod === "esewa") todayEsewaPaisa += amt;
      else todayBankQrPaisa += amt;
    }
  }

  const recentSettled: SettledBillRecord[] = paidSessions.slice(0, 25).map((s) => {
    const tbl = tablesById.get(s.tableId);
    const menuSub = s.menuSubtotalPaisa ?? calculateMenuSubtotalPaisa(s.menuItems);
    const finalAmt = s.finalAmountPaisa ?? 0;
    const playFee = s.playFeePaisa ?? Math.max(0, finalAmt - menuSub);
    return {
      id: s.id,
      tableId: s.tableId,
      tableNumber: tbl?.tableNumber ?? 0,
      tableName: tbl?.name ?? "Table",
      mode: s.mode,
      billingType: s.billingType,
      sessionNumber: s.sessionNumber,
      playerCount: s.playerCount,
      framesPlayed: s.framesPlayed,
      menuItems: s.menuItems || [],
      menuSubtotalPaisa: menuSub,
      playFeePaisa: playFee,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationSeconds: s.durationSeconds ?? 0,
      finalAmountPaisa: finalAmt,
      paymentMethod: s.paymentMethod || "cash",
      paidNowPaisa: s.paidNowPaisa ?? null,
      paidNowMethod: s.paidNowMethod ?? null,
      creditAmountPaisa: s.creditAmountPaisa ?? null,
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
      todayCreditPaisa,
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

  const [config, clubSessions] = await Promise.all([
    configFromClubId && configFromClubId.id === table.clubId
      ? Promise.resolve(configFromClubId)
      : store.getClubById(table.clubId),
    store.listClubSessions(table.clubId),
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

  const tableSessions = clubSessions.filter((s) => s.tableId === table.id);
  const existingOpen = tableSessions.find((s) => s.status === "active" || s.status === "awaiting_payment");
  if (existingOpen) {
    throw new HouseEngineError(`${table.name} was just started by someone else`, 409, "CONCURRENT_START");
  }

  const billingType = resolveTableBillingType(table);
  const effectiveRpm = table.customRatePerMinutePaisa ?? config.ratePerMinutePaisa;
  const effectiveRpf = table.customRatePerFramePaisa ?? config.ratePerFramePaisa;
  const sessionNumber = tableSessions.length + 1;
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
      mode: table.mode,
      billingType,
      sessionNumber,
      playerCount: safePlayers,
      ratePerMinutePaisa: effectiveRpm,
      ratePerFramePaisa: effectiveRpf,
      framesPlayed: 1,
      menuItems: [],
      menuSubtotalPaisa: 0,
      playFeePaisa: null,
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

  const modeLabel = updatedTable.mode === "pool" ? "Pool" : "Snooker";
  const rateText =
    billingType === "frame"
      ? `NPR ${formatCompactNprAmount(effectiveRpf)}/frame`
      : `NPR ${formatCompactNprAmount(effectiveRpm)}/min`;
  const startMessage = `${updatedTable.name} (${modeLabel}) started • ${rateText}`;

  emitHouseEvent("table_started", {
    clubId: updatedTable.clubId,
    tableId: updatedTable.id,
    tableNumber: updatedTable.tableNumber,
    tableName: updatedTable.name,
    sessionId: session.id,
    message: startMessage,
  });

  // Send real high-priority OS-level Web Push notifications to all installed manager devices for this club
  try {
    const pushRes = await sendClubPushNotification(updatedTable.clubId, {
      title: "CuePay — Game Started",
      body: startMessage,
      eventType: "start",
      tag: `start-${updatedTable.id}-${Date.now()}`,
      tableId: updatedTable.id,
      sessionId: session.id,
      url: `/dashboard?checkoutTable=${encodeURIComponent(updatedTable.id)}`,
      silent: false,
      requireInteraction: true,
      vibrate: [250, 100, 250, 100, 250],
    });
    if (!pushRes.configured) {
      console.warn("[CuePay Push Start] Skipped: VAPID keys are not configured.");
    } else if (pushRes.total === 0) {
      console.warn(`[CuePay Push Start] No device subscriptions registered for club ${updatedTable.clubId}.`);
    } else if (pushRes.errors.length > 0) {
      console.error("[CuePay Push Start] Partial/failed delivery:", pushRes.errors);
    }
  } catch (err) {
    console.error("[CuePay Push Start Dispatch Error]", err);
  }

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

  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - updatedSession.startedAtMs) / 1000));
  const charges = computeSessionCharges(updatedSession, elapsedSeconds);
  const modeLabel = updatedSession.mode === "pool" ? "Pool" : "Snooker";
  const billLabel = formatNpr(charges.totalPaisa);

  const endRequestBody = `${table.name} (${modeLabel}) requested to end game • Bill: ${billLabel}`;

  emitHouseEvent("end_game_requested", {
    clubId: table.clubId,
    tableId: table.id,
    tableNumber: table.tableNumber,
    tableName: table.name,
    sessionId: updatedSession.id,
    message: endRequestBody,
  });

  // Send real high-priority OS-level Web Push notifications to all installed manager devices for this club
  try {
    const pushRes = await sendClubPushNotification(table.clubId, {
      title: "CuePay — End Game Request",
      body: endRequestBody,
      eventType: "end",
      tag: `end-${table.id}-${Date.now()}`,
      tableId: table.id,
      sessionId: updatedSession.id,
      url: `/dashboard?checkoutTable=${encodeURIComponent(table.id)}`,
      silent: false,
      requireInteraction: true,
      vibrate: [250, 100, 250, 100, 250],
    });
    if (!pushRes.configured) {
      console.warn("[CuePay Push End] Skipped: VAPID keys are not configured.");
    } else if (pushRes.total === 0) {
      console.warn(`[CuePay Push End] No device subscriptions registered for club ${table.clubId}.`);
    } else if (pushRes.errors.length > 0) {
      console.error("[CuePay Push End] Partial/failed delivery:", pushRes.errors);
    }
  } catch (err) {
    console.error("[CuePay Push Dispatch Error]", err);
  }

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
  const menuSubtotalPaisa = calculateMenuSubtotalPaisa(session.menuItems);
  const playFeePaisa =
    session.billingType === "frame"
      ? calculatePoolFrameBill(session.ratePerFramePaisa, session.framesPlayed).totalPaisa
      : calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, durationSeconds).totalPaisa;
  const finalAmountPaisa = playFeePaisa + menuSubtotalPaisa;

  const [updatedSession, updatedTable] = await Promise.all([
    store.updateSession(
      session.id,
      {
        status: "awaiting_payment",
        endRequestedAt: null,
        endedAt: now.toISOString(),
        durationSeconds,
        playFeePaisa,
        menuSubtotalPaisa,
        finalAmountPaisa,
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
  credit: "Credit / Khata",
  split: "Split (Pay Now + Credit)",
};

export async function settleTablePayment(params: {
  sessionId: string;
  clubId: string;
  method: SettlementMethod;
  split?: {
    paidNowPaisa: number;
    paidNowMethod: PaidNowMethod;
  };
  credit?: {
    customerId?: string;
    newCustomerName?: string;
    newCustomerPhone?: string | null;
    authorizedBy?: string | null;
    note?: string | null;
  };
  settledBy?: { id: string; fullName: string; role: string } | null;
  serverNow?: Date;
}): Promise<{
  session: TableSession;
  table: SnookerTable;
  creditCustomer?: CreditCustomer;
  creditEntry?: CreditLedgerEntry;
}> {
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
  let playFeePaisa = session.playFeePaisa;
  const menuSubtotalPaisa = calculateMenuSubtotalPaisa(session.menuItems);
  let finalAmountPaisa = session.finalAmountPaisa;
  let endedAt = session.endedAt;

  if (session.status === "active") {
    endedAt = now.toISOString();
    durationSeconds = Math.max(0, Math.floor((now.getTime() - session.startedAtMs) / 1000));
    playFeePaisa =
      session.billingType === "frame"
        ? calculatePoolFrameBill(session.ratePerFramePaisa, session.framesPlayed).totalPaisa
        : calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, durationSeconds).totalPaisa;
    finalAmountPaisa = playFeePaisa + menuSubtotalPaisa;
  } else {
    if (playFeePaisa === null) {
      playFeePaisa =
        session.billingType === "frame"
          ? calculatePoolFrameBill(session.ratePerFramePaisa, session.framesPlayed).totalPaisa
          : calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, durationSeconds ?? 0).totalPaisa;
    }
    finalAmountPaisa = playFeePaisa + menuSubtotalPaisa;
  }

  const settledByLabel = params.settledBy
    ? `${params.settledBy.fullName} (${params.settledBy.role === "waiter" ? "Waiter" : "Manager"})`
    : null;

  const safeFinalAmount = finalAmountPaisa ?? 0;
  const isSplit = params.method === "split";
  const usesCredit = params.method === "credit" || isSplit;

  let splitPaidNowPaisa: number | null = null;
  let splitPaidNowMethod: PaidNowMethod | null = null;
  let creditAmountPaisa = 0;

  if (isSplit) {
    const rawPaidNow = Math.round(Number(params.split?.paidNowPaisa ?? 0));
    if (!Number.isInteger(rawPaidNow) || rawPaidNow <= 0) {
      throw new HouseEngineError(
        "Enter an Amount Paid Now greater than NPR 0 for Split Payment.",
        400,
        "INVALID_SPLIT_AMOUNT"
      );
    }
    if (rawPaidNow >= safeFinalAmount) {
      throw new HouseEngineError(
        `Amount Paid Now must be less than the total bill (${formatNpr(safeFinalAmount)}). Use Paid in Full instead.`,
        400,
        "SPLIT_EXCEEDS_TOTAL"
      );
    }
    splitPaidNowPaisa = rawPaidNow;
    splitPaidNowMethod = params.split?.paidNowMethod ?? "cash";
    creditAmountPaisa = safeFinalAmount - rawPaidNow;
  } else if (params.method === "credit") {
    splitPaidNowPaisa = 0;
    creditAmountPaisa = safeFinalAmount;
  } else {
    splitPaidNowPaisa = safeFinalAmount;
    creditAmountPaisa = 0;
  }

  let resolvedCustomer: CreditCustomer | undefined;
  let createdCreditEntry: CreditLedgerEntry | undefined;

  if (usesCredit) {
    const customerId = params.credit?.customerId?.trim();
    const newName = params.credit?.newCustomerName?.trim();
    const newPhone = params.credit?.newCustomerPhone?.trim() || null;

    if (customerId) {
      const existing = await store.getCreditCustomer(params.clubId, customerId);
      if (!existing) {
        throw new HouseEngineError("Selected Credit / Khata customer was not found.", 404, "CREDIT_CUSTOMER_NOT_FOUND");
      }
      resolvedCustomer = existing;
    } else if (newName) {
      resolvedCustomer = await createClubCreditCustomer(params.clubId, {
        name: newName,
        phone: newPhone,
        serverNow: now,
      });
    } else {
      throw new HouseEngineError(
        "Please select an existing customer or enter a new customer name for Credit / Khata.",
        400,
        "CREDIT_CUSTOMER_REQUIRED"
      );
    }
  }

  const nowIso = now.toISOString();

  const creditWrites: Promise<unknown>[] = [];
  if (usesCredit && resolvedCustomer) {
    const previousBalancePaisa = resolvedCustomer.balancePaisa;
    const nextTotalCredit = resolvedCustomer.totalCreditPaisa + creditAmountPaisa;
    const nextBalance = Math.max(0, nextTotalCredit - resolvedCustomer.totalPaidPaisa);
    const nextEntryCount = resolvedCustomer.entryCount + 1;
    const authorizedBy =
      params.credit?.authorizedBy?.trim() ||
      params.settledBy?.fullName?.trim() ||
      settledByLabel ||
      null;
    const note = params.credit?.note?.trim() || null;
    const entry: CreditLedgerEntry = {
      id: newId("kht"),
      clubId: params.clubId,
      customerId: resolvedCustomer.id,
      customerName: resolvedCustomer.name,
      type: "credit_bill",
      amountPaisa: creditAmountPaisa,
      previousBalancePaisa,
      balanceAfterPaisa: nextBalance,
      createdAt: nowIso,
      recordedByName: settledByLabel,
      authorizedBy,
      note,
      sessionId: session.id,
      sessionNumber: session.sessionNumber,
      tableId: table.id,
      tableName: table.name,
      mode: session.mode,
      billingType: session.billingType,
      durationSeconds: durationSeconds ?? 0,
      ratePerMinutePaisa: session.ratePerMinutePaisa,
      framesPlayed: session.framesPlayed,
      ratePerFramePaisa: session.ratePerFramePaisa,
      menuItems: session.menuItems || [],
      menuSubtotalPaisa,
      playFeePaisa: playFeePaisa ?? 0,
      paymentMethod: null,
      totalBillPaisa: safeFinalAmount,
      paidNowPaisa: isSplit ? splitPaidNowPaisa : 0,
      paidNowMethod: isSplit ? splitPaidNowMethod : null,
    };
    createdCreditEntry = entry;
    creditWrites.push(
      store.addCreditEntry(entry),
      store
        .updateCreditCustomer(
          params.clubId,
          resolvedCustomer.id,
          {
            totalCreditPaisa: nextTotalCredit,
            balancePaisa: nextBalance,
            entryCount: nextEntryCount,
            lastActivityAt: nowIso,
          },
          resolvedCustomer
        )
        .then((updatedCust) => {
          resolvedCustomer = updatedCust;
        })
    );
  }

  const [updatedSession, updatedTable] = await Promise.all([
    store.updateSession(
      session.id,
      {
        status: "paid",
        endRequestedAt: null,
        endedAt,
        durationSeconds: durationSeconds ?? 0,
        playFeePaisa,
        menuSubtotalPaisa,
        finalAmountPaisa: safeFinalAmount,
        paymentMethod: params.method,
        paidNowPaisa: splitPaidNowPaisa,
        paidNowMethod: splitPaidNowMethod,
        creditAmountPaisa,
        settledByAccountId: params.settledBy?.id ?? null,
        settledByName: settledByLabel,
        paidAt: nowIso,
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
    ...creditWrites,
  ]);

  const via =
    isSplit && resolvedCustomer && splitPaidNowPaisa
      ? `Split (${formatNpr(splitPaidNowPaisa)} ${METHOD_LABELS[splitPaidNowMethod || "cash"]} + ${formatNpr(creditAmountPaisa)} Credit to ${resolvedCustomer.name})`
      : params.method === "credit" && resolvedCustomer
      ? `Credit / Khata (${resolvedCustomer.name})`
      : METHOD_LABELS[params.method] || params.method;
  const byText = params.settledBy ? ` by ${params.settledBy.fullName}` : "";
  emitHouseEvent("payment_settled", {
    clubId: updatedTable.clubId,
    tableId: updatedTable.id,
    tableNumber: updatedTable.tableNumber,
    tableName: updatedTable.name,
    sessionId: updatedSession.id,
    message: `${updatedTable.name} settled via ${via}${byText} — Table available`,
  });

  if (usesCredit && resolvedCustomer) {
    emitHouseEvent("credit_updated", {
      clubId: updatedTable.clubId,
      message: `Added ${formatNpr(creditAmountPaisa)} to ${resolvedCustomer.name}'s Credit / Khata`,
    });
  }

  return {
    session: updatedSession,
    table: updatedTable,
    creditCustomer: resolvedCustomer,
    creditEntry: createdCreditEntry,
  };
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

export async function updateSessionFrames(
  clubId: string,
  sessionId: string,
  framesPlayed: number
): Promise<TableSession> {
  const safeFrames = Math.min(999, Math.max(1, Math.floor(framesPlayed)));
  const store = getStore();
  const session = await store.getSessionById(sessionId);
  if (!session || session.clubId !== clubId) {
    throw new HouseEngineError("Session not found in your club", 404, "SESSION_NOT_FOUND");
  }
  if (session.status === "paid") {
    throw new HouseEngineError("Cannot update frames on a settled session", 409, "SESSION_PAID");
  }

  const patch: { framesPlayed: number; playFeePaisa?: number; finalAmountPaisa?: number } = {
    framesPlayed: safeFrames,
  };
  if (session.status === "awaiting_payment" && session.billingType === "frame") {
    const playFeePaisa = calculatePoolFrameBill(session.ratePerFramePaisa, safeFrames).totalPaisa;
    const menuSubtotalPaisa = calculateMenuSubtotalPaisa(session.menuItems);
    patch.playFeePaisa = playFeePaisa;
    patch.finalAmountPaisa = playFeePaisa + menuSubtotalPaisa;
  }

  const updated = await store.updateSession(sessionId, patch, session);
  emitHouseEvent("table_updated", { clubId, tableId: updated.tableId, sessionId: updated.id });
  return updated;
}

export async function updateSessionMenuItems(
  clubId: string,
  sessionId: string,
  items: Array<{ id?: string; name: string; qty: number; ratePaisa: number }>
): Promise<TableSession> {
  const store = getStore();
  const session = await store.getSessionById(sessionId);
  if (!session || session.clubId !== clubId) {
    throw new HouseEngineError("Session not found in your club", 404, "SESSION_NOT_FOUND");
  }
  if (session.status === "paid") {
    throw new HouseEngineError("Cannot modify menu items on a settled session", 409, "SESSION_PAID");
  }

  const menuItems: MenuBillItem[] = normalizeMenuItems(items);
  const menuSubtotalPaisa = calculateMenuSubtotalPaisa(menuItems);

  const patch: {
    menuItems: MenuBillItem[];
    menuSubtotalPaisa: number;
    playFeePaisa?: number;
    finalAmountPaisa?: number;
  } = {
    menuItems,
    menuSubtotalPaisa,
  };

  if (session.status === "awaiting_payment") {
    const playFeePaisa =
      session.playFeePaisa !== null
        ? session.playFeePaisa
        : session.billingType === "frame"
        ? calculatePoolFrameBill(session.ratePerFramePaisa, session.framesPlayed).totalPaisa
        : calculatePayAsYouGoBill({ ratePerMinutePaisa: session.ratePerMinutePaisa }, session.durationSeconds ?? 0)
            .totalPaisa;
    patch.playFeePaisa = playFeePaisa;
    patch.finalAmountPaisa = playFeePaisa + menuSubtotalPaisa;
  }

  const updated = await store.updateSession(sessionId, patch, session);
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

  const charges = computeSessionCharges(session, elapsedSeconds);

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
      mode: table.mode,
      billingType: resolveTableBillingType(table),
      status: table.status,
    },
    session: safeSession,
    elapsedSeconds,
    bill: {
      rawChargePaisa: charges.playCostPaisa,
      playCostPaisa: charges.playCostPaisa,
      menuSubtotalPaisa: charges.menuSubtotalPaisa,
      totalPaisa: charges.totalPaisa,
      breakdownText: charges.breakdownText,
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
  mode?: TableMode;
  customRatePerMinutePaisa?: number | null;
  customRatePerFramePaisa?: number | null;
  ratePerMin?: number | null;
  ratePerHr?: number | null;
  ratePerFrame?: number | null;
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

function resolveCustomRatePerFramePaisa(input: {
  customRatePerFramePaisa?: number | null;
  ratePerFrame?: number | null;
}): number | null | undefined {
  if (input.customRatePerFramePaisa !== undefined) {
    return input.customRatePerFramePaisa;
  }
  if (input.ratePerFrame !== undefined) {
    return input.ratePerFrame === null ? null : rupeesToPaisa(Math.max(0, input.ratePerFrame));
  }
  return undefined;
}

/**
 * Enforces strict mutual exclusivity between Rate / min and Rate / frame:
 * Never store both active (> 0) rates on the same table at the same time.
 */
function enforceMutuallyExclusiveRates(params: {
  mode: TableMode;
  resolvedRateMin: number | null | undefined;
  resolvedRateFrame: number | null | undefined;
}): {
  customRatePerMinutePaisa: number | null | undefined;
  customRatePerFramePaisa: number | null | undefined;
} {
  let minPaisa = params.resolvedRateMin;
  let framePaisa = params.resolvedRateFrame;
  const hasMin = typeof minPaisa === "number" && Number.isFinite(minPaisa) && minPaisa >= 0;
  const hasFrame = typeof framePaisa === "number" && Number.isFinite(framePaisa) && framePaisa >= 0;

  if (hasMin && hasFrame) {
    if (params.mode === "pool") {
      minPaisa = null;
    } else {
      framePaisa = null;
    }
  } else if (hasMin) {
    framePaisa = null;
  } else if (hasFrame) {
    minPaisa = null;
  }

  return {
    customRatePerMinutePaisa: minPaisa,
    customRatePerFramePaisa: framePaisa,
  };
}

export async function updateVaultSettings(
  clubId: string,
  input: {
    clubName?: string;
    activeTableCount?: number;
    ratePerMinutePaisa?: number;
    ratePerFramePaisa?: number;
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
    ratePerFramePaisa: input.ratePerFramePaisa,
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

  // Apply per-table custom names/modes/rates and/or reset all tables to club default rate
  if (input.applyDefaultRateToAll || (input.tables && input.tables.length > 0)) {
    const clubTables = await store.listClubTables(clubId, true);
    const byIdOrCode = new Map<string, SnookerTable>();
    for (const t of clubTables) {
      byIdOrCode.set(t.id, t);
      byIdOrCode.set(t.tableCode, t);
    }

    const patchByTableId = new Map<
      string,
      {
        table: SnookerTable;
        name?: string;
        mode?: TableMode;
        customRate?: number | null;
        customFrameRate?: number | null;
      }
    >();

    if (input.applyDefaultRateToAll) {
      for (const t of clubTables) {
        if (t.customRatePerMinutePaisa !== null || t.customRatePerFramePaisa !== null) {
          patchByTableId.set(t.id, {
            table: t,
            customRate: null,
            customFrameRate: null,
          });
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
        if (item.mode) {
          prev.mode = item.mode;
        }
        if (!input.applyDefaultRateToAll) {
          const resolvedRate = resolveCustomRatePaisa(item);
          const resolvedFrameRate = resolveCustomRatePerFramePaisa(item);
          const exclusive = enforceMutuallyExclusiveRates({
            mode: prev.mode ?? target.mode,
            resolvedRateMin: resolvedRate,
            resolvedRateFrame: resolvedFrameRate,
          });
          if (exclusive.customRatePerMinutePaisa !== undefined) {
            prev.customRate = exclusive.customRatePerMinutePaisa;
          }
          if (exclusive.customRatePerFramePaisa !== undefined) {
            prev.customFrameRate = exclusive.customRatePerFramePaisa;
          }
        }
        patchByTableId.set(target.id, prev);
      }
    }

    if (patchByTableId.size > 0) {
      await store.batchUpdateTables(
        clubId,
        Array.from(patchByTableId.values()).map(({ table, name, mode, customRate, customFrameRate }) => ({
          tableId: table.id,
          patch: {
            name,
            mode,
            customRatePerMinutePaisa: customRate,
            customRatePerFramePaisa: customFrameRate,
          },
          knownTable: table,
        }))
      );
    }
  }

  emitHouseEvent("vault_updated", { clubId, message: "Club settings updated" });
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
  const resolvedFrameRate = resolveCustomRatePerFramePaisa(input);
  const exclusive = enforceMutuallyExclusiveRates({
    mode: input.mode ?? existing.mode,
    resolvedRateMin: resolvedRate,
    resolvedRateFrame: resolvedFrameRate,
  });
  const updated = await store.updateTable(
    clubId,
    existing.id,
    {
      name: input.name?.trim() || undefined,
      mode: input.mode,
      customRatePerMinutePaisa: exclusive.customRatePerMinutePaisa,
      customRatePerFramePaisa: exclusive.customRatePerFramePaisa,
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
      mode?: TableMode;
      customRatePerMinutePaisa?: number | null;
      customRatePerFramePaisa?: number | null;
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
    const resolvedFrameRate = resolveCustomRatePerFramePaisa(item);
    const exclusive = enforceMutuallyExclusiveRates({
      mode: item.mode ?? existing.mode,
      resolvedRateMin: resolvedRate,
      resolvedRateFrame: resolvedFrameRate,
    });
    entries.push({
      tableId: existing.id,
      patch: {
        name: item.name?.trim() || undefined,
        mode: item.mode,
        customRatePerMinutePaisa: exclusive.customRatePerMinutePaisa,
        customRatePerFramePaisa: exclusive.customRatePerFramePaisa,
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
  action: "approve" | "add_days" | "extend_1m" | "extend_3m" | "extend_1y" | "suspend" | "activate" | "delete";
  ownerEmail: string;
  days?: number;
  tier?: "trial" | "paid";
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
  } else if (params.action === "add_days") {
    const daysToAdd = Math.floor(Number(params.days ?? 0));
    if (!Number.isInteger(daysToAdd) || daysToAdd < 1 || daysToAdd > 3650) {
      throw new HouseEngineError("Please enter a valid whole number of days (1–3650).", 400, "INVALID_DAYS");
    }
    const existingMs = current.subscriptionExpiresAt
      ? new Date(current.subscriptionExpiresAt).getTime()
      : 0;
    const baseMs = Number.isFinite(existingMs) && existingMs > now.getTime() ? existingMs : now.getTime();
    const nextExpiry = new Date(baseMs + daysToAdd * 86_400_000).toISOString();
    const nextTier =
      params.tier ??
      (current.subscriptionTier === "paid" && !current.isExpired ? "paid" : "trial");
    updatedStored = await store.updateAccount(
      params.accountId,
      {
        status: "active",
        subscriptionTier: nextTier,
        approvedAt: current.approvedAt ?? now.toISOString(),
        approvedBy: params.ownerEmail,
        subscriptionExpiresAt: nextExpiry,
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

// ============================================================
// Customer Credit / Khata Ledger Engine
// Isolated per clubId under clubs/{clubId}/credits/{customerId}/entries
// ============================================================

export async function listClubCreditCustomers(
  clubId: string,
  searchQuery?: string
): Promise<{
  customers: CreditCustomer[];
  summary: {
    customerCount: number;
    customersWithDueCount: number;
    totalPendingPaisa: number;
  };
}> {
  const all = [...(await getStore().listCreditCustomers(clubId))].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })
  );
  const q = (searchQuery || "").trim().toLowerCase();
  const customers = q
    ? all.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone && c.phone.toLowerCase().includes(q))
      )
    : all;

  let totalPendingPaisa = 0;
  let customersWithDueCount = 0;
  for (const c of all) {
    if (c.balancePaisa > 0) {
      totalPendingPaisa += c.balancePaisa;
      customersWithDueCount += 1;
    }
  }

  return {
    customers,
    summary: {
      customerCount: all.length,
      customersWithDueCount,
      totalPendingPaisa,
    },
  };
}

export async function createClubCreditCustomer(
  clubId: string,
  input: { name: string; phone?: string | null; serverNow?: Date }
): Promise<CreditCustomer> {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new HouseEngineError("Customer name is required.", 400, "CUSTOMER_NAME_REQUIRED");
  }
  const cleanPhone = input.phone?.trim() || null;
  const nowIso = (input.serverNow ?? new Date()).toISOString();

  const customer: CreditCustomer = {
    id: newId("cred"),
    clubId,
    name: cleanName,
    phone: cleanPhone,
    totalCreditPaisa: 0,
    totalPaidPaisa: 0,
    balancePaisa: 0,
    entryCount: 0,
    lastActivityAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const created = await getStore().createCreditCustomer(customer);
  emitHouseEvent("credit_updated", {
    clubId,
    message: `Added Credit / Khata customer: ${created.name}`,
  });
  return created;
}

export async function getClubCreditLedger(
  clubId: string,
  customerId: string
): Promise<{ customer: CreditCustomer; entries: CreditLedgerEntry[] }> {
  const store = getStore();
  const customer = await store.getCreditCustomer(clubId, customerId);
  if (!customer) {
    throw new HouseEngineError("Credit customer not found", 404, "CREDIT_CUSTOMER_NOT_FOUND");
  }
  const entries = await store.listCreditEntries(clubId, customerId);
  return { customer, entries };
}

export async function recordClubCreditPayment(params: {
  clubId: string;
  customerId: string;
  amountPaisa: number;
  paymentMethod?: CreditRepaymentMethod;
  note?: string | null;
  recordedBy?: { id: string; fullName: string; role: string } | null;
  serverNow?: Date;
}): Promise<{ customer: CreditCustomer; entry: CreditLedgerEntry }> {
  const store = getStore();
  const nowIso = (params.serverNow ?? new Date()).toISOString();
  const amountPaisa = Math.round(params.amountPaisa);

  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0) {
    throw new HouseEngineError("Payment amount must be greater than NPR 0.", 400, "INVALID_PAYMENT_AMOUNT");
  }

  const customer = await store.getCreditCustomer(params.clubId, params.customerId);
  if (!customer) {
    throw new HouseEngineError("Credit customer not found", 404, "CREDIT_CUSTOMER_NOT_FOUND");
  }

  if (customer.balancePaisa <= 0) {
    throw new HouseEngineError(`${customer.name} has no pending balance to settle.`, 400, "NO_PENDING_BALANCE");
  }

  if (amountPaisa > customer.balancePaisa) {
    throw new HouseEngineError(
      `Payment (${formatNpr(amountPaisa)}) exceeds pending balance (${formatNpr(customer.balancePaisa)}).`,
      400,
      "PAYMENT_EXCEEDS_BALANCE"
    );
  }

  const previousBalancePaisa = customer.balancePaisa;
  const nextTotalPaid = customer.totalPaidPaisa + amountPaisa;
  const nextBalance = Math.max(0, customer.totalCreditPaisa - nextTotalPaid);
  const nextEntryCount = customer.entryCount + 1;

  const recordedByName = params.recordedBy
    ? `${params.recordedBy.fullName} (${params.recordedBy.role === "waiter" ? "Waiter" : "Manager"})`
    : null;

  const entry: CreditLedgerEntry = {
    id: newId("kpay"),
    clubId: params.clubId,
    customerId: customer.id,
    customerName: customer.name,
    type: "payment",
    amountPaisa,
    previousBalancePaisa,
    balanceAfterPaisa: nextBalance,
    createdAt: nowIso,
    recordedByName,
    authorizedBy: params.recordedBy?.fullName?.trim() || recordedByName,
    note: params.note?.trim() || null,
    sessionId: null,
    sessionNumber: null,
    tableId: null,
    tableName: null,
    mode: null,
    billingType: null,
    durationSeconds: null,
    ratePerMinutePaisa: null,
    framesPlayed: null,
    ratePerFramePaisa: null,
    menuItems: [],
    menuSubtotalPaisa: 0,
    playFeePaisa: 0,
    paymentMethod: params.paymentMethod ?? "cash",
  };

  const [, updatedCustomer] = await Promise.all([
    store.addCreditEntry(entry),
    store.updateCreditCustomer(
      params.clubId,
      customer.id,
      {
        totalPaidPaisa: nextTotalPaid,
        balancePaisa: nextBalance,
        entryCount: nextEntryCount,
        lastActivityAt: nowIso,
      },
      customer
    ),
  ]);

  emitHouseEvent("credit_updated", {
    clubId: params.clubId,
    message: `Recorded ${formatNpr(amountPaisa)} repayment from ${updatedCustomer.name}`,
  });

  return { customer: updatedCustomer, entry };
}

// ============================================================
// Club Expense Tracker & Profit / Loss Calculator
// Stored per clubId under clubs/{clubId}/expenses/{expenseId}
// ============================================================

function resolveNepalPeriodBounds(period: ExpensePeriod, serverNow: Date): {
  fromDate: string;
  toDate: string;
} {
  const todayStr = formatNepalDate(serverNow); // YYYY-MM-DD in Asia/Kathmandu
  if (period === "today") {
    return { fromDate: todayStr, toDate: todayStr };
  }
  const [y, m, d] = todayStr.split("-").map((n) => Number.parseInt(n, 10));
  if (period === "month") {
    const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
    return { fromDate: first, toDate: todayStr };
  }
  // This Week: Monday of current week (or last 7 days if Sunday) -> Monday..Today in Nepal
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = utcMidday.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = dow === 0 ? 6 : dow - 1;
  const monday = new Date(utcMidday.getTime() - daysSinceMonday * 86_400_000);
  const fromDate = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, "0")}-${String(monday.getUTCDate()).padStart(2, "0")}`;
  return { fromDate, toDate: todayStr };
}

export async function getClubExpensesAndPnl(
  clubId: string,
  period: ExpensePeriod = "today",
  serverNow = new Date()
): Promise<{
  period: ExpensePeriod;
  expenses: ClubExpense[];
  pnl: PnlSummary;
  dueCustomers: CreditCustomer[];
  totalCreditDuePaisa: number;
}> {
  const store = getStore();
  const { fromDate, toDate } = resolveNepalPeriodBounds(period, serverNow);

  const [allExpenses, allSessions, allCustomers] = await Promise.all([
    store.listClubExpenses(clubId),
    store.listClubSessions(clubId),
    store.listCreditCustomers(clubId),
  ]);

  const expenses = allExpenses.filter((e) => e.expenseDate >= fromDate && e.expenseDate <= toDate);
  const loggedExpensesPaisa = expenses.reduce((sum, e) => sum + Math.max(0, e.amountPaisa), 0);

  let collectedCashPaisa = 0;
  let collectedQrPaisa = 0;
  let creditSalesBilledPaisa = 0;
  let settledSessionCount = 0;

  for (const s of allSessions) {
    if (s.status !== "paid" || !s.paidAt) continue;
    const paidDate = formatNepalDate(s.paidAt);
    if (paidDate < fromDate || paidDate > toDate) continue;
    settledSessionCount += 1;

    const amt = Math.max(0, Number(s.finalAmountPaisa || 0));
    if (s.paymentMethod === "cash") {
      collectedCashPaisa += amt;
    } else if (s.paymentMethod === "credit") {
      creditSalesBilledPaisa += amt;
    } else if (s.paymentMethod === "split") {
      const paidNow = Math.max(0, Math.min(amt, Number(s.paidNowPaisa || 0)));
      const creditPart = Math.max(0, Number(s.creditAmountPaisa ?? amt - paidNow));
      creditSalesBilledPaisa += creditPart;
      if (s.paidNowMethod === "cash" || !s.paidNowMethod) {
        collectedCashPaisa += paidNow;
      } else {
        collectedQrPaisa += paidNow;
      }
    } else {
      collectedQrPaisa += amt;
    }
  }

  const collectedRevenuePaisa = collectedCashPaisa + collectedQrPaisa;
  const totalRevenuePaisa = collectedRevenuePaisa + creditSalesBilledPaisa;
  const netProfitPaisa = totalRevenuePaisa - loggedExpensesPaisa;

  const dueCustomers = allCustomers
    .filter((c) => c.balancePaisa > 0)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  const totalCreditDuePaisa = dueCustomers.reduce((sum, c) => sum + c.balancePaisa, 0);

  return {
    period,
    expenses,
    pnl: {
      period,
      fromDate,
      toDate,
      collectedCashPaisa,
      collectedQrPaisa,
      collectedRevenuePaisa,
      creditSalesBilledPaisa,
      totalRevenuePaisa,
      loggedExpensesPaisa,
      netProfitPaisa,
      settledSessionCount,
    },
    dueCustomers,
    totalCreditDuePaisa,
  };
}

export async function addClubExpense(
  clubId: string,
  input: {
    category: string;
    item?: string;
    amountPaisa: number;
    expenseDate?: string;
    recordedBy?: { id: string; fullName: string; role: string } | null;
    serverNow?: Date;
  }
): Promise<ClubExpense> {
  const now = input.serverNow ?? new Date();
  const cleanCategory = input.category.trim();
  if (!cleanCategory) {
    throw new HouseEngineError("Expense category is required.", 400, "CATEGORY_REQUIRED");
  }
  const safeAmount = Math.max(0, Math.round(Number(input.amountPaisa)));
  if (!Number.isFinite(safeAmount) || safeAmount < 0) {
    throw new HouseEngineError("Expense amount must be 0 or greater.", 400, "INVALID_AMOUNT");
  }
  const expenseDate =
    input.expenseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate)
      ? input.expenseDate
      : formatNepalDate(now);
  const nowIso = now.toISOString();
  const recordedByName = input.recordedBy
    ? `${input.recordedBy.fullName} (${input.recordedBy.role === "waiter" ? "Waiter" : "Manager"})`
    : null;

  const expense: ClubExpense = {
    id: newId("exp"),
    clubId,
    category: cleanCategory,
    item: (input.item || "").trim(),
    amountPaisa: safeAmount,
    expenseDate,
    recordedByName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return getStore().createClubExpense(expense);
}

export async function removeClubExpense(clubId: string, expenseId: string): Promise<void> {
  await getStore().deleteClubExpense(clubId, expenseId);
}
