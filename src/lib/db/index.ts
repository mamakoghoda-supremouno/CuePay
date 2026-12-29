import {
  getDb,
  newId,
  withTransaction,
  resetDbForTests,
  PLATFORM_OWNER_EMAIL,
  PLATFORM_OWNER_NAME,
} from "@/lib/db/sqlite";
import { getStore, isUsingFirestorePrimary } from "@/lib/db/store";
import {
  calculateMenuSubtotalPaisa,
  DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  normalizeMenuItems,
  perMinuteToHourlyPaisa,
} from "@/lib/billing";
import type {
  HouseAccount,
  HouseConfig,
  MenuBillItem,
  SnookerTable,
  SubscriptionTier,
  TableBillingType,
  TableMode,
  TableSession,
  ThemeMode,
} from "@/lib/types";

export {
  getDb,
  getStore,
  isUsingFirestorePrimary,
  newId,
  withTransaction,
  resetDbForTests,
  PLATFORM_OWNER_EMAIL,
  PLATFORM_OWNER_NAME,
};

type Row = Record<string, unknown>;

export function mapHouseAccount(r: Row, nowMs = Date.now()): HouseAccount {
  const role = r.role as HouseAccount["role"];
  const status = r.status as HouseAccount["status"];
  const expiresAt = r.subscription_expires_at ? String(r.subscription_expires_at) : null;
  const rawTier = String(r.subscription_tier || "none");
  const subscriptionTier: SubscriptionTier =
    rawTier === "trial" || rawTier === "paid" ? rawTier : "none";

  let isExpired = false;
  let daysRemaining = 0;
  let hoursRemaining = 0;

  if (role === "platform_owner") {
    isExpired = false;
    daysRemaining = 9999;
    hoursRemaining = 9999 * 24;
  } else if (expiresAt) {
    const diffMs = new Date(expiresAt).getTime() - nowMs;
    isExpired = diffMs <= 0;
    daysRemaining = Math.max(0, Math.ceil(diffMs / 86_400_000));
    hoursRemaining = Math.max(0, Math.ceil(diffMs / 3_600_000));
  } else if (status === "active") {
    isExpired = true;
    daysRemaining = 0;
    hoursRemaining = 0;
  }

  return {
    id: String(r.id),
    clubId: r.club_id ? String(r.club_id) : null,
    username: String(r.username),
    fullName: String(r.full_name),
    email: r.email ? String(r.email) : null,
    phone: r.phone ? String(r.phone) : null,
    clubName: r.club_name ? String(r.club_name) : null,
    role,
    status,
    subscriptionTier,
    passwordSet: Boolean(r.password_set),
    sessionVersion: Number(r.session_version ?? 1),
    approvedAt: r.approved_at ? String(r.approved_at) : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    subscriptionExpiresAt: expiresAt,
    isExpired,
    daysRemaining,
    hoursRemaining,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function mapHouseConfig(r: Row): HouseConfig {
  const rpm = Number(r.rate_per_minute_paisa ?? 500);
  const rpf = Number(r.rate_per_frame_paisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);
  const rawTheme = String(r.theme || "dark");
  const theme: ThemeMode = rawTheme === "gray" || rawTheme === "light" ? rawTheme : "dark";
  return {
    id: String(r.id),
    clubSlug: String(r.club_slug),
    clubName: String(r.club_name),
    activeTableCount: Number(r.active_table_count ?? 5),
    ratePerMinutePaisa: rpm,
    hourlyRatePaisa: perMinuteToHourlyPaisa(rpm),
    ratePerFramePaisa: Number.isFinite(rpf) ? rpf : DEFAULT_POOL_RATE_PER_FRAME_PAISA,
    esewaQrImage: r.esewa_qr_image ? String(r.esewa_qr_image) : null,
    khaltiQrImage: r.khalti_qr_image ? String(r.khalti_qr_image) : null,
    bankQrImage: r.bank_qr_image ? String(r.bank_qr_image) : null,
    theme,
    updatedAt: String(r.updated_at),
  };
}

export function mapSnookerTable(r: Row): SnookerTable {
  const rawMode = String(r.mode || "snooker");
  const mode: TableMode = rawMode === "pool" ? "pool" : "snooker";
  return {
    id: String(r.id),
    clubId: String(r.club_id),
    tableNumber: Number(r.table_number),
    tableCode: String(r.table_code || `table-${r.table_number}`),
    name: String(r.name),
    mode,
    status: r.status as SnookerTable["status"],
    isVisible: Boolean(r.is_visible),
    customRatePerMinutePaisa:
      r.custom_rate_per_minute_paisa !== null && r.custom_rate_per_minute_paisa !== undefined
        ? Number(r.custom_rate_per_minute_paisa)
        : null,
    customRatePerFramePaisa:
      r.custom_rate_per_frame_paisa !== null && r.custom_rate_per_frame_paisa !== undefined
        ? Number(r.custom_rate_per_frame_paisa)
        : null,
    customQrImage: r.custom_qr_image ? String(r.custom_qr_image) : null,
    updatedAt: String(r.updated_at),
  };
}

function parseMenuItemsJson(raw: unknown): MenuBillItem[] {
  if (Array.isArray(raw)) {
    return normalizeMenuItems(raw as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>);
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return normalizeMenuItems(parsed);
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function mapTableSession(r: Row): TableSession {
  const startedAt = String(r.started_at);
  const startedAtMs =
    r.started_at_ms !== null && r.started_at_ms !== undefined && Number.isFinite(Number(r.started_at_ms))
      ? Number(r.started_at_ms)
      : new Date(startedAt).getTime();
  const rawMode = String(r.mode || "snooker");
  const mode: TableMode = rawMode === "pool" ? "pool" : "snooker";
  const rawBilling = r.billing_type ? String(r.billing_type) : "";
  const billingType: TableBillingType =
    rawBilling === "frame" || rawBilling === "minute"
      ? rawBilling
      : mode === "pool"
      ? "frame"
      : "minute";
  const menuItems = parseMenuItemsJson(r.menu_items_json);
  const menuSubtotalPaisa =
    r.menu_subtotal_paisa !== null && r.menu_subtotal_paisa !== undefined && Number.isFinite(Number(r.menu_subtotal_paisa))
      ? Number(r.menu_subtotal_paisa)
      : calculateMenuSubtotalPaisa(menuItems);
  return {
    id: String(r.id),
    clubId: String(r.club_id),
    tableId: String(r.table_id),
    sessionTokenHash: String(r.session_token_hash),
    status: r.status as TableSession["status"],
    mode,
    billingType,
    sessionNumber: Math.max(1, Number(r.session_number || 1)),
    playerCount: Number(r.player_count || 2),
    ratePerMinutePaisa: Number(r.rate_per_minute_paisa),
    ratePerFramePaisa: Number(r.rate_per_frame_paisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA),
    framesPlayed: Math.max(1, Number(r.frames_played || 1)),
    menuItems,
    menuSubtotalPaisa,
    playFeePaisa:
      r.play_fee_paisa !== null && r.play_fee_paisa !== undefined ? Number(r.play_fee_paisa) : null,
    startedAt,
    startedAtMs,
    endRequestedAt: r.end_requested_at ? String(r.end_requested_at) : null,
    endedAt: r.ended_at ? String(r.ended_at) : null,
    durationSeconds:
      r.duration_seconds !== null && r.duration_seconds !== undefined ? Number(r.duration_seconds) : null,
    finalAmountPaisa:
      r.final_amount_paisa !== null && r.final_amount_paisa !== undefined ? Number(r.final_amount_paisa) : null,
    paymentMethod: r.payment_method ? (r.payment_method as TableSession["paymentMethod"]) : null,
    paidNowPaisa:
      r.paid_now_paisa !== null && r.paid_now_paisa !== undefined ? Number(r.paid_now_paisa) : null,
    paidNowMethod: r.paid_now_method
      ? (r.paid_now_method as TableSession["paidNowMethod"])
      : null,
    creditAmountPaisa:
      r.credit_amount_paisa !== null && r.credit_amount_paisa !== undefined
        ? Number(r.credit_amount_paisa)
        : null,
    settledByAccountId: r.settled_by_account_id ? String(r.settled_by_account_id) : null,
    settledByName: r.settled_by_name ? String(r.settled_by_name) : null,
    paidAt: r.paid_at ? String(r.paid_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function getClubConfig(clubId: string): Promise<HouseConfig | null> {
  return getStore().getClubById(clubId);
}

export async function getClubConfigBySlug(clubSlug: string): Promise<HouseConfig | null> {
  return getStore().getClubBySlug(clubSlug);
}
