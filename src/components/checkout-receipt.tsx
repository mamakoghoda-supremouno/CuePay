"use client";

import React, { useMemo, useState } from "react";
import { BookOpen, Minus, Plus, Search, UserPlus, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDurationReadable, formatNepalDateTime, formatNpr, paisaToRupees } from "@/lib/money";
import type { CreditCustomer, MenuBillItem, TableBillingType, TableMode } from "@/lib/types";

export interface CheckoutReceiptProps {
  clubName: string;
  tableName: string;
  mode: TableMode;
  billingType?: TableBillingType;
  sessionNumber: number;
  dateTimeIso: string;
  durationSeconds: number;
  ratePerMinutePaisa: number;
  framesPlayed: number;
  ratePerFramePaisa: number;
  menuItems: MenuBillItem[];
  menuSubtotalPaisa: number;
  playCostPaisa: number;
  grandTotalPaisa: number;
  /** Optional interactive controls for frame adjustments right on the checkout screen */
  onAdjustFrames?: (delta: number) => void;
  /** Optional button to open Menu modal from checkout */
  onEditMenu?: () => void;
}

function formatRateCompact(paisa: number): string {
  const rs = paisaToRupees(paisa);
  return Number.isInteger(rs) ? String(rs) : rs.toFixed(2);
}

/**
 * Clean Standard Itemized Bill / Receipt Layout:
 * 1. Club / House Name
 * 2. Table Name & Session # + Date & Time
 * 3. All Menu items (Item | Qty | Rate | Amount)
 * 4. Final Row — Table Play Fee (Timer per-minute or Frame-based)
 * 5. Grand Total (NPR) = Menu Subtotal + Table Play Fee
 */
