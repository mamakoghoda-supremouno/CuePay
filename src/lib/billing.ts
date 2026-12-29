import { formatNpr, paisaToRupees } from "@/lib/money";
import type { MenuBillItem, TableBillingType, TableMode } from "@/lib/types";

export const DEFAULT_POOL_RATE_PER_FRAME_PAISA = 5000; // Rs. 50 / frame

/**
 * Determines whether a table runs in live-timer minute billing ("minute") or frame billing ("frame").
 * - Whenever Rate / min is filled (> 0), live timer ticks and bills per minute (on either Snooker or Pool).
 * - Whenever Rate / min is empty and Rate / frame is filled (> 0), no timer ticks; bills per frame.
 * - Fallback if neither custom rate is set yet: Pool -> "frame", Snooker -> "minute".
 */
export function resolveTableBillingType(table: {
  mode: TableMode;
  customRatePerMinutePaisa: number | null;
  customRatePerFramePaisa: number | null;
}): TableBillingType {
  const hasMin =
    table.customRatePerMinutePaisa !== null &&
    table.customRatePerMinutePaisa !== undefined &&
    Number.isFinite(table.customRatePerMinutePaisa) &&
    table.customRatePerMinutePaisa >= 0;
  const hasFrame =
    table.customRatePerFramePaisa !== null &&
    table.customRatePerFramePaisa !== undefined &&
    Number.isFinite(table.customRatePerFramePaisa) &&
    table.customRatePerFramePaisa >= 0;
  // Legacy safety: if both somehow exist in old Firestore docs, follow table mode
  if (hasMin && hasFrame) {
    return table.mode === "pool" ? "frame" : "minute";
  }
  if (hasMin) return "minute";
  if (hasFrame) return "frame";
  return table.mode === "pool" ? "frame" : "minute";
}

export function formatCompactNprAmount(paisa: number): string {
  const rs = paisaToRupees(paisa);
  return Number.isInteger(rs) ? String(rs) : rs.toFixed(2);
}

/**
 * Formats a concise, unmistakable label for Table QRs and cards:
 * e.g. "Snooker • NPR 30/min" or "Pool • NPR 50/frame"
 */
export function formatTableModeRateLabel(params: {
  mode: TableMode;
  billingType: TableBillingType;
  ratePerMinutePaisa: number;
  ratePerFramePaisa: number;
}): string {
  const typeLabel = params.mode === "pool" ? "Pool" : "Snooker";
  if (params.billingType === "frame") {
    return `${typeLabel} • NPR ${formatCompactNprAmount(params.ratePerFramePaisa)}/frame`;
  }
  return `${typeLabel} • NPR ${formatCompactNprAmount(params.ratePerMinutePaisa)}/min`;
}

export const MENU_SUGGESTIONS: readonly string[] = [
  "Momo (Veg)",
  "Momo (Buff)",
  "Momo (Chicken)",
  "Chowmein (Veg)",
  "Chowmein (Chicken)",
  "Sausage",
  "French Fries",
  "Tea (Milk)",
  "Black Tea",
  "Coffee",
  "Cold Drink / Coke",
  "Mineral Water",
  "Energy Drink",
  "Cigarette (Stick)",
  "Khaini / Paan",
] as const;

export interface PoolFrameBillResult {
  framesPlayed: number;
  ratePerFramePaisa: number;
  totalPaisa: number;
  breakdownText: string;
}

export function calculatePoolFrameBill(
  ratePerFramePaisa: number,
  framesPlayed: number
): PoolFrameBillResult {
  const safeFrames = Math.max(1, Math.floor(Number.isFinite(framesPlayed) ? framesPlayed : 1));
  const safeRate = Math.max(0, Math.round(Number.isFinite(ratePerFramePaisa) ? ratePerFramePaisa : 0));
  const totalPaisa = Math.round(safeFrames * safeRate);
  return {
    framesPlayed: safeFrames,
    ratePerFramePaisa: safeRate,
    totalPaisa,
    breakdownText: `${safeFrames} ${safeFrames === 1 ? "frame" : "frames"} × ${formatNpr(safeRate)}/frame`,
  };
}

export function normalizeMenuItems(
  items: Array<{ id?: string; name: string; qty: number; ratePaisa: number }> | null | undefined
): MenuBillItem[] {
  if (!Array.isArray(items)) return [];
  const clean: MenuBillItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const name = String(raw?.name ?? "").trim();
    if (!name) continue;
    const qty = Math.max(1, Math.min(999, Math.floor(Number(raw.qty) || 1)));
    const ratePaisa = Math.max(0, Math.round(Number(raw.ratePaisa) || 0));
    const amountPaisa = Math.round(qty * ratePaisa);
    clean.push({
      id: raw.id && String(raw.id).trim() ? String(raw.id).trim() : `item_${i + 1}`,
      name,
      qty,
      ratePaisa,
      amountPaisa,
    });
  }
  return clean;
}

