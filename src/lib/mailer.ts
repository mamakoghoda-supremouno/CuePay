import nodemailer from "nodemailer";
import { signPayload, verifySignedPayload } from "@/lib/crypto";
import { formatNepalDate, formatNepalDateTime } from "@/lib/money";
import { getServerAppBaseUrl } from "@/lib/server-url";
import type { HouseAccount } from "@/lib/types";

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getNormalizedSmtpPass(): string {
  return (process.env.SMTP_PASS || "").replace(/\s+/g, "").trim();
}

export function getAdminOwnerEmail(): string {
  return (
    process.env.ADMIN_OWNER_EMAIL ||
    process.env.CUEPAY_OWNER_EMAIL ||
    "hridayaadhikari700@gmail.com"
  )
    .trim()
    .toLowerCase();
}

export function isSmtpConfigured(): boolean {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = getNormalizedSmtpPass();
  if (!host || !user || !pass) return false;
  if (pass.includes("YOUR_16_CHAR")) return false;
  return true;
}

export function getSmtpConfigSummary() {
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.trim() === "true" : port === 465;
  const pass = getNormalizedSmtpPass();
  return {
    configured: isSmtpConfigured(),
    host: process.env.SMTP_HOST?.trim() || "",
    port,
    secure,
    user: process.env.SMTP_USER?.trim() || "",
    passLength: pass.length,
    ownerEmail: getAdminOwnerEmail(),
  };
}

function createSmtpTransport() {
  if (!isSmtpConfigured()) {
    throw new Error(
      "SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, and SMTP_PASS in environment variables."
    );
  }
  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE.trim() === "true" : port === 465;
  const user = process.env.SMTP_USER!.trim();
  const pass = getNormalizedSmtpPass();

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user,
      pass,
    },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
}

function extractSmtpError(err: unknown): {
  message: string;
  code?: string;
  responseCode?: number;
  response?: string;
} {
  if (err && typeof err === "object") {
    const e = err as {
      message?: string;
      code?: string;
      responseCode?: number;
      response?: string;
    };
    return {
      message: e.message || String(err),
      code: e.code,
      responseCode: e.responseCode,
      response: e.response,
    };
  }
  return { message: String(err) };
}

export type EmailOwnerAction = "approve" | "extend_1m" | "extend_3m" | "extend_1y" | "suspend";

const VALID_EMAIL_ACTIONS = new Set<EmailOwnerAction>([
  "approve",
  "extend_1m",
  "extend_3m",
  "extend_1y",
  "suspend",
]);

export function createSignedEmailActionToken(accountId: string, action: EmailOwnerAction): string {
  return signPayload(
    {
      purpose: "cuepay_owner_email_action",
      accountId,
      action,
    },
    60 * 60 * 24 * 7
  );
}

export function verifySignedEmailActionToken(
  token: string
): { accountId: string; action: EmailOwnerAction } | null {
  const parsed = verifySignedPayload<{
    purpose?: string;
    accountId?: string;
    action?: EmailOwnerAction;
  }>(token);
  if (
    !parsed ||
    (parsed.purpose !== "cuepay_owner_email_action" && parsed.purpose !== "qpay_owner_email_action") ||
    !parsed.accountId ||
    !parsed.action ||
    !VALID_EMAIL_ACTIONS.has(parsed.action)
  ) {
    return null;
  }
  return { accountId: parsed.accountId, action: parsed.action };
}

export interface EmailSendResult {
  sent: boolean;
  to?: string;
  messageId?: string;
  response?: string;
  accepted?: string[];
  rejected?: string[];
  error?: string;
  code?: string;
  responseCode?: number;
}

export async function verifySmtpConnection(): Promise<{
  ok: boolean;
  error?: string;
  code?: string;
  responseCode?: number;
}> {
  try {
    const transporter = createSmtpTransport();
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay SMTP Verify Error]", detail);
    return {
      ok: false,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
    };
  }
}

/**
 * Stage 1 Alert:
 * Sends a REAL Gmail SMTP alert to ADMIN_OWNER_EMAIL (hridayaadhikari700@gmail.com)
 * whenever a new manager registers with their email address,
 * including signed One-Click Approve (2-Day Free Trial) and Lock links.
 */