export const CheckoutReceipt = React.memo(function CheckoutReceipt({
  clubName,
  tableName,
  mode,
  billingType,
  sessionNumber,
  dateTimeIso,
  durationSeconds,
  ratePerMinutePaisa,
  framesPlayed,
  ratePerFramePaisa,
  menuItems,
  menuSubtotalPaisa,
  playCostPaisa,
  grandTotalPaisa,
  onAdjustFrames,
  onEditMenu,
}: CheckoutReceiptProps) {
  const isFrameBilling = billingType ? billingType === "frame" : mode === "pool";
  const typeLabel = mode === "pool" ? "Pool" : "Snooker";
  const playFeeLabel = isFrameBilling
    ? `${typeLabel} Frames (${framesPlayed} ${framesPlayed === 1 ? "frame" : "frames"} @ NPR ${formatRateCompact(ratePerFramePaisa)}/frame)`
    : `Play Time (${formatDurationReadable(durationSeconds)} @ NPR ${formatRateCompact(ratePerMinutePaisa)}/min)`;

  return (
    <div className="rounded-2xl border border-slate-700/80 bg-slate-950/90 overflow-hidden">
      {/* 1 & 2. Receipt Header: Club Name, Table & Session #, Date & Time */}
      <div className="border-b border-dashed border-slate-700/80 px-4 py-3.5 text-center space-y-1 bg-slate-900/60">
        <div className="text-base font-extrabold tracking-tight text-white">
          {clubName || "CuePay Club"}
        </div>
        <div className="text-xs font-semibold text-emerald-300">
          {tableName} ({typeLabel}) • Session #{Math.max(1, sessionNumber || 1)}
        </div>
        <div className="text-[11px] text-slate-400">{formatNepalDateTime(dateTimeIso)}</div>
      </div>

      {/* Optional Frame Adjuster & Menu Quick Edit on Checkout */}
      {(isFrameBilling && onAdjustFrames) || onEditMenu ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-4 py-2.5">
          {isFrameBilling && onAdjustFrames ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-300">Frames:</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 w-8 p-0"
                disabled={framesPlayed <= 1}
                onClick={() => onAdjustFrames(-1)}
                aria-label="Decrease frames"
              >
                <Minus className="h-3.5 w-3.5" />
              </Button>
              <span className="min-w-[2rem] text-center font-mono text-sm font-bold text-white tabular-nums">
                {framesPlayed}
              </span>
              <Button
                type="button"
                size="sm"
                className="h-8 px-2.5 font-semibold"
                onClick={() => onAdjustFrames(1)}
                aria-label="Add 1 frame"
              >
                <Plus className="h-3.5 w-3.5" /> +1 Frame
              </Button>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">Itemized Bill</span>
          )}

          {onEditMenu && (
            <Button type="button" size="sm" variant="secondary" className="h-8 text-xs" onClick={onEditMenu}>
              <UtensilsCrossed className="h-3.5 w-3.5 text-amber-400" />
              {menuItems.length > 0 ? `Edit Menu (${menuItems.length})` : "Add Menu"}
            </Button>
          )}
        </div>
      ) : null}

      {/* 3 & 4. Itemized Bill Table */}
      <div className="px-4 py-3 space-y-2.5">
        <div className="grid grid-cols-12 gap-1.5 border-b border-slate-800 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          <div className="col-span-5">Item</div>
          <div className="col-span-2 text-center">Qty</div>
          <div className="col-span-2 text-right">Rate</div>
          <div className="col-span-3 text-right">Amount</div>
        </div>

        {/* Menu Items */}
        {menuItems.length > 0 && (
          <div className="space-y-1.5 text-xs">
            {menuItems.map((item) => (
              <div key={item.id} className="grid grid-cols-12 gap-1.5 items-baseline text-slate-200">
                <div className="col-span-5 font-medium truncate" title={item.name}>
                  {item.name}
                </div>
                <div className="col-span-2 text-center font-mono tabular-nums text-slate-300">
                  {item.qty}
                </div>
                <div className="col-span-2 text-right font-mono tabular-nums text-slate-400">
                  {formatRateCompact(item.ratePaisa)}
                </div>
                <div className="col-span-3 text-right font-mono font-semibold tabular-nums text-white">
                  {formatNpr(item.amountPaisa)}
                </div>
              </div>
            ))}

            <div className="flex items-center justify-between pt-1.5 border-t border-slate-800/80 text-[11px] text-slate-400">
              <span>Menu Subtotal</span>
              <span className="font-mono font-semibold text-slate-200 tabular-nums">
                {formatNpr(menuSubtotalPaisa)}
              </span>
            </div>
          </div>
        )}

        {/* Final Row — Table Play Fee */}
        <div className="grid grid-cols-12 gap-1.5 items-baseline border-t border-dashed border-slate-700/80 pt-2.5 text-xs">
          <div className="col-span-9 font-semibold text-sky-200 leading-snug">
            {playFeeLabel}
          </div>
          <div className="col-span-3 text-right font-mono font-bold text-white tabular-nums">
            {formatNpr(playCostPaisa)}
          </div>
        </div>
      </div>

      {/* 5. Grand Total */}
      <div className="flex items-center justify-between gap-2 border-t border-amber-500/35 bg-amber-500/10 px-4 py-3.5">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-amber-200">
            Grand Total (NPR)
          </div>
          <div className="text-[11px] text-amber-200/75">
            {menuItems.length > 0
              ? `Menu ${formatNpr(menuSubtotalPaisa)} + Play ${formatNpr(playCostPaisa)}`
              : "Table Play Fee"}
          </div>
        </div>
        <div className="text-2xl sm:text-3xl font-extrabold text-amber-300 font-mono tabular-nums">
          {formatNpr(grandTotalPaisa)}
        </div>
      </div>
    </div>
  );
});

export interface CreditCheckoutPanelProps {
  grandTotalPaisa: number;
  customers: CreditCustomer[];
  loadingCustomers?: boolean;
  submitting?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirmCredit: (payload: {
    creditCustomerId?: string;
    newCustomerName?: string;
    newCustomerPhone?: string | null;
  }) => void;
}

