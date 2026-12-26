import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Resolves the public base URL dynamically from NEXT_PUBLIC_BASE_URL (or current browser origin on client).
 * Zero hardcoded localhost or private IP addresses.
 */
export function getAppBaseUrl(): string {
  const raw = (
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== "undefined" ? window.location.origin : "")
  )
    .trim()
    .replace(/\/+$/, "");
  return raw;
}