export async function sendOwnerNewAccountAlert(account: HouseAccount): Promise<EmailSendResult> {
  const ownerEmail = getAdminOwnerEmail();
  if (!isSmtpConfigured()) {
    const error = "SMTP not configured (missing SMTP_HOST, SMTP_USER, or SMTP_PASS).";
    console.error("[CuePay SMTP Error]", error);
    return { sent: false, to: ownerEmail, error, code: "SMTP_NOT_CONFIGURED" };
  }

  try {
    const transporter = createSmtpTransport();
    const baseUrl = getServerAppBaseUrl();

    const approveUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "approve")
    )}`;
    const renew1mUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "extend_1m")
    )}`;
    const renew3mUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "extend_3m")
    )}`;
    const suspendUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "suspend")
    )}`;
    const panelUrl = `${baseUrl}/owner`;
    const createdNpt = `${formatNepalDateTime(account.createdAt)} NPT (Asia/Kathmandu)`;

    const emailDisplay = account.email || "—";

    const html = `
      <div style="font-family:Inter,system-ui,sans-serif;background:#080d1a;color:#f1f5f9;padding:28px;border-radius:16px;max-width:560px;margin:0 auto;border:1px solid #1e293b;">
        <div style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:#10b981;font-weight:700;">CuePay Platform Owner Alert</div>
        <h2 style="margin:8px 0 4px;color:#ffffff;font-size:22px;">New Manager Pending 2-Day Free Trial</h2>
        <p style="margin:0 0 20px;color:#94a3b8;font-size:14px;">
          A new manager registered on CuePay and is waiting for your approval to start a <strong>2-Day Free Trial</strong> and create their own private password.
        </p>

        <table style="width:100%;border-collapse:collapse;background:#0f172a;border-radius:12px;overflow:hidden;font-size:13px;margin-bottom:22px;">
          <tr><td style="padding:10px 14px;color:#94a3b8;border-bottom:1px solid #1e293b;">Registered Email</td><td style="padding:10px 14px;color:#34d399;font-family:monospace;font-weight:600;border-bottom:1px solid #1e293b;">${escapeHtml(emailDisplay)}</td></tr>
          <tr><td style="padding:10px 14px;color:#94a3b8;">Timestamp (Asia/Kathmandu)</td><td style="padding:10px 14px;color:#cbd5e1;">${escapeHtml(createdNpt)}</td></tr>
        </table>

        <div style="text-align:center;margin-bottom:14px;">
          <a href="${approveUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-weight:700;text-decoration:none;padding:13px 22px;border-radius:10px;font-size:14px;margin:4px;">
            Approve &amp; Grant 2-Day Free Trial
          </a>
          <a href="${suspendUrl}" style="display:inline-block;background:#e11d48;color:#ffffff;font-weight:700;text-decoration:none;padding:13px 18px;border-radius:10px;font-size:14px;margin:4px;">
            Lock / Reject
          </a>
        </div>

        <div style="text-align:center;margin-bottom:18px;">
          <a href="${renew1mUrl}" style="display:inline-block;background:#1e293b;color:#34d399;font-weight:600;text-decoration:none;padding:8px 14px;border-radius:8px;font-size:12px;margin:3px;border:1px solid #334155;">
            Paid +1 Month
          </a>
          <a href="${renew3mUrl}" style="display:inline-block;background:#1e293b;color:#34d399;font-weight:600;text-decoration:none;padding:8px 14px;border-radius:8px;font-size:12px;margin:3px;border:1px solid #334155;">
            Paid +3 Months
          </a>
        </div>

        <p style="text-align:center;margin:14px 0 0;font-size:12px;color:#64748b;">
          Or manage all accounts in your <a href="${panelUrl}" style="color:#34d399;">Owner Admin Panel (${escapeHtml(panelUrl)})</a>
        </p>
      </div>
    `;

    const text = [
      `CuePay — New Manager Pending Approval (2-Day Free Trial)`,
      ``,
      `Email Address: ${emailDisplay}`,
      `Timestamp (Asia/Kathmandu): ${createdNpt}`,
      ``,
      `ONE-CLICK APPROVE (2-Day Free Trial): ${approveUrl}`,
      `ONE-CLICK PAID (+1 Month): ${renew1mUrl}`,
      `ONE-CLICK PAID (+3 Months): ${renew3mUrl}`,
      `ONE-CLICK LOCK / REJECT: ${suspendUrl}`,
      `Owner Admin Panel: ${panelUrl}`,
    ].join("\n");

    const info = await transporter.sendMail({
      from: `"CuePay Alerts" <${process.env.SMTP_USER!.trim()}>`,
      to: ownerEmail,
      subject: `[CuePay] Approve 2-Day Free Trial: ${emailDisplay}`,
      text,
      html,
    });

    console.log("[CuePay SMTP Sent]", {
      to: ownerEmail,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted,
      rejected: info.rejected,
    });

    return {
      sent: true,
      to: ownerEmail,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted.map(String),
      rejected: info.rejected.map(String),
    };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay SMTP Registration Alert Failed]", detail);
    return {
      sent: false,
      to: ownerEmail,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
      response: detail.response,
    };
  }
}

