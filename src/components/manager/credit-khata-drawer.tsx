"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Banknote,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  downloadCreditBillInvoicePdf,
  downloadCreditPaymentReceiptPdf,
  downloadCustomerStatementPdf,
  formatCreditPlayFeeLine,
} from "@/lib/credit-invoice";
import { formatNepalDateTime, formatNpr, paisaToRupees } from "@/lib/money";
import type { CreditCustomer, CreditLedgerEntry, CreditRepaymentMethod } from "@/lib/types";

interface CreditKhataDrawerProps {
  open: boolean;
  clubName: string;
  initialCustomerId?: string | null;
  onClose: () => void;
  onSummaryChange?: (summary: {
    customerCount: number;
    customersWithDueCount: number;
    totalPendingPaisa: number;
  }) => void;
}

const REPAYMENT_METHODS: Array<{ value: CreditRepaymentMethod; label: string }> = [
  { value: "cash", label: "Cash" },
  { value: "esewa", label: "eSewa" },
  { value: "khalti", label: "Khalti" },
  { value: "bank_qr", label: "Bank QR" },
];

function formatMethodLabel(m: CreditRepaymentMethod | null): string {
  switch (m) {
    case "esewa":
      return "eSewa";
    case "khalti":
      return "Khalti";
    case "bank_qr":
      return "Bank / Business QR";
    default:
      return "Cash";
  }
}

function sortCustomersAZ(list: CreditCustomer[]): CreditCustomer[] {
  return [...list].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })
  );
}

function computeSummary(list: CreditCustomer[]) {
  let totalPendingPaisa = 0;
  let customersWithDueCount = 0;
  for (const c of list) {
    if (c.balancePaisa > 0) {
      totalPendingPaisa += c.balancePaisa;
      customersWithDueCount += 1;
    }
  }
  return {
    customerCount: list.length,
    customersWithDueCount,
    totalPendingPaisa,
  };
}

