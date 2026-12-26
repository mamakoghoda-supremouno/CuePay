import dns from "node:dns/promises";
import { isValidEmailAddress } from "@/lib/validators";

export interface EmailMxCheckResult {
  valid: boolean;
  records?: string[];
  error?: string;
}

/**
 * Verifies the email is a legit Gmail/email address and confirms domain MX records resolve via DNS.
 */
export async function verifyEmailDomainMx(email: string): Promise<EmailMxCheckResult> {
  const clean = email.trim().toLowerCase();
  if (!isValidEmailAddress(clean)) {
    return {
      valid: false,
      error: "Please enter a valid Gmail or email address (fake domains, typos, or blank values are not allowed).",
    };
  }

  const domain = clean.split("@")[1];
  try {
    const mxPromise = dns.resolveMx(domain);
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("MX lookup timed out")), 3500)
    );
    const records = await Promise.race([mxPromise, timeoutPromise]);
    if (!Array.isArray(records) || records.length === 0) {
      return { valid: false, error: `Email domain "${domain}" has no valid mail (MX) records.` };
    }
    return {
      valid: true,
      records: records.sort((a, b) => a.priority - b.priority).map((r) => r.exchange),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN") {
      return { valid: false, error: `Email domain "${domain}" does not exist or cannot receive email.` };
    }
    // If DNS is temporarily unreachable on an offline LAN, don't block a strictly-validated email address
    return { valid: true };
  }
}

export const verifyGmailDomainMx = verifyEmailDomainMx;