/**
 * Stage 2 Alert:
 * Sends a REAL Gmail SMTP renewal / paid verification request alert to ADMIN_OWNER_EMAIL
 * with one-click owner approval links (+1 Month, +3 Months, +1 Year, Lock).
 */
export async function sendOwnerRenewalRequestAlert(account: HouseAccount): Promise<EmailSendResult> {
  const ownerEmail = getAdminOwnerEmail();
  if (!isSmtpConfigured()) {
    return { sent: false, to: ownerEmail, error: "SMTP not configured", code: "SMTP_NOT_CONFIGURED" };
  }

  try {
    const transporter = createSmtpTransport();
    const baseUrl = getServerAppBaseUrl();
    const renew1mUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "extend_1m")
    )}`;
    const renew3mUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "extend_3m")
    )}`;
    const renew1yUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "extend_1y")
    )}`;
    const suspendUrl = `${baseUrl}/api/owner/email-action?token=${encodeURIComponent(
      createSignedEmailActionToken(account.id, "suspend")
    )}`;
    const panelUrl = `${baseUrl}/owner`;
    const clubDisplay = account.clubName || account.fullName || "CuePay Club";
    const emailDisplay = account.email || "—";
    const nowNpt = `${formatNepalDateTime(new Date())} NPT (Asia/Kathmandu)`;

    const html = `
      <div style="font-family:Inter,system-ui,sans-serif;background:#080d1a;color:#f1f5f9;padding:28px;border-radius:16px;max-width:560px;margin:0 auto;border:1px solid #1e293b;">
        <div style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:#f59e0b;font-weight:700;">CuePay Paid Verification Request</div>
        <h2 style="margin:8px 0 6px;color:#ffffff;font-size:22px;">Paid Subscription Verification Requested</h2>
        <p style="margin:0 0 18px;color:#94a3b8;font-size:14px;">
          <strong>${escapeHtml(clubDisplay)}</strong> (<code>${escapeHtml(emailDisplay)}</code>) requested paid subscription verification at ${escapeHtml(nowNpt)}.
          Once you confirm offline payment (eSewa / Khalti / Cash), activate their paid plan with one click below:
        </p>
        <div style="text-align:center;margin-bottom:16px;">
          <a href="${renew1mUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:13px;margin:4px;">+1 Month</a>
          <a href="${renew3mUrl}" style="display:inline-block;background:#0ea5e9;color:#082f49;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:13px;margin:4px;">+3 Months</a>
          <a href="${renew1yUrl}" style="display:inline-block;background:#a855f7;color:#ffffff;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:13px;margin:4px;">+1 Year</a>
          <a href="${suspendUrl}" style="display:inline-block;background:#e11d48;color:#ffffff;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:13px;margin:4px;">Lock</a>
        </div>
        <p style="text-align:center;font-size:12px;color:#64748b;">
          <a href="${panelUrl}" style="color:#34d399;">Open Owner Admin Panel</a>
        </p>
      </div>
    `;

    const info = await transporter.sendMail({
      from: `"CuePay Alerts" <${process.env.SMTP_USER!.trim()}>`,
      to: ownerEmail,
      subject: `[CuePay] Paid Verification Request: ${clubDisplay} (${emailDisplay})`,
      text: `Paid verification / renewal requested by ${clubDisplay} (${emailDisplay}) at ${nowNpt}.\n+1 Month: ${renew1mUrl}\n+3 Months: ${renew3mUrl}\n+1 Year: ${renew1yUrl}\nLock: ${suspendUrl}\nPanel: ${panelUrl}\n`,
      html,
    });

    return {
      sent: true,
      to: ownerEmail,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted.map(String),
      rejected: info.rejected.map(String),
    };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay SMTP Renewal Alert Failed]", detail);
    return {
      sent: false,
      to: ownerEmail,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
    };
  }
}

export async function sendAccountApprovedEmail(account: HouseAccount): Promise<EmailSendResult> {
  if (!account.email || !isSmtpConfigured()) {
    return { sent: false };
  }
  try {
    const transporter = createSmtpTransport();
    const baseUrl = getServerAppBaseUrl();
    const expiryDate = formatNepalDateTime(account.subscriptionExpiresAt);
    const isTrial = account.subscriptionTier === "trial";
    const trialDaysLabel =
      account.daysRemaining > 0
        ? `${account.daysRemaining}-Day Free Trial`
        : "Free Trial";
    const planLabel = isTrial ? trialDaysLabel : "Paid Subscription";

    const info = await transporter.sendMail({
      from: `"CuePay Nepal" <${process.env.SMTP_USER!.trim()}>`,
      to: account.email,
      subject: isTrial
        ? `Your CuePay ${trialDaysLabel} is Approved!`
        : `Your CuePay Paid Subscription is Active!`,
      text: `Hi,\n\nYour CuePay account (${account.email}) has been approved by Hridaya Adhikari.\nPlan: ${planLabel}\nActive through: ${expiryDate} NPT\n\nOpen CuePay to create your private password (or sign in): ${baseUrl}\n`,
      html: `
        <div style="font-family:Inter,system-ui,sans-serif;background:#080d1a;color:#f1f5f9;padding:28px;border-radius:16px;max-width:520px;margin:0 auto;border:1px solid #1e293b;">
          <div style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:#10b981;font-weight:700;">CuePay Nepal</div>
          <h2 style="margin:8px 0 6px;color:#ffffff;">${isTrial ? `${escapeHtml(trialDaysLabel)} Approved!` : "Paid Subscription Active!"}</h2>
          <p style="color:#cbd5e1;font-size:14px;line-height:1.6;">
            Your email <code>${escapeHtml(account.email)}</code> is now approved on <strong>CuePay</strong>.
            ${account.passwordSet ? "Sign in with your private password to continue." : "Open CuePay now to create your own private password (never visible to anyone, including the owner) and set up your club right from the dashboard."}
          </p>
          <p style="color:#34d399;font-size:14px;font-weight:600;">
            ${escapeHtml(planLabel)} Valid Until: ${escapeHtml(expiryDate)} NPT
          </p>
          <div style="margin-top:20px;">
            <a href="${baseUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:10px;font-size:14px;">
              Open CuePay Dashboard
            </a>
          </div>
        </div>
      `,
    });
    return {
      sent: true,
      to: account.email,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted.map(String),
      rejected: info.rejected.map(String),
    };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay Approval Email Error]", detail);
    return {
      sent: false,
      to: account.email,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
    };
  }
}

export async function sendOwnerTestEmail(): Promise<EmailSendResult> {
  const ownerEmail = getAdminOwnerEmail();
  if (!isSmtpConfigured()) {
    const error = "SMTP not configured";
    return { sent: false, to: ownerEmail, error, code: "SMTP_NOT_CONFIGURED" };
  }
  try {
    const transporter = createSmtpTransport();
    await transporter.verify();
    const baseUrl = getServerAppBaseUrl();
    const sentAtNpt = `${formatNepalDateTime(new Date())} NPT (Asia/Kathmandu)`;

    const info = await transporter.sendMail({
      from: `"CuePay Alerts" <${process.env.SMTP_USER!.trim()}>`,
      to: ownerEmail,
      subject: `[CuePay] Live Gmail SMTP Connected ✓`,
      text: `Hello Hridaya,\n\nYour CuePay real Gmail SMTP notification system is live and working.\nBase URL: ${baseUrl}\nTime: ${sentAtNpt}\n`,
      html: `
        <div style="font-family:Inter,system-ui,sans-serif;background:#080d1a;color:#f1f5f9;padding:24px;border-radius:16px;max-width:500px;margin:0 auto;border:1px solid #1e293b;">
          <div style="color:#10b981;font-size:12px;font-weight:700;text-transform:uppercase;">CuePay SMTP Verification</div>
          <h2 style="margin:8px 0;color:#ffffff;">Real Gmail SMTP is Live!</h2>
          <p style="color:#cbd5e1;font-size:14px;">
            New 2-Day Free Trial registrations and Paid Verification requests will arrive here with One-Click Approve, Renew &amp; Lock links.
          </p>
          <p style="color:#94a3b8;font-size:12px;">Base URL: ${escapeHtml(baseUrl)}<br/>Sent: ${escapeHtml(sentAtNpt)}</p>
        </div>
      `,
    });

    console.log("[CuePay SMTP Test Email Sent]", {
      to: ownerEmail,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted,
      rejected: info.rejected,
    });

    return {
      sent: true,
      to: ownerEmail,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted.map(String),
      rejected: info.rejected.map(String),
    };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay SMTP Test Email Failed]", detail);
    return {
      sent: false,
      to: ownerEmail,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
      response: detail.response,
    };
  }
}

/**
 * Sends a real 6-digit One-Time Password (OTP) via Gmail SMTP:
 * - Strictly protects Platform Owner (hridayaadhikari700@gmail.com) Owner Panel unlock
 * - Also used for Manager self-service private password reset
 */
export async function sendLoginOtpEmail(params: {
  to: string;
  code: string;
  clubName: string;
  isOwner: boolean;
  expiresInMinutes?: number;
}): Promise<EmailSendResult> {
  const recipient = params.to.trim().toLowerCase();
  const expiresMins = params.expiresInMinutes ?? 10;

  if (!isSmtpConfigured()) {
    const error = "SMTP not configured (missing SMTP_HOST, SMTP_USER, or SMTP_PASS).";
    console.error("[CuePay SMTP OTP Error]", error);
    return { sent: false, to: recipient, error, code: "SMTP_NOT_CONFIGURED" };
  }

  try {
    const transporter = createSmtpTransport();
    const sentAtNpt = `${formatNepalDateTime(new Date())} NPT (Asia/Kathmandu)`;
    const title = params.isOwner
      ? "Owner Admin Panel Login Code"
      : `${params.clubName} — CuePay Password Reset Code`;
    const badge = params.isOwner ? "CuePay Owner Security OTP" : "CuePay Password Reset OTP";

    const html = `
      <div style="font-family:Inter,system-ui,sans-serif;background:#080d1a;color:#f1f5f9;padding:28px;border-radius:16px;max-width:520px;margin:0 auto;border:1px solid #1e293b;">
        <div style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:#10b981;font-weight:700;">${escapeHtml(badge)}</div>
        <h2 style="margin:8px 0 6px;color:#ffffff;font-size:21px;">${escapeHtml(title)}</h2>
        <p style="margin:0 0 20px;color:#94a3b8;font-size:14px;line-height:1.5;">
          ${params.isOwner ? "Enter this 6-digit One-Time Code in CuePay to unlock the Platform Owner Admin Panel:" : "Enter this 6-digit One-Time Code in CuePay to reset your private manager password:"}
        </p>

        <div style="background:#0f172a;border:1px solid #10b98155;border-radius:14px;padding:22px;text-align:center;margin-bottom:20px;">
          <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:38px;font-weight:800;letter-spacing:10px;color:#34d399;">
            ${escapeHtml(params.code)}
          </div>
          <div style="margin-top:8px;font-size:12px;color:#94a3b8;">
            Valid for ${expiresMins} minutes • Single use only
          </div>
        </div>

        <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
          Requested at ${escapeHtml(sentAtNpt)}. If you did not request this code, you can safely ignore this email.
        </p>
      </div>
    `;

    const text = [
      `CuePay — ${title}`,
      ``,
      `Your 6-digit One-Time Code: ${params.code}`,
      `Valid for ${expiresMins} minutes (single use only).`,
      `Time (Asia/Kathmandu): ${sentAtNpt}`,
      ``,
      `If you did not request this code, ignore this email.`,
    ].join("\n");

    const info = await transporter.sendMail({
      from: `"CuePay Security" <${process.env.SMTP_USER!.trim()}>`,
      to: recipient,
      subject: `[CuePay] ${params.code} is your ${params.isOwner ? "Owner Panel" : "password reset"} verification code`,
      text,
      html,
    });

    console.log("[CuePay SMTP OTP Sent]", {
      to: recipient,
      isOwner: params.isOwner,
      messageId: info.messageId,
      response: info.response,
    });

    return {
      sent: true,
      to: recipient,
      messageId: info.messageId,
      response: info.response,
      accepted: info.accepted.map(String),
      rejected: info.rejected.map(String),
    };
  } catch (err) {
    const detail = extractSmtpError(err);
    console.error("[CuePay SMTP OTP Failed]", detail);
    return {
      sent: false,
      to: recipient,
      error: detail.message,
      code: detail.code,
      responseCode: detail.responseCode,
      response: detail.response,
    };
  }
}
