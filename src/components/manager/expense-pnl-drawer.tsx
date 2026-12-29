"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  Calculator,
  ChevronRight,
  Plus,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatNepalDate, formatNpr, rupeesToPaisa } from "@/lib/money";
import type { ClubExpense, CreditCustomer, ExpensePeriod, PnlSummary } from "@/lib/types";

const EXPENSE_CATEGORIES = [
  "Kitchen / Cafe Supplies",
  "Staff Salary",
  "Chalk, Tips & Cues",
  "Table Maintenance & Cloth",
  "New Equipment / Table Purchase",
  "Electricity & Internet",
  "Rent",
  "Cleaning & Supplies",
  "Other (Custom)",
] as const;

interface ExpensePnlResponse {
  period: ExpensePeriod;
  expenses: ClubExpense[];
  pnl: PnlSummary;
  dueCustomers: CreditCustomer[];
  totalCreditDuePaisa: number;
}

export interface ExpensePnlDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenCustomerKhata: (customerId: string) => void;
}

export function ExpensePnlDrawer({
  open,
  onClose,
  onOpenCustomerKhata,
}: ExpensePnlDrawerProps) {
  const [period, setPeriod] = useState<ExpensePeriod>("today");
  const [data, setData] = useState<ExpensePnlResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // Add Expense form state
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState("");
  const [item, setItem] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [expenseDate, setExpenseDate] = useState(() => formatNepalDate(new Date()));
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Quick Manual Total Expense override box (for managers who don't log daily items)
  const [manualExpenseStr, setManualExpenseStr] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const notify = useCallback((type: "ok" | "err", text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg((curr) => (curr?.text === text ? null : curr)), 5000);
  }, []);

  const loadData = useCallback(async (targetPeriod: ExpensePeriod) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/expenses?period=${targetPeriod}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as ExpensePnlResponse;
      setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setExpenseDate(formatNepalDate(new Date()));
    void loadData(period);
  }, [open, period, loadData]);

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    const resolvedCategory =
      category === "Other (Custom)" ? customCategory.trim() : category;
    if (!resolvedCategory) {
      notify("err", "Please enter a custom expense category.");
      return;
    }
    const parsedAmount = amountStr.trim() === "" ? NaN : Number(amountStr.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      notify("err", "Enter a valid amount (0 or more).");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: resolvedCategory,
          item: item.trim(),
          amountRupees: Math.round(parsedAmount * 100) / 100,
          expenseDate: expenseDate || formatNepalDate(new Date()),
        }),
      });
      const json = (await res.json()) as { expense?: ClubExpense; error?: string };
      if (!res.ok || !json.expense) {
        notify("err", json.error || "Could not add expense.");
        return;
      }
      setItem("");
      setAmountStr("");
      if (category === "Other (Custom)") setCustomCategory("");
      notify("ok", `Added expense: ${resolvedCategory} (${formatNpr(json.expense.amountPaisa)})`);
      await loadData(period);
    } catch {
      notify("err", "Network error adding expense.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteExpense(expenseId: string) {
    setDeletingId(expenseId);
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(expenseId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        notify("err", "Could not delete expense.");
        return;
      }
      notify("ok", "Expense deleted.");
      await loadData(period);
    } catch {
      notify("err", "Network error deleting expense.");
    } finally {
      setDeletingId(null);
    }
  }

  if (!open) return null;

  const pnl = data?.pnl;
  const loggedExpensesPaisa = pnl?.loggedExpensesPaisa ?? 0;
  const manualTrimmed = manualExpenseStr.trim();
  const manualParsed = manualTrimmed !== "" ? Number(manualTrimmed) : NaN;
  const usingManualExpense = Number.isFinite(manualParsed) && manualParsed >= 0;
  const effectiveExpensesPaisa = usingManualExpense
    ? rupeesToPaisa(manualParsed)
    : loggedExpensesPaisa;

  const totalRevenuePaisa = pnl?.totalRevenuePaisa ?? 0;
  const collectedRevenuePaisa = pnl?.collectedRevenuePaisa ?? 0;
  const creditSalesBilledPaisa = pnl?.creditSalesBilledPaisa ?? 0;
  const netProfitPaisa = totalRevenuePaisa - effectiveExpensesPaisa;
  const dueCustomers = data?.dueCustomers ?? [];
  const totalCreditDuePaisa = data?.totalCreditDuePaisa ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75" role="dialog" aria-modal="true">
      <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-700/80 bg-slate-900 shadow-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 sm:px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Calculator className="h-5 w-5 text-emerald-400 shrink-0" />
              Expense Tracker &amp; P&amp;L
            </h2>
            <p className="text-xs text-slate-400">
              Track expenses, view Cash/QR + Credit revenue, and calculate instant Profit or Loss.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Expense Tracker and P&L"
            title="Close"
            className="shrink-0 rounded-xl border border-slate-700/80 bg-slate-800/70 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Period Selector Strip */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/60 px-4 sm:px-6 py-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "today", label: "Today" },
                { id: "week", label: "This Week" },
                { id: "month", label: "This Month" },
              ] as const
            ).map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={period === p.id ? "default" : "secondary"}
                onClick={() => setPeriod(p.id)}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void loadData(period)}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {msg && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                msg.type === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-300"
              }`}
            >
              {msg.text}
            </div>
          )}

          {/* 1. Live Net Profit / Loss Card */}
          <div
            className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${
              netProfitPaisa > 0
                ? "border-emerald-500/45 bg-emerald-500/10"
                : netProfitPaisa < 0
                ? "border-rose-500/45 bg-rose-500/10"
                : "border-slate-700 bg-slate-950/70"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {netProfitPaisa > 0 ? (
                  <TrendingUp className="h-5 w-5 text-emerald-400" />
                ) : netProfitPaisa < 0 ? (
                  <TrendingDown className="h-5 w-5 text-rose-400" />
                ) : (
                  <Calculator className="h-5 w-5 text-slate-400" />
                )}
                <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  {netProfitPaisa > 0
                    ? "Net Profit"
                    : netProfitPaisa < 0
                    ? "Net Loss"
                    : "Break Even"}
                  {pnl ? ` (${pnl.fromDate === pnl.toDate ? pnl.fromDate : `${pnl.fromDate} → ${pnl.toDate}`})` : ""}
                </span>
              </div>
              <div
                className={`text-2xl sm:text-3xl font-extrabold font-mono tabular-nums ${
                  netProfitPaisa > 0
                    ? "text-emerald-400"
                    : netProfitPaisa < 0
                    ? "text-rose-400"
                    : "text-white"
                }`}
              >
                {netProfitPaisa > 0
                  ? `Net Profit: ${formatNpr(netProfitPaisa)}`
                  : netProfitPaisa < 0
                  ? `Net Loss: ${formatNpr(Math.abs(netProfitPaisa))}`
                  : `Break Even: ${formatNpr(0)}`}
              </div>
            </div>

            {/* Revenue & Expense Breakdown Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase font-semibold">Collected (Cash/QR)</div>
                <div className="mt-1 font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {formatNpr(collectedRevenuePaisa)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase font-semibold">Credit Billed</div>
                <div className="mt-1 font-mono text-sm font-bold text-amber-300 tabular-nums">
                  {formatNpr(creditSalesBilledPaisa)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase font-semibold">Total Revenue</div>
                <div className="mt-1 font-mono text-sm font-bold text-white tabular-nums">
                  {formatNpr(totalRevenuePaisa)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  {usingManualExpense ? "Manual Expense" : "Total Expenses"}
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-rose-300 tabular-nums">
                  {formatNpr(effectiveExpensesPaisa)}
                </div>
              </div>
            </div>

            {/* Quick Manual Total Expense Box */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-slate-950/80 p-3">
              <div className="min-w-0">
                <label htmlFor="quickManualExpense" className="block text-xs font-semibold text-white">
                  Quick Manual Total Expense (NPR)
                </label>
                <span className="text-[11px] text-slate-400">
                  Optional shortcut — type a total to test P&amp;L instantly without logging daily items.
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="quickManualExpense"
                  type="text"
                  inputMode="decimal"
                  value={manualExpenseStr}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9.]/g, "");
                    const parts = raw.split(".");
                    setManualExpenseStr(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : raw);
                  }}
                  placeholder={String(loggedExpensesPaisa / 100)}
                  className="h-9 w-32 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none tabular-nums"
                />
                {manualExpenseStr && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setManualExpenseStr("")}
                  >
                    Use Logged
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* 2. Add Expense Form */}
          <form
            onSubmit={handleAddExpense}
            className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4 space-y-3"
          >
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
              Add New Expense
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="expenseCategory" className="block text-xs text-slate-300 mb-1">
                  Category
                </label>
                <select
                  id="expenseCategory"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {category === "Other (Custom)" ? (
                <div>
                  <label htmlFor="expenseCustomCat" className="block text-xs text-slate-300 mb-1">
                    Custom Category <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="expenseCustomCat"
                    type="text"
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="e.g. Tournament Prizes"
                    maxLength={80}
                    required
                    className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="expenseDate" className="block text-xs text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    id="expenseDate"
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-mono text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className={category === "Other (Custom)" ? "sm:col-span-1" : "sm:col-span-2"}>
                <label htmlFor="expenseItem" className="block text-xs text-slate-300 mb-1">
                  Item / Note
                </label>
                <input
                  id="expenseItem"
                  type="text"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  placeholder="e.g. Milk & tea leaves"
                  maxLength={150}
                  className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {category === "Other (Custom)" && (
                <div>
                  <label htmlFor="expenseDateCustom" className="block text-xs text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    id="expenseDateCustom"
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-mono text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label htmlFor="expenseAmount" className="block text-xs text-slate-300 mb-1">
                  Amount (NPR) <span className="text-rose-400">*</span>
                </label>
                <input
                  id="expenseAmount"
                  type="text"
                  inputMode="decimal"
                  value={amountStr}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9.]/g, "");
                    const parts = raw.split(".");
                    setAmountStr(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : raw);
                  }}
                  placeholder="0"
                  required
                  className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={saving || amountStr.trim() === ""}>
                <Plus className="h-3.5 w-3.5" />
                {saving ? "Adding..." : "Add Expense"}
              </Button>
            </div>
          </form>

          {/* 3. Logged Expenses List for Selected Period */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
              <span>Logged Expenses ({data?.expenses.length ?? 0})</span>
              <span className="font-mono text-rose-300">{formatNpr(loggedExpensesPaisa)}</span>
            </div>

            {!data || data.expenses.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
                No expenses logged for this period yet.
              </div>
            ) : (
              <div className="space-y-2">
                {data.expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/75 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {exp.category}
                        {exp.item ? ` — ${exp.item}` : ""}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {exp.expenseDate}
                        {exp.recordedByName ? ` • ${exp.recordedByName}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-bold text-rose-300 tabular-nums">
                        {formatNpr(exp.amountPaisa)}
                      </span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-rose-400 hover:text-rose-300"
                        disabled={deletingId === exp.id}
                        onClick={() => void handleDeleteExpense(exp.id)}
                        title="Delete expense"
                        aria-label={`Delete expense ${exp.category}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Always-Visible Credit Due Summary */}
          <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                <BookOpen className="h-4 w-4" />
                Total Credit to Be Collected
              </div>
              <span className="text-xs text-slate-300">
                {dueCustomers.length} {dueCustomers.length === 1 ? "person" : "people"} with dues
              </span>
            </div>
            <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums">
              {formatNpr(totalCreditDuePaisa)}
            </div>
            {dueCustomers.length > 0 && (
              <div className="grid gap-1.5 sm:grid-cols-2 pt-1">
                {dueCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCustomerKhata(c.id);
                    }}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 hover:border-amber-500/45 px-3 py-2 text-left transition-colors"
                  >
                    <span className="text-xs font-semibold text-white truncate">{c.name}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-amber-300 tabular-nums shrink-0">
                      {formatNpr(c.balancePaisa)}
                      <ChevronRight className="h-3 w-3 text-slate-500" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
