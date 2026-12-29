"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Ban,
  CalendarPlus,
  CheckCircle2,
  LogOut,
  Mail,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeSwitcher } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatNepalDate, formatNepalDateTime } from "@/lib/money";
import type { HouseAccount } from "@/lib/types";

interface OwnerPanelResponse {
  owner: HouseAccount;
  accounts: HouseAccount[];
  stats: {
    total: number;
    pending: number;
    active: number;
    trial: number;
    paid: number;
    expired: number;
    suspended: number;
  };
  smtpConfigured: boolean;
}

function isPending(status: HouseAccount["status"]): boolean {
  return status === "pending" || status === "pending_verification";
}

function recomputeOwnerStats(accounts: HouseAccount[]): OwnerPanelResponse["stats"] {
  let pending = 0;
  let active = 0;
  let trial = 0;
  let paid = 0;
  let expired = 0;
  let suspended = 0;

  for (const a of accounts) {
    if (isPending(a.status)) pending++;
    else if (a.status === "suspended") suspended++;
    else if (a.isExpired) expired++;
    else {
      active++;
      if (a.subscriptionTier === "trial") trial++;
      else paid++;
    }
  }

  return { total: accounts.length, pending, active, trial, paid, expired, suspended };
}

type OwnerAction =
  | "approve"
  | "add_days"
  | "extend_1m"
  | "extend_3m"
  | "extend_1y"
  | "suspend"
  | "activate"
  | "delete";

interface OwnerActionOptions {
  days?: number;
  tier?: "trial" | "paid";
}