export function calculateMenuSubtotalPaisa(items: MenuBillItem[] | null | undefined): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return items.reduce((sum, item) => {
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    const rate = Math.max(0, Math.round(Number(item.ratePaisa) || 0));
    return sum + Math.round(qty * rate);
  }, 0);
}

export interface PayAsYouGoPricingInput {
  /** Primary rate in integer paisa per minute (e.g. 500 paisa = Rs. 5/min = Rs. 300/hr) */
  ratePerMinutePaisa: number;
  /** Optional flat lump sum / custom package amount in paisa (overrides per-minute time charge) */
  lumpSumPaisa?: number | null;
  lumpSumLabel?: string | null;
  /** Optional instant fixed discount in paisa */
  discountPaisa?: number;
  /** Optional instant percentage discount (0-100) */
  discountPercent?: number;
}

export interface PayAsYouGoBillResult {
  durationSeconds: number;
  billableMinutes: number;
  isLumpSum: boolean;
  lumpSumLabel: string | null;
  rawChargePaisa: number;
  discountPaisa: number;
  totalPaisa: number;
  breakdownText: string;
}

/**
 * CuePay Pay-As-You-Go Billing Engine (Strictly NO Minimum Charge).
 *
 * Rules:
 * 1. All money is stored and computed in integer paisa (100 paisa = Rs. 1).
 * 2. Zero minimum fee: billing starts strictly from minute 1 (ceil(elapsedSeconds / 60), min 1 minute once started).
 * 3. If a Lump Sum / Custom Package override is set (lumpSumPaisa >= 0), raw charge = lumpSumPaisa.
 *    Otherwise, raw charge = billableMinutes * ratePerMinutePaisa.
 * 4. Instant discounts (percent then fixed) are subtracted and clamped so total >= 0.
 *
 * Examples at Rs. 5/min (Rs. 300/hr, 500 paisa/min):
 * - 1 minute (45s) -> 1 * 500 = 500 paisa = Rs. 5 (NO Rs. 100 minimum!)
 * - 10 minutes (600s) -> 10 * 500 = 5,000 paisa = Rs. 50
 * - 95 minutes (5700s) -> 95 * 500 = 47,500 paisa = Rs. 475
 * - Lump sum Rs. 250 (25,000 paisa) for 60 min -> Rs. 250
 */
export function calculatePayAsYouGoBill(
  pricing: PayAsYouGoPricingInput,
  durationSeconds: number
): PayAsYouGoBillResult {
  const safeSeconds = Math.max(0, Math.floor(durationSeconds));
  const billableMinutes = safeSeconds === 0 ? 1 : Math.ceil(safeSeconds / 60);

  const isLumpSum = pricing.lumpSumPaisa !== null && pricing.lumpSumPaisa !== undefined && pricing.lumpSumPaisa >= 0;
  const rawChargePaisa = isLumpSum
    ? Math.round(pricing.lumpSumPaisa as number)
    : Math.round(billableMinutes * Math.max(0, pricing.ratePerMinutePaisa));

  const pct = Math.min(100, Math.max(0, Number(pricing.discountPercent || 0)));
  const fixed = Math.max(0, Math.round(Number(pricing.discountPaisa || 0)));
  const pctDiscount = pct > 0 ? Math.round((rawChargePaisa * pct) / 100) : 0;
  const totalDiscount = Math.min(rawChargePaisa, pctDiscount + fixed);
  const totalPaisa = Math.max(0, rawChargePaisa - totalDiscount);

  const parts: string[] = [];
  if (isLumpSum) {
    parts.push(`${pricing.lumpSumLabel || "Custom Package"}: ${formatNpr(rawChargePaisa)}`);
  } else {
    parts.push(`${billableMinutes} min × ${formatNpr(pricing.ratePerMinutePaisa)}/min`);
  }
  if (totalDiscount > 0) {
    parts.push(`Discount -${formatNpr(totalDiscount)}`);
  }

  return {
    durationSeconds: safeSeconds,
    billableMinutes,
    isLumpSum,
    lumpSumLabel: pricing.lumpSumLabel || null,
    rawChargePaisa,
    discountPaisa: totalDiscount,
    totalPaisa,
    breakdownText: parts.join(" • "),
  };
}

export function perMinuteToHourlyPaisa(ratePerMinutePaisa: number): number {
  return Math.round(ratePerMinutePaisa * 60);
}

export function hourlyToPerMinutePaisa(hourlyRatePaisa: number): number {
  return Math.round(hourlyRatePaisa / 60);
}

/** Compatibility alias for calculatePayAsYouGoBill */
export const calculateBillFromSnapshot = calculatePayAsYouGoBill;
