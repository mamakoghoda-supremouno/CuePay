"use client";

import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Eye,
  Home,
  QrCode,
  Save,
  Smartphone,
  Trash2,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatNpr } from "@/lib/money";
import type { CreditCustomer, HouseConfig, LiveTableCardData } from "@/lib/types";

type PaymentQrSlotKey = "esewaQrImage" | "khaltiQrImage" | "bankQrImage";
type PaymentQrMethod = "esewa" | "khalti" | "bank_qr";

const PAYMENT_SLOTS: Array<{
  slotKey: PaymentQrSlotKey;
  method: PaymentQrMethod;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
}> = [
  {
    slotKey: "esewaQrImage",
    method: "esewa",
    label: "eSewa QR",
    shortLabel: "eSewa",
    icon: Smartphone,
    accentClass: "text-emerald-400",
  },
  {
    slotKey: "khaltiQrImage",
    method: "khalti",
    label: "Khalti QR",
    shortLabel: "Khalti",
    icon: Wallet,
    accentClass: "text-purple-400",
  },
  {
    slotKey: "bankQrImage",
    method: "bank_qr",
    label: "Bank QR",
    shortLabel: "Bank",
    icon: Building2,
    accentClass: "text-sky-400",
  },
];

const MAX_TABLES = 50;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export interface ClubSidebarPanelProps {
  config: HouseConfig;
  creditCustomers: CreditCustomer[];
  onConfigSnapshot: (nextConfig: HouseConfig, nextTables: LiveTableCardData[]) => void;
  onQrPatch: (slotKey: PaymentQrSlotKey, value: string | null) => void;
  onShowQuickQr: (method: PaymentQrMethod) => void;
  onOpenCustomerKhata: (customerId: string) => void;
  onOpenAllKhata: () => void;
  onNotify: (text: string, tone?: "emerald" | "amber" | "rose") => void;
  /** Optional mobile drawer close callback */
  onCloseMobile?: () => void;
}

/**
 * Friendly, always-accessible Left Panel (Desktop sidebar / Mobile collapsible drawer):
 * 1. House Setup: Club Name + Save, Number of Tables + Save
 * 2. Payment Methods: eSewa QR, Khalti QR, Bank QR upload/manage
 * 3. Live Credit Summary Widget: Total Credit to Be Collected + clickable customers with due > 0
 */