/**
 * Inline Checkout "Put on Credit / Khata" selector panel:
 * Lets the manager pick an existing customer (searchable by name or phone)
 * OR quickly create a new customer with Name + optional Phone and save the full itemized bill.
 */
export const CreditCheckoutPanel = React.memo(function CreditCheckoutPanel({
  grandTotalPaisa,
  customers,
  loadingCustomers = false,
  submitting = false,
  error = null,
  onCancel,
  onConfirmCredit,
}: CreditCheckoutPanelProps) {
  const [mode, setMode] = useState<"existing" | "new">(customers.length > 0 ? "existing" : "new");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.phone && c.phone.toLowerCase().includes(q))
    );
  }, [customers, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId]
  );

  const canSubmit =
    !submitting &&
    (mode === "existing" ? Boolean(selectedCustomer) : newName.trim().length > 0);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    if (mode === "existing" && selectedCustomer) {
      onConfirmCredit({ creditCustomerId: selectedCustomer.id });
    } else {
      onConfirmCredit({
        newCustomerName: newName.trim(),
        newCustomerPhone: newPhone.trim() || null,
      });
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-amber-500/45 bg-slate-950/90 p-4 space-y-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
          <BookOpen className="h-4 w-4 shrink-0" />
          Put Bill on Credit / Khata
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs font-semibold text-slate-400 hover:text-white transition-colors"
        >
          Cancel
        </button>
      </div>

      {/* Mode Switch: Existing Customer vs Quick New Customer */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1 border border-slate-800">
        <button
          type="button"
          onClick={() => setMode("existing")}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
            mode === "existing"
              ? "bg-amber-500 text-slate-950"
              : "text-slate-300 hover:text-white"
          }`}
        >
          <Search className="h-3.5 w-3.5" />
          Existing ({customers.length})
        </button>
        <button
          type="button"
          onClick={() => setMode("new")}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
            mode === "new"
              ? "bg-amber-500 text-slate-950"
              : "text-slate-300 hover:text-white"
          }`}
        >
          <UserPlus className="h-3.5 w-3.5" />
          New Customer
        </button>
      </div>

      {mode === "existing" ? (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer by name or phone..."
              className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>

          {loadingCustomers ? (
            <div className="py-4 text-center text-xs text-slate-400">Loading Khata customers...</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center space-y-2">
              <p className="text-xs text-slate-400">
                {customers.length === 0
                  ? "No Khata customers yet. Add your first customer below."
                  : "No matching customer found."}
              </p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (search.trim()) setNewName(search.trim());
                  setMode("new");
                }}
              >
                <UserPlus className="h-3.5 w-3.5 text-amber-300" />
                {search.trim() ? `Add "${search.trim()}" as New Customer` : "Add New Customer"}
              </Button>
            </div>
          ) : (
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-0.5">
              {filtered.map((c) => {
                const isSelected = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? "border-amber-500 bg-amber-500/15 text-white"
                        : "border-slate-800 bg-slate-900/70 text-slate-200 hover:border-slate-700"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{c.name}</div>
                      {c.phone && <div className="text-[11px] text-slate-400">{c.phone}</div>}
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-bold font-mono tabular-nums ${
                          c.balancePaisa > 0 ? "text-amber-300" : "text-emerald-400"
                        }`}
                      >
                        {c.balancePaisa > 0 ? `Due ${formatNpr(c.balancePaisa)}` : "Settled"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              Customer Name <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Ram"
              autoFocus
              required
              maxLength={80}
              className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              Phone Number <span className="text-slate-500">(optional)</span>
            </label>
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="98XXXXXXXX"
              maxLength={30}
              className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={!canSubmit}
        className="w-full h-11 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
      >
        <BookOpen className="h-4 w-4" />
        {submitting
          ? "Saving to Credit / Khata..."
          : `Save ${formatNpr(grandTotalPaisa)} to Credit / Khata`}
      </Button>
    </form>
  );
});
