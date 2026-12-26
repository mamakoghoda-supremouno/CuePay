import { NextResponse } from "next/server";
import { getAdminOwnerEmail, sendAccountApprovedEmail, verifySignedEmailActionToken } from "@/lib/mailer";
import { manageAccountSubscription } from "@/lib/house-engine";
import { formatNepalDate, formatNepalDateTime } from "@/lib/money";
import { getServerAppBaseUrl } from "@/lib/server-url";

export const dynamic = "force-dynamic";

function renderHtmlPage(params: {
  title: string;
  badge: string;
  badgeColor: string;
  body: string;
  panelUrl: string;
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${params.title} — CuePay</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#080d1a;color:#f8fafc;font-family:Inter,system-ui,sans-serif;padding:20px;">
  <div style="max-width:460px;width:100%;background:#0f172a;border:1px solid #1e293b;border-radius:18px;padding:28px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.45);">
    <div style="display:inline-block;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:700;background:${params.badgeColor}22;color:${params.badgeColor};border:1px solid ${params.badgeColor}55;margin-bottom:14px;">
      ${params.badge}
    </div>
    <h1 style="margin:0 0 10px;font-size:22px;color:#ffffff;">${params.title}</h1>
    <p style="margin:0 0 22px;font-size:14px;color:#cbd5e1;line-height:1.6;">${params.body}</p>
    <a href="${params.panelUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px;font-size:14px;">
      Open Owner Admin Panel
    </a>
  </div>
</body>
</html>`;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";
  const panelUrl = `${getServerAppBaseUrl()}/owner`;

  const verified = verifySignedEmailActionToken(token);
  if (!verified) {
    return new NextResponse(
      renderHtmlPage({
        title: "Invalid or Expired Link",
        badge: "VERIFICATION FAILED",
        badgeColor: "#f43f5e",
        body: "This one-click action link is invalid or has expired. You can still manage all clubs directly in your Owner Admin Panel.",
        panelUrl,
      }),
      { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  try {
    const ownerEmail = getAdminOwnerEmail();
    const updated = await manageAccountSubscription({
      accountId: verified.accountId,
      action: verified.action,
      ownerEmail,
    });

    if (!updated) {
      return new NextResponse(
        renderHtmlPage({
          title: "Account Not Found",
          badge: "NOT FOUND",
          badgeColor: "#f59e0b",
          body: "This CuePay account no longer exists.",
          panelUrl,
        }),
        { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }

    const emailLabel = updated.email || updated.username;
    const clubLabel = updated.clubName || updated.fullName;

    if (verified.action === "approve") {
      sendAccountApprovedEmail(updated).catch(() => {});
      return new NextResponse(
        renderHtmlPage({
          title: `Approved: ${emailLabel}`,
          badge: "2-DAY FREE TRIAL GRANTED",
          badgeColor: "#10b981",
          body: `<strong>${emailLabel}</strong> is now active with a <strong>2-Day Free Trial (48 hours)</strong> until <strong>${formatNepalDateTime(updated.subscriptionExpiresAt)} NPT</strong>. They can now create their own private password and access CuePay.`,
          panelUrl,
        }),
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }

    if (verified.action === "extend_1m" || verified.action === "extend_3m" || verified.action === "extend_1y") {
      sendAccountApprovedEmail(updated).catch(() => {});
      const extLabel =
        verified.action === "extend_1y"
          ? "PAID +1 YEAR ACTIVATED"
          : verified.action === "extend_3m"
          ? "PAID +3 MONTHS ACTIVATED"
          : "PAID +1 MONTH ACTIVATED";
      return new NextResponse(
        renderHtmlPage({
          title: `Paid Plan Active: ${clubLabel}`,
          badge: extLabel,
          badgeColor: "#10b981",
          body: `<strong>${clubLabel}</strong> (<code>${emailLabel}</code>) is now an active paid subscriber through <strong>${formatNepalDate(updated.subscriptionExpiresAt)}</strong>.`,
          panelUrl,
        }),
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }

    return new NextResponse(
      renderHtmlPage({
        title: `Locked: ${clubLabel}`,
        badge: "ACCOUNT LOCKED & SIGNED OUT",
        badgeColor: "#f43f5e",
        body: `<strong>${clubLabel}</strong> (<code>${emailLabel}</code>) has been locked, their active session has been terminated, and they cannot access CuePay.`,
        panelUrl,
      }),
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not process action";
    return new NextResponse(
      renderHtmlPage({
        title: "Action Error",
        badge: "ERROR",
        badgeColor: "#f43f5e",
        body: msg,
        panelUrl,
      }),
      { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}