export const ClubSidebarPanel = React.memo(function ClubSidebarPanel({
  config,
  creditCustomers,
  onConfigSnapshot,
  onQrPatch,
  onShowQuickQr,
  onOpenCustomerKhata,
  onOpenAllKhata,
  onNotify,
  onCloseMobile,
}: ClubSidebarPanelProps) {
  const [clubName, setClubName] = useState(config.clubName || "");
  const [tableCountStr, setTableCountStr] = useState(String(config.activeTableCount || 5));
  const [savingName, setSavingName] = useState(false);
  const [savingTables, setSavingTables] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<PaymentQrSlotKey | null>(null);

  useEffect(() => {
    setClubName(config.clubName || "");
  }, [config.clubName]);

  useEffect(() => {
    setTableCountStr(String(config.activeTableCount || 5));
  }, [config.activeTableCount]);

  const dueCustomers = creditCustomers
    .filter((c) => c.balancePaisa > 0)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  const totalDuePaisa = dueCustomers.reduce((sum, c) => sum + c.balancePaisa, 0);

  async function handleSaveClubName(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = clubName.trim();
    if (trimmed.length < 2) {
      onNotify("Club / House Name must be at least 2 characters.", "rose");
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clubName: trimmed }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "Could not save club name.", "rose");
        return;
      }
      if (json.config && json.tables) {
        onConfigSnapshot(json.config, json.tables);
      }
      onNotify(`Saved Club Name: ${trimmed}`, "emerald");
    } catch {
      onNotify("Network error saving club name.", "rose");
    } finally {
      setSavingName(false);
    }
  }

  async function handleSaveTableCount(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tableCountStr.trim();
    if (!/^\d+$/.test(cleaned)) {
      onNotify(`Enter a whole number of tables (1–${MAX_TABLES}).`, "rose");
      return;
    }
    const parsed = Number.parseInt(cleaned, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TABLES) {
      onNotify(`Number of tables must be between 1 and ${MAX_TABLES}.`, "rose");
      return;
    }
    setSavingTables(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeTableCount: parsed }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "Could not update number of tables.", "rose");
        return;
      }
      if (json.config && json.tables) {
        onConfigSnapshot(json.config, json.tables);
      }
      onNotify(`Updated to ${parsed} ${parsed === 1 ? "table" : "tables"} on your board.`, "emerald");
    } catch {
      onNotify("Network error updating table count.", "rose");
    } finally {
      setSavingTables(false);
    }
  }

  async function handleQrUpload(slotKey: PaymentQrSlotKey, label: string, file: File) {
    if (file.size > 2_500_000) {
      onNotify("QR image must be under 2.5 MB.", "rose");
      return;
    }
    setUploadingSlot(slotKey);
    const prevVal = config[slotKey];
    try {
      const dataUrl = await readFileAsDataUrl(file);
      onQrPatch(slotKey, dataUrl);
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [slotKey]: dataUrl }),
      });
      if (!res.ok) {
        onQrPatch(slotKey, prevVal);
        onNotify(`Could not save ${label}.`, "rose");
        return;
      }
      onNotify(`${label} saved! Ready at Checkout.`, "emerald");
    } catch {
      onQrPatch(slotKey, prevVal);
      onNotify(`Network error uploading ${label}.`, "rose");
    } finally {
      setUploadingSlot(null);
    }
  }

  async function handleQrRemove(slotKey: PaymentQrSlotKey, label: string) {
    const prevVal = config[slotKey];
    onQrPatch(slotKey, null);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [slotKey]: null }),
      });
      if (!res.ok) {
        onQrPatch(slotKey, prevVal);
        onNotify(`Could not remove ${label}.`, "rose");
        return;
      }
      onNotify(`Removed ${label}.`, "amber");
    } catch {
      onQrPatch(slotKey, prevVal);
      onNotify(`Network error removing ${label}.`, "rose");
    }
  }

  return (
    <div className="space-y-4">
      {onCloseMobile && (
        <div className="flex items-center justify-between pb-1">
          <span className="text-sm font-bold text-white flex items-center gap-2">
            <Home className="h-4 w-4 text-emerald-400" /> House Setup &amp; Quick Panel
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close side panel"
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 1. House Setup: Club Name + Number of Tables */}
      <Card className="border-slate-800/90">
        <CardContent className="p-4 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Home className="h-3.5 w-3.5" />
            House Setup
          </div>

          <form onSubmit={handleSaveClubName} className="space-y-1.5">
            <label htmlFor="sidebarClubName" className="block text-xs font-medium text-slate-300">
              Club / House Name
            </label>
            <div className="flex gap-1.5">
              <input
                id="sidebarClubName"
                type="text"
                value={clubName}
                onChange={(e) => setClubName(e.target.value)}
                placeholder="e.g. Royal Snooker House"
                maxLength={100}
                className="h-9 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950/90 px-3 text-xs font-semibold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <Button type="submit" size="sm" className="h-9 px-3 shrink-0" disabled={savingName}>
                <Save className="h-3.5 w-3.5" />
                {savingName ? "..." : "Save"}
              </Button>
            </div>
          </form>

          <form onSubmit={handleSaveTableCount} className="space-y-1.5">
            <label htmlFor="sidebarTableCount" className="block text-xs font-medium text-slate-300">
              Number of Tables (1–{MAX_TABLES})
            </label>
            <div className="flex gap-1.5">
              <input
                id="sidebarTableCount"
                type="text"
                inputMode="numeric"
                value={tableCountStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^\d]/g, "").slice(0, 2);
                  setTableCountStr(cleaned);
                }}
                placeholder="5"
                className="h-9 w-24 rounded-xl border border-slate-700 bg-slate-950/90 px-3 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <Button type="submit" size="sm" className="h-9 flex-1" disabled={savingTables}>
                <Check className="h-3.5 w-3.5" />
                {savingTables ? "Updating..." : "Save Tables"}
              </Button>
            </div>
            <p className="text-[11px] text-slate-500">
              Generates tables &amp; scannable QRs right on the board.
            </p>
          </form>
        </CardContent>
      </Card>

      {/* 2. Payment Methods (eSewa / Khalti / Bank QR) */}
      <Card className="border-slate-800/90">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
              <QrCode className="h-3.5 w-3.5" />
              Payment QRs
            </div>
            <span className="text-[11px] text-slate-400">
              {[config.esewaQrImage, config.khaltiQrImage, config.bankQrImage].filter(Boolean).length}/3 uploaded
            </span>
          </div>

          <div className="space-y-2">
            {PAYMENT_SLOTS.map((slot) => {
              const Icon = slot.icon;
              const img = config[slot.slotKey];
              const isUploading = uploadingSlot === slot.slotKey;
              return (
                <div
                  key={slot.slotKey}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={`h-4 w-4 shrink-0 ${slot.accentClass}`} />
                      <span className="text-xs font-semibold text-white truncate">{slot.label}</span>
                    </div>
                    {img ? (
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        Uploaded
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-500">Not set</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors">
                      <Upload className="h-3 w-3 text-emerald-400" />
                      {isUploading ? "Saving..." : img ? "Replace" : "Upload QR"}
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        disabled={isUploading}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleQrUpload(slot.slotKey, slot.label, file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>

                    {img && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => onShowQuickQr(slot.method)}
                          title={`Display ${slot.label}`}
                        >
                          <Eye className="h-3 w-3 text-emerald-300" /> Show
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-400 hover:text-rose-300"
                          onClick={() => void handleQrRemove(slot.slotKey, slot.label)}
                          title={`Remove ${slot.label}`}
                          aria-label={`Remove ${slot.label}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 3. Live Credit Summary Widget (Always Visible) */}
      <Card className="border-amber-500/35 bg-amber-500/5">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
              <BookOpen className="h-3.5 w-3.5" />
              Credit to Be Collected
            </div>
            <button
              type="button"
              onClick={onOpenAllKhata}
              className="text-[11px] font-semibold text-amber-200 hover:underline"
            >
              View All
            </button>
          </div>

          <div>
            <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums">
              {formatNpr(totalDuePaisa)}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">
              {dueCustomers.length === 0
                ? "All accounts are settled"
                : `from ${dueCustomers.length} ${dueCustomers.length === 1 ? "person" : "people"}`}
            </div>
          </div>

          {dueCustomers.length > 0 && (
            <div className="max-h-56 overflow-y-auto space-y-1.5 pt-1 border-t border-amber-500/20">
              {dueCustomers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenCustomerKhata(c.id)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/75 hover:border-amber-500/45 px-3 py-2 text-left transition-colors"
                >
                  <span className="text-xs font-semibold text-white truncate">{c.name}</span>
                  <span className="inline-flex items-center gap-1 shrink-0 font-mono text-xs font-bold text-amber-300 tabular-nums">
                    {formatNpr(c.balancePaisa)}
                    <ChevronRight className="h-3 w-3 text-slate-500" />
                  </span>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
});
