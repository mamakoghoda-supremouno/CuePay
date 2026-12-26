import { formatInTimeZone } from "date-fns-tz";

export const NEPAL_TZ = "Asia/Kathmandu";

/**
 * Format integer paisa into Nepali Rupees (NPR).
 * Example: 47500 -> "Rs. 475", 47550 -> "Rs. 475.50"
 */
export function formatNpr(paisa: number): string {
  const safe = Number.isFinite(paisa) ? Math.round(paisa) : 0;
  const isNeg = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const remPaisa = abs % 100;
  const formattedRupees = formatNepaliNumber(rupees);
  const sign = isNeg ? "-" : "";
  if (remPaisa === 0) {
    return `${sign}Rs. ${formattedRupees}`;
  }
  return `${sign}Rs. ${formattedRupees}.${String(remPaisa).padStart(2, "0")}`;
}

/**
 * Format integer using Nepali/South Asian comma grouping (e.g. 1,49,900 -> standard 149,900 or 1,499).
 * Standard international grouping is clearest for SaaS tables (e.g. Rs. 1,499 / Rs. 15,000).
 */
export function formatNepaliNumber(n: number): string {
  return n.toLocaleString("en-US");
}

export function rupeesToPaisa(rupees: number): number {
  return Math.round(rupees * 100);
}

export function paisaToRupees(paisa: number): number {
  return Math.round(paisa) / 100;
}

export function formatDurationHMS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, "0")).join(":");
}

export function formatDurationReadable(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

export function formatNepalDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  try {
    return formatInTimeZone(new Date(iso), NEPAL_TZ, "dd MMM yyyy, hh:mm a");
  } catch {
    return String(iso);
  }
}

export function formatNepalTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  try {
    return formatInTimeZone(new Date(iso), NEPAL_TZ, "hh:mm:ss a");
  } catch {
    return String(iso);
  }
}

export function formatNepalDate(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  try {
    return formatInTimeZone(new Date(iso), NEPAL_TZ, "yyyy-MM-dd");
  } catch {
    return String(iso);
  }
}

export function getKathmanduHour(date: Date = new Date()): number {
  const h = formatInTimeZone(date, NEPAL_TZ, "H");
  return Number.parseInt(h, 10);
}
