import { formatNpr } from "@/lib/money";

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