export function CreditKhataDrawer({
  open,
  clubName,
  initialCustomerId = null,
  onClose,
  onSummaryChange,
}: CreditKhataDrawerProps) {
  const [customers, setCustomers] = useState<CreditCustomer[]>([]);
  const customersRef = useRef<CreditCustomer[]>([]);
  customersRef.current = customers;
  const [summary, setSummary] = useState({
    customerCount: 0,
    customersWithDueCount: 0,
    totalPendingPaisa: 0,
  });
  const [loadingList, setLoadingList] = useState(false);
  const [search, setSearch] = useState("");

  // Add New Customer inline form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [creatingCustomer, setCreatingCustomer] = useState(false);

  // Selected customer ledger detail
  const [selectedCustomer, setSelectedCustomer] = useState<CreditCustomer | null>(null);
  const [entries, setEntries] = useState<CreditLedgerEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);

  // Record Payment inline form
  const [showPayForm, setShowPayForm] = useState(false);
  const [payAmountStr, setPayAmountStr] = useState("");
  const [payMethod, setPayMethod] = useState<CreditRepaymentMethod>("cash");
  const [payNote, setPayNote] = useState("");
  const [recordingPay, setRecordingPay] = useState(false);

  // Download states & inline status toast
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const notify = useCallback((type: "ok" | "err", text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg((curr) => (curr?.text === text ? null : curr)), 6000);
  }, []);

  const loadCustomers = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetch("/api/credits", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        customers: CreditCustomer[];
        summary: {
          customerCount: number;
          customersWithDueCount: number;
          totalPendingPaisa: number;
        };
      };
      const sorted = sortCustomersAZ(json.customers || []);
      setCustomers(sorted);
      const nextSummary = json.summary || computeSummary(sorted);
      setSummary(nextSummary);
      onSummaryChange?.(nextSummary);
    } finally {
      setLoadingList(false);
    }
  }, [onSummaryChange]);

  const loadLedger = useCallback(
    async (customerId: string) => {
      setLoadingLedger(true);
      try {
        const res = await fetch(`/api/credits/${encodeURIComponent(customerId)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          notify("err", "Could not load customer Khata ledger.");
          return;
        }
        const json = (await res.json()) as {
          customer: CreditCustomer;
          entries: CreditLedgerEntry[];
        };
        setSelectedCustomer(json.customer);
        setEntries(json.entries || []);
      } finally {
        setLoadingLedger(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setShowPayForm(false);
    void loadCustomers();
    if (initialCustomerId) {
      void loadLedger(initialCustomerId);
    } else {
      setSelectedCustomer(null);
      setEntries([]);
    }
  }, [open, initialCustomerId, loadCustomers, loadLedger]);

  // Always display customers sorted alphabetically A-Z, filtered instantly by name or phone
  const filteredCustomers = useMemo(() => {
    const sorted = sortCustomersAZ(customers);
    const q = search.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.phone && c.phone.toLowerCase().includes(q))
    );
  }, [customers, search]);

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    setCreatingCustomer(true);
    try {
      const res = await fetch("/api/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          phone: newPhone.trim() || null,
        }),
      });
      const json = (await res.json()) as { customer?: CreditCustomer; error?: string };
      if (!res.ok || !json.customer) {
        notify("err", json.error || "Could not create customer.");
        return;
      }
      const created = json.customer;
      setNewName("");
      setNewPhone("");
      setShowAddForm(false);
      const nextCustomers = sortCustomersAZ([
        ...customersRef.current.filter((c) => c.id !== created.id),
        created,
      ]);
      const nextSummary = computeSummary(nextCustomers);
      setCustomers(nextCustomers);
      setSummary(nextSummary);
      onSummaryChange?.(nextSummary);
      notify("ok", `Added ${created.name} to Credit / Khata.`);
      setSelectedCustomer(created);
      setEntries([]);
    } catch {
      notify("err", "Network error creating customer.");
    } finally {
      setCreatingCustomer(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer) return;
    const parsed = Number(payAmountStr.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      notify("err", "Enter a valid repayment amount in NPR.");
      return;
    }

    setRecordingPay(true);
    try {
      const res = await fetch(
        `/api/credits/${encodeURIComponent(selectedCustomer.id)}/payments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amountRupees: parsed,
            paymentMethod: payMethod,
            note: payNote.trim() || null,
          }),
        }
      );
      const json = (await res.json()) as {
        customer?: CreditCustomer;
        entry?: CreditLedgerEntry;
        error?: string;
      };
      if (!res.ok || !json.customer || !json.entry) {
        notify("err", json.error || "Could not record payment.");
        return;
      }

      const updatedCustomer = json.customer;
      const newEntry = json.entry;

      // Immediately update customer detail, ledger entries, A-Z list, and global summary without needing a refresh
      const currCustomers = customersRef.current;
      const nextCustomers = sortCustomersAZ(
        currCustomers.some((c) => c.id === updatedCustomer.id)
          ? currCustomers.map((c) => (c.id === updatedCustomer.id ? updatedCustomer : c))
          : [...currCustomers, updatedCustomer]
      );
      const nextSummary = computeSummary(nextCustomers);
      setSelectedCustomer(updatedCustomer);
      setEntries((prev) => [newEntry, ...prev.filter((item) => item.id !== newEntry.id)]);
      setCustomers(nextCustomers);
      setSummary(nextSummary);
      onSummaryChange?.(nextSummary);

      setPayAmountStr("");
      setPayNote("");
      setShowPayForm(false);
      notify(
        "ok",
        `Recorded ${formatNpr(newEntry.amountPaisa)} payment (${formatMethodLabel(newEntry.paymentMethod)}) from ${updatedCustomer.name}. Remaining due: ${formatNpr(updatedCustomer.balancePaisa)}`
      );
    } catch {
      notify("err", "Network error recording payment.");
    } finally {
      setRecordingPay(false);
    }
  }

  async function handleDownloadInvoice(entry: CreditLedgerEntry) {
    if (!selectedCustomer) return;
    setDownloadingId(entry.id);
    try {
      await downloadCreditBillInvoicePdf({
        clubName,
        customer: selectedCustomer,
        entry,
      });
    } catch {
      notify("err", "Could not generate PDF invoice.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleDownloadReceipt(entry: CreditLedgerEntry) {
    if (!selectedCustomer) return;
    setDownloadingId(entry.id);
    try {
      await downloadCreditPaymentReceiptPdf({
        clubName,
        customer: selectedCustomer,
        entry,
      });
    } catch {
      notify("err", "Could not generate PDF payment receipt.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleDownloadStatement() {
    if (!selectedCustomer) return;
    setDownloadingId("statement");
    try {
      await downloadCustomerStatementPdf({
        clubName,
        customer: selectedCustomer,
        entries,
      });
    } catch {
      notify("err", "Could not generate Khata statement PDF.");
    } finally {
      setDownloadingId(null);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75" role="dialog" aria-modal="true">
      <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-700/80 bg-slate-900 shadow-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 sm:px-6 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedCustomer && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCustomer(null);
                  setEntries([]);
                  setShowPayForm(false);
                }}
                className="shrink-0 rounded-xl border border-slate-700 bg-slate-800/80 p-1.5 text-slate-200 hover:bg-slate-700 transition-colors"
                title="Back to customer list"
                aria-label="Back to customer list"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white flex items-center gap-2 truncate">
                <BookOpen className="h-5 w-5 text-amber-400 shrink-0" />
                <span className="truncate">
                  {selectedCustomer ? selectedCustomer.name : "Credit / Khata Directory (A–Z)"}
                </span>
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {selectedCustomer
                  ? selectedCustomer.phone
                    ? `Phone: ${selectedCustomer.phone} • Itemized bills & payment receipts`
                    : "Customer itemized credit bills & payment receipts"
                  : `${summary.customerCount} customers sorted A–Z • ${summary.customersWithDueCount} with pending dues`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Credit Khata"
            title="Close"
            className="shrink-0 rounded-xl border border-slate-700/80 bg-slate-800/70 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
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

          {!selectedCustomer ? (
            /* ==================== A-Z CUSTOMER DIRECTORY VIEW ==================== */
            <>
              {/* Summary Strip */}
              <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/80">
                    Total Pending Khata Balance
                  </div>
                  <div className="mt-0.5 text-2xl sm:text-3xl font-extrabold text-amber-300 font-mono tabular-nums">
                    {formatNpr(summary.totalPendingPaisa)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void loadCustomers()}
                    disabled={loadingList}
                    title="Refresh Khata list"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} />
                    Refresh
                  </Button>
                  <Button size="sm" onClick={() => setShowAddForm((v) => !v)}>
                    <UserPlus className="h-3.5 w-3.5" />
                    New Customer
                  </Button>
                </div>
              </div>

              {/* Add Customer Inline Form */}
              {showAddForm && (
                <form
                  onSubmit={handleCreateCustomer}
                  className="rounded-2xl border border-slate-700/80 bg-slate-950/80 p-4 space-y-3"
                >
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    Add New Credit / Khata Customer
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Customer Name <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="e.g. Ram"
                        required
                        maxLength={80}
                        className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Phone Number <span className="text-slate-500">(optional)</span>
                      </label>
                      <input
                        type="tel"
                        value={newPhone}
                        onChange={(e) => setNewPhone(e.target.value)}
                        placeholder="98XXXXXXXX"
                        maxLength={30}
                        className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowAddForm(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={creatingCustomer || !newName.trim()}>
                      <Plus className="h-3.5 w-3.5" />
                      {creatingCustomer ? "Saving..." : "Save Customer"}
                    </Button>
                  </div>
                </form>
              )}

              {/* Fast Search Input (Name or Phone) */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by customer name or phone number..."
                  aria-label="Search credit customers by name or phone"
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950/90 pl-10 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Alphabetical A-Z Customer Rows */}
              {loadingList && customers.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  Loading Credit / Khata accounts...
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/50 p-10 text-center space-y-2">
                  <BookOpen className="h-8 w-8 text-slate-500 mx-auto" />
                  <p className="text-sm font-semibold text-slate-300">
                    {customers.length === 0
                      ? "No Credit / Khata customers yet"
                      : "No customers match your search"}
                  </p>
                  <p className="text-xs text-slate-500">
                    Choose &ldquo;Credit / Khata&rdquo; during table checkout or add a customer here to track pay-later bills.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                    <span>Customers (A–Z)</span>
                    <span>
                      Showing {filteredCustomers.length} of {customers.length}
                    </span>
                  </div>
                  {filteredCustomers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => void loadLedger(c.id)}
                      className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/75 hover:border-amber-500/45 hover:bg-slate-950 p-4 text-left transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-white truncate">{c.name}</span>
                          {c.balancePaisa === 0 && (
                            <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                              Settled
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-400">
                          {c.phone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3" /> {c.phone}
                            </span>
                          )}
                          <span>
                            {c.entryCount} {c.entryCount === 1 ? "entry" : "entries"}
                          </span>
                          <span>Updated {formatNepalDateTime(c.lastActivityAt)}</span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          Pending Due
                        </div>
                        <div
                          className={`text-base font-extrabold font-mono tabular-nums ${
                            c.balancePaisa > 0 ? "text-amber-300" : "text-emerald-400"
                          }`}
                        >
                          {formatNpr(c.balancePaisa)}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* ==================== CUSTOMER LEDGER DETAIL VIEW ==================== */
            <>
              {/* Bold 3-Column Summary Bar: Total Credited | Total Paid | Current Due (Balance) */}
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 space-y-4">
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Total Credited
                    </div>
                    <div className="mt-1 text-base sm:text-xl font-extrabold text-white font-mono tabular-nums">
                      {formatNpr(selectedCustomer.totalCreditPaisa)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300/90">
                      Total Paid
                    </div>
                    <div className="mt-1 text-base sm:text-xl font-extrabold text-emerald-400 font-mono tabular-nums">
                      {formatNpr(selectedCustomer.totalPaidPaisa)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-500/45 bg-amber-500/15 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-200">
                      Current Due
                    </div>
                    <div className="mt-1 text-base sm:text-xl font-extrabold text-amber-300 font-mono tabular-nums">
                      {formatNpr(selectedCustomer.balancePaisa)}
                    </div>
                  </div>
                </div>

                {/* Action Buttons: Record Payment + Download Full Statement */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Button
                    size="sm"
                    disabled={selectedCustomer.balancePaisa <= 0}
                    onClick={() => {
                      setShowPayForm((v) => !v);
                      if (!payAmountStr && selectedCustomer.balancePaisa > 0) {
                        setPayAmountStr(String(paisaToRupees(selectedCustomer.balancePaisa)));
                      }
                    }}
                  >
                    <Banknote className="h-4 w-4" />
                    Record Payment
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={downloadingId === "statement"}
                    onClick={() => void handleDownloadStatement()}
                  >
                    <FileText className="h-4 w-4 text-emerald-400" />
                    {downloadingId === "statement" ? "Generating PDF..." : "Download Full Statement"}
                  </Button>
                </div>
              </div>

              {/* Record Repayment Inline Form */}
              {showPayForm && selectedCustomer.balancePaisa > 0 && (
                <form
                  onSubmit={handleRecordPayment}
                  className="rounded-2xl border border-emerald-500/40 bg-slate-950/90 p-4 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                      Record Partial or Full Repayment
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPayAmountStr(String(paisaToRupees(selectedCustomer.balancePaisa)))
                      }
                      className="text-xs font-semibold text-amber-300 hover:underline"
                    >
                      Fill Full Due ({formatNpr(selectedCustomer.balancePaisa)})
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Amount Received (NPR) <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={payAmountStr}
                        onChange={(e) => {
                          const cleaned = e.target.value.replace(/[^0-9.]/g, "");
                          setPayAmountStr(cleaned);
                        }}
                        placeholder="e.g. 200"
                        required
                        className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm font-mono font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Payment Mode</label>
                      <div className="grid grid-cols-4 gap-1">
                        {REPAYMENT_METHODS.map((m) => (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() => setPayMethod(m.value)}
                            className={`h-9 rounded-lg border text-[11px] font-semibold transition-colors ${
                              payMethod === m.value
                                ? "border-emerald-500 bg-emerald-500 text-slate-950"
                                : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600"
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      Note <span className="text-slate-500">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="e.g. Paid part cash at counter"
                      maxLength={200}
                      className="h-9 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowPayForm(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={recordingPay || !payAmountStr.trim()}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {recordingPay ? "Recording..." : "Confirm Repayment"}
                    </Button>
                  </div>
                </form>
              )}

              {/* Chronological Ledger History (Newest First — Credit Bills & Payments Received) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Ledger History ({entries.length})
                  </h3>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void loadLedger(selectedCustomer.id)}
                    disabled={loadingLedger}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingLedger ? "animate-spin" : ""}`} />
                    Refresh
                  </Button>
                </div>

                {loadingLedger && entries.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-400">Loading ledger...</div>
                ) : entries.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
                    No bills or repayments recorded for {selectedCustomer.name} yet.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {entries.map((entry) =>
                      entry.type === "payment" ? (
                        <div
                          key={entry.id}
                          className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2">
                                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                                <span className="text-sm font-bold text-emerald-200">
                                  Payment Received ({formatMethodLabel(entry.paymentMethod)})
                                </span>
                              </div>
                              <div className="text-xs text-slate-400">
                                {formatNepalDateTime(entry.createdAt)} NPT
                                {(entry.authorizedBy || entry.recordedByName) && (
                                  <span> • Recorded by: {entry.authorizedBy || entry.recordedByName}</span>
                                )}
                              </div>
                              {entry.note && (
                                <div className="text-xs text-slate-300 italic">
                                  &ldquo;{entry.note}&rdquo;
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="text-right">
                                <div className="text-base font-extrabold text-emerald-400 font-mono tabular-nums">
                                  - {formatNpr(entry.amountPaisa)}
                                </div>
                                <div className="text-[11px] text-slate-300 font-mono">
                                  {formatNpr(entry.previousBalancePaisa)} →{" "}
                                  <strong className="text-white">
                                    {formatNpr(entry.balanceAfterPaisa)}
                                  </strong>
                                </div>
                              </div>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                                disabled={downloadingId === entry.id}
                                onClick={() => void handleDownloadReceipt(entry)}
                                title="Download official PDF payment receipt"
                              >
                                <Download className="h-3.5 w-3.5 text-emerald-300" />
                                {downloadingId === entry.id ? "..." : "Download Receipt"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          key={entry.id}
                          className="rounded-2xl border border-slate-800 bg-slate-950/85 overflow-hidden"
                        >
                          {/* Bill Header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <Receipt className="h-4 w-4 text-amber-400 shrink-0" />
                                <span className="text-sm font-bold text-white">
                                  {entry.tableName || "Table"} (
                                  {entry.mode === "pool" ? "Pool" : "Snooker"})
                                  {entry.sessionNumber ? ` • Session #${entry.sessionNumber}` : ""}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {formatNepalDateTime(entry.createdAt)} NPT
                                {(entry.authorizedBy || entry.recordedByName) && (
                                  <span className="inline-flex items-center gap-1 ml-1.5 text-emerald-300/90">
                                    • <ShieldCheck className="h-3 w-3 inline" /> Auth:{" "}
                                    {entry.authorizedBy || entry.recordedByName}
                                  </span>
                                )}
                              </div>
                              {entry.note && (
                                <div className="text-[11px] text-slate-300 italic mt-0.5">
                                  Note: &ldquo;{entry.note}&rdquo;
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5">
                              <div className="text-right">
                                <div className="text-base font-extrabold text-amber-300 font-mono tabular-nums">
                                  + {formatNpr(entry.amountPaisa)}
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  Bal: {formatNpr(entry.balanceAfterPaisa)}
                                </div>
                              </div>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={downloadingId === entry.id}
                                onClick={() => void handleDownloadInvoice(entry)}
                                title="Download itemized PDF invoice"
                              >
                                <Download className="h-3.5 w-3.5 text-emerald-400" />
                                {downloadingId === entry.id ? "..." : "Download Invoice"}
                              </Button>
                            </div>
                          </div>

                          {/* Itemized Breakdown */}
                          <div className="px-4 py-3 space-y-2 text-xs">
                            {/* Play Fee Line */}
                            <div className="flex items-baseline justify-between gap-2 text-sky-200">
                              <span className="font-semibold">{formatCreditPlayFeeLine(entry)}</span>
                              <span className="font-mono font-bold text-white tabular-nums shrink-0">
                                {formatNpr(entry.playFeePaisa)}
                              </span>
                            </div>

                            {/* Menu Items */}
                            {entry.menuItems && entry.menuItems.length > 0 && (
                              <div className="border-t border-slate-800/80 pt-2 space-y-1">
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                  Menu / Food Items
                                </div>
                                {entry.menuItems.map((m) => (
                                  <div
                                    key={m.id}
                                    className="flex items-baseline justify-between gap-2 text-slate-300"
                                  >
                                    <span className="truncate">
                                      {m.name}{" "}
                                      <span className="text-slate-400">
                                        × {m.qty} @ {formatNpr(m.ratePaisa)}
                                      </span>
                                    </span>
                                    <span className="font-mono font-semibold text-white tabular-nums shrink-0">
                                      {formatNpr(m.amountPaisa)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Split Payment Breakdown */}
                            {typeof entry.paidNowPaisa === "number" && entry.paidNowPaisa > 0 && (
                              <div className="border-t border-amber-500/30 bg-amber-500/5 -mx-4 -mb-3 mt-2 px-4 py-2.5 space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                                  Split Payment Breakdown
                                </div>
                                <div className="flex justify-between text-slate-300">
                                  <span>Total Bill</span>
                                  <span className="font-mono font-semibold text-white tabular-nums">
                                    {formatNpr(entry.totalBillPaisa ?? entry.playFeePaisa + entry.menuSubtotalPaisa)}
                                  </span>
                                </div>
                                <div className="flex justify-between text-emerald-300">
                                  <span>Paid Now ({formatMethodLabel(entry.paidNowMethod ?? "cash")})</span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    - {formatNpr(entry.paidNowPaisa)}
                                  </span>
                                </div>
                                <div className="flex justify-between text-amber-300 font-bold">
                                  <span>Added to Credit / Khata</span>
                                  <span className="font-mono tabular-nums">{formatNpr(entry.amountPaisa)}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