const OwnerAccountRow = React.memo(function OwnerAccountRow({
  acc,
  onAction,
}: {
  acc: HouseAccount;
  onAction: (accountId: string, action: OwnerAction, label: string, options?: OwnerActionOptions) => void;
}) {
  const [customDaysStr, setCustomDaysStr] = useState("7");
  const accPending = isPending(acc.status);
  const badgeStatus = accPending
    ? "awaiting_payment"
    : acc.status === "suspended"
    ? "suspended"
    : acc.isExpired
    ? "expired"
    : "active";
  const badgeLabel = accPending
    ? "Pending Approval"
    : acc.status === "suspended"
    ? "Locked (Signed Out)"
    : acc.isExpired
    ? acc.subscriptionTier === "trial"
      ? "Trial Expired"
      : "Subscription Expired"
    : acc.subscriptionTier === "trial"
    ? `Free Trial (${acc.daysRemaining}d left)`
    : `Paid (${acc.daysRemaining}d left)`;

  const displayTitle =
    acc.clubName && acc.clubName !== "My Snooker Club" ? acc.clubName : acc.email || acc.username;
  const accountLabel = acc.email || displayTitle;

  const parsedCustomDays = /^\d+$/.test(customDaysStr.trim())
    ? Number.parseInt(customDaysStr.trim(), 10)
    : 0;
  const isCustomDaysValid = Number.isInteger(parsedCustomDays) && parsedCustomDays >= 1 && parsedCustomDays <= 3650;

  function handleAddCustomDays(e: React.FormEvent) {
    e.preventDefault();
    if (!isCustomDaysValid) return;
    onAction(
      acc.id,
      "add_days",
      `Added +${parsedCustomDays} ${parsedCustomDays === 1 ? "day" : "days"} to ${accountLabel}`,
      { days: parsedCustomDays }
    );
  }

  return (
    <Card>
      <CardContent className="p-5 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-white">{displayTitle}</h3>
              <span className="font-mono text-xs text-emerald-300">{acc.email || "No Email"}</span>
              <StatusBadge status={badgeStatus} label={badgeLabel} />
            </div>
            <div className="text-xs text-slate-500">
              Registered: {formatNepalDate(acc.createdAt)}
              {acc.subscriptionExpiresAt && (
                <span>
                  {" "}
                  • Expires:{" "}
                  <strong className={acc.isExpired ? "text-rose-300" : "text-emerald-300"}>
                    {formatNepalDate(acc.subscriptionExpiresAt)}
                  </strong>
                  <span className="text-slate-500"> ({formatNepalDateTime(acc.subscriptionExpiresAt)} NPT)</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {accPending && (
              <Button
                size="sm"
                onClick={() =>
                  onAction(
                    acc.id,
                    "approve",
                    `Approved ${accountLabel} with a 2-Day Free Trial`
                  )
                }
              >
                <CheckCircle2 className="h-4 w-4" /> Approve (2d Trial)
              </Button>
            )}

            <Button
              size="sm"
              variant="secondary"
              className="border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              onClick={() =>
                onAction(
                  acc.id,
                  "add_days",
                  `Added 7-Day Free Trial to ${accountLabel}`,
                  { days: 7, tier: "trial" }
                )
              }
              title="Add 7 days free trial from current expiry (or today if expired)"
            >
              <CalendarPlus className="h-3.5 w-3.5 text-amber-300" /> 7d Free Trial
            </Button>

            {/* Custom + Days input & Add Days button */}
            <form onSubmit={handleAddCustomDays} className="inline-flex items-center gap-1.5">
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute left-2.5 text-xs font-bold text-emerald-400">
                  +
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={customDaysStr}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
                    setCustomDaysStr(cleaned);
                  }}
                  placeholder="Days"
                  aria-label={`Custom days to add for ${accountLabel}`}
                  className="h-8 w-20 rounded-lg border border-slate-700 bg-slate-950/90 pl-6 pr-2 text-xs font-semibold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 tabular-nums"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={!isCustomDaysValid}
                className="h-8 px-2.5 text-xs"
              >
                <CalendarPlus className="h-3.5 w-3.5" /> Add Days
              </Button>
            </form>

            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction(acc.id, "extend_1m", `Activated Paid +1 Month for ${accountLabel}`)}
            >
              <CalendarPlus className="h-3.5 w-3.5 text-emerald-400" /> +1 Month
            </Button>

            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction(acc.id, "extend_3m", `Activated Paid +3 Months for ${accountLabel}`)}
            >
              +3 Months
            </Button>

            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction(acc.id, "extend_1y", `Activated Paid +1 Year for ${accountLabel}`)}
            >
              +1 Year
            </Button>

            {acc.status === "suspended" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onAction(acc.id, "activate", `Unlocked ${accountLabel}`)}
              >
                <Unlock className="h-3.5 w-3.5 text-emerald-400" /> Unlock
              </Button>
            ) : (
              <Button
                size="sm"
                variant="destructive"
                onClick={() =>
                  onAction(
                    acc.id,
                    "suspend",
                    `Locked ${accountLabel} & immediately signed out active sessions`
                  )
                }
              >
                <Ban className="h-3.5 w-3.5" /> Lock
              </Button>
            )}

            <Button
              size="icon"
              variant="ghost"
              onClick={() => onAction(acc.id, "delete", `Deleted ${accountLabel}`)}
              title="Delete account"
            >
              <Trash2 className="h-4 w-4 text-rose-400" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
});

export default function OwnerAdminPage() {
  const router = useRouter();
  const [data, setData] = useState<OwnerPanelResponse | null>(null);
  const dataRef = useRef<OwnerPanelResponse | null>(null);
  dataRef.current = data;
  const [loading, setLoading] = useState(true);

  const [filter, setFilter] = useState<"all" | "pending" | "active" | "expired" | "suspended">("all");
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/owner/accounts", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        // Unified auth: redirect unauthenticated visitors straight to the main Sign In screen
        router.replace("/");
        return;
      }
      const json = (await res.json()) as OwnerPanelResponse;
      setData(json);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  const notify = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  }, []);

  const runAction = useCallback(
    async (accountId: string, action: OwnerAction, label: string, options?: OwnerActionOptions) => {
      if (action === "delete" && !confirm("Permanently remove this account?")) return;
      const prev = dataRef.current;
      if (!prev) return;

      const now = Date.now();
      let nextAccounts: HouseAccount[];
      let optimisticExpiryIso: string | null = null;
      if (action === "delete") {
        nextAccounts = prev.accounts.filter((a) => a.id !== accountId);
      } else {
        nextAccounts = prev.accounts.map((a) => {
          if (a.id !== accountId) return a;
          if (action === "approve") {
            const exp = new Date(now + 48 * 3600_000).toISOString();
            optimisticExpiryIso = exp;
            return {
              ...a,
              status: "active",
              subscriptionTier: "trial",
              subscriptionExpiresAt: exp,
              isExpired: false,
              hoursRemaining: 48,
              daysRemaining: 2,
            };
          }
          if (action === "add_days") {
            const addDays = Math.max(1, Math.floor(options?.days ?? 7));
            const existingMs = a.subscriptionExpiresAt ? new Date(a.subscriptionExpiresAt).getTime() : 0;
            const base = Number.isFinite(existingMs) && existingMs > now ? existingMs : now;
            const expMs = base + addDays * 86_400_000;
            const exp = new Date(expMs).toISOString();
            optimisticExpiryIso = exp;
            const daysLeft = Math.max(1, Math.ceil((expMs - now) / 86_400_000));
            const nextTier =
              options?.tier ?? (a.subscriptionTier === "paid" && !a.isExpired ? "paid" : "trial");
            return {
              ...a,
              status: "active",
              subscriptionTier: nextTier,
              subscriptionExpiresAt: exp,
              isExpired: false,
              daysRemaining: daysLeft,
              hoursRemaining: daysLeft * 24,
            };
          }
          if (action === "extend_1m" || action === "extend_3m" || action === "extend_1y") {
            const addDays = action === "extend_1m" ? 30 : action === "extend_3m" ? 90 : 365;
            const existingMs = a.subscriptionExpiresAt ? new Date(a.subscriptionExpiresAt).getTime() : 0;
            const base = Number.isFinite(existingMs) && existingMs > now ? existingMs : now;
            const expMs = base + addDays * 86_400_000;
            const exp = new Date(expMs).toISOString();
            optimisticExpiryIso = exp;
            const daysLeft = Math.max(1, Math.ceil((expMs - now) / 86_400_000));
            return {
              ...a,
              status: "active",
              subscriptionTier: "paid",
              subscriptionExpiresAt: exp,
              isExpired: false,
              daysRemaining: daysLeft,
              hoursRemaining: daysLeft * 24,
            };
          }
          if (action === "suspend") {
            return { ...a, status: "suspended" };
          }
          return { ...a, status: "active" };
        });
      }

      // Immediate optimistic UI update (~16ms)
      setData({
        ...prev,
        accounts: nextAccounts,
        stats: recomputeOwnerStats(nextAccounts),
      });
      notify(
        "ok",
        optimisticExpiryIso ? `${label} — New expiry: ${formatNepalDate(optimisticExpiryIso)}` : label
      );

      try {
        const res = await fetch("/api/owner/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accountId,
            action,
            ...(options?.days !== undefined ? { days: options.days } : {}),
            ...(options?.tier !== undefined ? { tier: options.tier } : {}),
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          account?: HouseAccount | null;
          error?: string;
        } | null;
        if (!res.ok) {
          setData(prev);
          notify("err", json?.error || "Action failed on server — reverted.");
          return;
        }
        if (action !== "delete" && json?.account) {
          const savedAcc = json.account;
          setData((curr) => {
            if (!curr) return curr;
            const reconciled = curr.accounts.map((a) => (a.id === savedAcc.id ? savedAcc : a));
            return {
              ...curr,
              accounts: reconciled,
              stats: recomputeOwnerStats(reconciled),
            };
          });
          if (savedAcc.subscriptionExpiresAt && (action === "add_days" || action === "approve" || action.startsWith("extend_"))) {
            notify(
              "ok",
              `${label} — Saved! New expiry: ${formatNepalDate(savedAcc.subscriptionExpiresAt)} (${savedAcc.daysRemaining} ${savedAcc.daysRemaining === 1 ? "day" : "days"} left)`
            );
          }
        }
      } catch {
        setData(prev);
        notify("err", "Network error — reverted.");
      }
    },
    [notify]
  );

  async function handleSendTestEmail() {
    setSendingTestEmail(true);
    try {
      const res = await fetch("/api/owner/test-email", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify("err", json.error || "SMTP test email failed");
      } else {
        notify("ok", `Live test email sent to ${data?.owner.email} via Gmail SMTP!`);
      }
    } catch {
      notify("err", "Network error sending test email");
    } finally {
      setSendingTestEmail(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/accounts/logout", { method: "POST" });
    router.replace("/");
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-9 w-9 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  const filtered = data.accounts.filter((a) => {
    if (filter === "all") return true;
    if (filter === "pending") return isPending(a.status);
    if (filter === "suspended") return a.status === "suspended";
    if (filter === "expired") return a.status === "active" && a.isExpired;
    return a.status === "active" && !a.isExpired;
  });

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/95">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <BrandLogo href="/owner" subtitle="Master Control — Hridaya Adhikari" />
          <div className="flex items-center gap-2">
            <ThemeSwitcher compact />
            <Button
              size="sm"
              variant="secondary"
              disabled={sendingTestEmail}
              onClick={handleSendTestEmail}
              title="Send a live verification email via Gmail SMTP"
            >
              <Send className="h-3.5 w-3.5 text-emerald-400" />
              {sendingTestEmail ? "Sending..." : "Test SMTP"}
            </Button>
            <Button size="sm" variant="ghost" onClick={handleLogout} title="Sign Out">
              <LogOut className="h-4 w-4 text-slate-400" /> Sign Out
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-amber-400" /> CuePay Approval &amp; Subscription Control
            </h1>
            <p className="text-sm text-slate-400 mt-1 flex flex-wrap items-center gap-2">
              <span>
                Signed in as <strong>{data.owner.fullName}</strong> ({data.owner.email}).
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  data.smtpConfigured
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                }`}
              >
                <Mail className="h-3 w-3" />
                {data.smtpConfigured ? "Gmail SMTP Active" : "SMTP Not Configured"}
              </span>
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Privacy-isolated control panel: manages account approvals, custom Free Trials, Paid Subscriptions, and Account Locks only. Manager passwords, club dashboards, rates, QRs, and club data remain strictly private. Locking a user immediately interrupts their session and signs them out.
            </p>
          </div>
        </div>

        {toast && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm font-semibold ${
              toast.type === "ok"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/35 bg-rose-500/10 text-rose-300"
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-4 border-amber-500/35">
            <div className="text-xs text-slate-400">Pending Approval</div>
            <div className="mt-1 text-2xl font-bold text-amber-300 tabular-nums">{data.stats.pending}</div>
          </Card>
          <Card className="p-4 border-emerald-500/35">
            <div className="text-xs text-slate-400">Active (Trial + Paid)</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-emerald-400 tabular-nums">{data.stats.active}</span>
              <span className="text-xs text-slate-400">
                {data.stats.trial} trial • {data.stats.paid} paid
              </span>
            </div>
          </Card>
          <Card className="p-4 border-rose-500/35">
            <div className="text-xs text-slate-400">Expired</div>
            <div className="mt-1 text-2xl font-bold text-rose-300 tabular-nums">{data.stats.expired}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-slate-400">Locked / Suspended</div>
            <div className="mt-1 text-2xl font-bold text-slate-300 tabular-nums">{data.stats.suspended}</div>
          </Card>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap gap-2">
          {(["all", "pending", "active", "expired", "suspended"] as const).map((f) => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? "default" : "secondary"}
              onClick={() => setFilter(f)}
              className="capitalize"
            >
              {f}
            </Button>
          ))}
        </div>

        {/* Accounts List */}
        {filtered.length === 0 ? (
          <Card className="p-10 text-center text-sm text-slate-400">
            No accounts in this category yet. New registrations appear here immediately.
          </Card>
        ) : (
          <div className="grid gap-4">
            {filtered.map((acc) => (
              <OwnerAccountRow key={acc.id} acc={acc} onAction={runAction} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
