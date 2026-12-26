"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Printer,
  QrCode,
  RotateCcw,
  Save,
  Sliders,
  Smartphone,
  Table2,
  Trash2,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { ChangePasswordForm } from "@/components/manager/change-password-form";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { ThemeSwitcher } from "@/components/theme-provider";
import { formatNpr, paisaToRupees, rupeesToPaisa } from "@/lib/money";
import type { HouseConfig, LiveTableCardData } from "@/lib/types";

interface VaultTable extends LiveTableCardData {
  autoQrDataUrl: string;
  displayQrDataUrl: string;
}

interface TableDraftRow {
  id: string;
  tableNumber: number;
  tableCode: string;
  name: string;
  ratePerMinStr: string;
  ratePerHrStr: string;
  hasCustomRate: boolean;
  dirtyName: boolean;
  dirtyRate: boolean;
}

function formatRateInput(val: number): string {
  if (!Number.isFinite(val) || val < 0) return "";
  return String(Math.round(val * 100) / 100);
}

function parseNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function buildDraftsFromTables(tableList: LiveTableCardData[]): TableDraftRow[] {
  return [...tableList]
    .sort((a, b) => a.tableNumber - b.tableNumber)
    .map((t) => {
      const rpm = paisaToRupees(t.effectiveRatePerMinutePaisa);
      const rph = paisaToRupees(t.effectiveHourlyRatePaisa);
      return {
        id: t.id,
        tableNumber: t.tableNumber,
        tableCode: t.tableCode,
        name: t.name,
        ratePerMinStr: formatRateInput(rpm),
        ratePerHrStr: formatRateInput(rph),
        hasCustomRate: t.customRatePerMinutePaisa !== null,
        dirtyName: false,
        dirtyRate: false,
      };
    });
}

type PaymentQrSlotKey = "esewaQrImage" | "khaltiQrImage" | "bankQrImage";

const PAYMENT_QR_SLOTS: Array<{
  key: PaymentQrSlotKey;
  title: string;
  subtitle: string;
  accent: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: "esewaQrImage",
    title: "eSewa QR",
    subtitle: "Upload your club's eSewa merchant or personal payment QR",
    accent: "text-emerald-400",
    icon: Smartphone,
  },
  {
    key: "khaltiQrImage",
    title: "Khalti QR",
    subtitle: "Upload your club's Khalti payment QR",
    accent: "text-purple-400",
    icon: Wallet,
  },
  {
    key: "bankQrImage",
    title: "Bank / Business QR",
    subtitle: "Upload your Fonepay, ConnectIPS, or Bank / Business QR",
    accent: "text-sky-400",
    icon: Building2,
  },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = String(reader.result);
      // Compress large QR uploads cleanly to stay well within Firestore's document size limit
      if (rawUrl.length <= 220_000) {
        resolve(rawUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 600;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => resolve(rawUrl);
      img.src = rawUrl;
    };
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.readAsDataURL(file);
  });
}

async function buildLabeledTableQrPng(table: VaultTable, clubName: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const width = 520;
      const height = 640;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(table.displayQrDataUrl);
        return;
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = "#10B981";
      ctx.lineWidth = 10;
      ctx.strokeRect(14, 14, width - 28, height - 28);

      ctx.fillStyle = "#0F172A";
      ctx.font = "bold 42px Inter, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(table.name, width / 2, 82);

      ctx.fillStyle = "#475569";
      ctx.font = "600 20px Inter, Arial, sans-serif";
      ctx.fillText(clubName || "CuePay Snooker Club", width / 2, 116);

      const qrSize = 360;
      ctx.drawImage(img, (width - qrSize) / 2, 142, qrSize, qrSize);

      ctx.fillStyle = "#059669";
      ctx.font = "bold 24px Inter, Arial, sans-serif";
      ctx.fillText("SCAN TO START GAME", width / 2, 548);

      ctx.fillStyle = "#64748B";
      ctx.font = "500 16px Inter, Arial, sans-serif";
      ctx.fillText("Pay-as-you-go • Powered by CuePay", width / 2, 582);

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(table.displayQrDataUrl);
    img.src = table.displayQrDataUrl;
  });
}

function triggerDownload(dataUrl: string, filename: string) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export type VaultTab = "pricing" | "qrs" | "payment" | "security";

export const VaultDrawer = React.memo(function VaultDrawer({
  open,
  initialTab = "pricing",
  initialConfig = null,
  initialTables = [],
  onClose,
  onChanged,
  onQrPatch,
}: {
  open: boolean;
  initialTab?: VaultTab;
  initialConfig?: HouseConfig | null;
  initialTables?: LiveTableCardData[];
  onClose: () => void;
  onChanged: () => void;
  onQrPatch?: (slotKey: PaymentQrSlotKey, value: string | null) => void;
}) {
  const [tab, setTab] = useState<VaultTab>(initialTab);
  const [loading, setLoading] = useState(!initialConfig);
  const [loadingTables, setLoadingTables] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingTables, setSavingTables] = useState(false);
  const [applyingAllRates, setApplyingAllRates] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [config, setConfig] = useState<HouseConfig | null>(initialConfig);
  const [tables, setTables] = useState<VaultTable[]>([]);
  const [baseUrl, setBaseUrl] = useState<string>("");

  // General Vault top default controls (string states so Backspace/Ctrl+A never auto-refills)
  const [clubName, setClubName] = useState(initialConfig?.clubName || "");
  const [tableCountStr, setTableCountStr] = useState(() =>
    initialConfig ? String(initialConfig.activeTableCount) : "5"
  );
  const [ratePerMinRs, setRatePerMinRs] = useState(() =>
    initialConfig ? formatRateInput(paisaToRupees(initialConfig.ratePerMinutePaisa)) : "5"
  );
  const [ratePerHrRs, setRatePerHrRs] = useState(() =>
    initialConfig ? formatRateInput(paisaToRupees(initialConfig.ratePerMinutePaisa) * 60) : "300"
  );

  // Per-table editable grid drafts
  const [tableDrafts, setTableDrafts] = useState<TableDraftRow[]>(() =>
    buildDraftsFromTables(initialTables)
  );
  const userEditedRef = useRef(false);

  // 3 Separate Payment QR Upload Slots (ZERO defaults)
  const [paymentQrs, setPaymentQrs] = useState<Record<PaymentQrSlotKey, string | null>>({
    esewaQrImage: initialConfig?.esewaQrImage ?? null,
    khaltiQrImage: initialConfig?.khaltiQrImage ?? null,
    bankQrImage: initialConfig?.bankQrImage ?? null,
  });

  const hydrateForms = useCallback((cfg: HouseConfig, tbls: LiveTableCardData[]) => {
    setClubName(cfg.clubName);
    setTableCountStr(String(cfg.activeTableCount));
    const rpm = paisaToRupees(cfg.ratePerMinutePaisa);
    setRatePerMinRs(formatRateInput(rpm));
    setRatePerHrRs(formatRateInput(rpm * 60));
    setTableDrafts(buildDraftsFromTables(tbls));
    setPaymentQrs({
      esewaQrImage: cfg.esewaQrImage ?? null,
      khaltiQrImage: cfg.khaltiQrImage ?? null,
      bankQrImage: cfg.bankQrImage ?? null,
    });
    userEditedRef.current = false;
  }, []);

  const loadVault = useCallback(
    async (hasInitial = false, forceHydrate = false) => {
      if (!hasInitial) setLoading(true);
      setLoadingTables(true);
      try {
        const res = await fetch("/api/vault", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          baseUrl?: string;
          config: HouseConfig;
          tables: VaultTable[];
        };
        setBaseUrl(json.baseUrl || "");
        setConfig(json.config);
        setTables(json.tables);
        if (forceHydrate || !userEditedRef.current) {
          hydrateForms(json.config, json.tables);
        }
      } finally {
        setLoading(false);
        setLoadingTables(false);
      }
    },
    [hydrateForms]
  );

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setTab(initialTab);
    userEditedRef.current = false;
    if (initialConfig) {
      setConfig(initialConfig);
      hydrateForms(initialConfig, initialTables);
      setLoading(false);
    }
    void loadVault(Boolean(initialConfig), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  function notify(type: "ok" | "err", text: string) {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4500);
  }

  function handleClubNameChange(val: string) {
    userEditedRef.current = true;
    setClubName(val);
  }

  function handleTableCountChange(val: string) {
    userEditedRef.current = true;
    setTableCountStr(val);
  }

  function handlePerMinuteChange(val: string) {
    userEditedRef.current = true;
    setRatePerMinRs(val);
    if (val.trim() === "") {
      setRatePerHrRs("");
      return;
    }
    const num = parseNonNegativeNumber(val);
    if (num !== null) {
      setRatePerHrRs(formatRateInput(num * 60));
    }
  }

  function handlePerHourChange(val: string) {
    userEditedRef.current = true;
    setRatePerHrRs(val);
    if (val.trim() === "") {
      setRatePerMinRs("");
      return;
    }
    const num = parseNonNegativeNumber(val);
    if (num !== null) {
      setRatePerMinRs(formatRateInput(num / 60));
    }
  }

  function handleTableNameChange(tableId: string, val: string) {
    userEditedRef.current = true;
    setTableDrafts((prev) =>
      prev.map((row) => (row.id === tableId ? { ...row, name: val, dirtyName: true } : row))
    );
  }

  function handleTableRateMinChange(tableId: string, val: string) {
    userEditedRef.current = true;
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId) return row;
        if (val.trim() === "") {
          return {
            ...row,
            ratePerMinStr: val,
            ratePerHrStr: "",
            hasCustomRate: true,
            dirtyRate: true,
          };
        }
        const num = parseNonNegativeNumber(val);
        return {
          ...row,
          ratePerMinStr: val,
          ratePerHrStr: num !== null ? formatRateInput(num * 60) : row.ratePerHrStr,
          hasCustomRate: true,
          dirtyRate: true,
        };
      })
    );
  }

  function handleTableRateHrChange(tableId: string, val: string) {
    userEditedRef.current = true;
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId) return row;
        if (val.trim() === "") {
          return {
            ...row,
            ratePerHrStr: val,
            ratePerMinStr: "",
            hasCustomRate: true,
            dirtyRate: true,
          };
        }
        const num = parseNonNegativeNumber(val);
        return {
          ...row,
          ratePerHrStr: val,
          ratePerMinStr: num !== null ? formatRateInput(num / 60) : row.ratePerMinStr,
          hasCustomRate: true,
          dirtyRate: true,
        };
      })
    );
  }

  function buildValidatedDirtyTableUpdates(includeAllRows = false): {
    error?: string;
    updates: Array<{
      tableId: string;
      name?: string;
      customRatePerMinutePaisa?: number | null;
      ratePerMin?: number | null;
      ratePerHr?: number | null;
    }>;
  } {
    const updates: Array<{
      tableId: string;
      name?: string;
      customRatePerMinutePaisa?: number | null;
      ratePerMin?: number | null;
      ratePerHr?: number | null;
    }> = [];

    for (const row of tableDrafts) {
      if (!includeAllRows && !row.dirtyName && !row.dirtyRate) continue;
      const cleanName = row.name.trim() || `Table ${row.tableNumber}`;
      const patch: {
        tableId: string;
        name?: string;
        customRatePerMinutePaisa?: number | null;
        ratePerMin?: number | null;
        ratePerHr?: number | null;
      } = { tableId: row.id };

      if (includeAllRows || row.dirtyName) {
        patch.name = cleanName;
      }
      if (row.dirtyRate || (includeAllRows && row.hasCustomRate)) {
        const rpm = parseNonNegativeNumber(row.ratePerMinStr);
        if (rpm === null) {
          return {
            error: `Please enter a valid non-negative rate for ${cleanName}.`,
            updates: [],
          };
        }
        const roundedRpm = Math.round(rpm * 100) / 100;
        const roundedRph = Math.round(roundedRpm * 60 * 100) / 100;
        patch.customRatePerMinutePaisa = rupeesToPaisa(roundedRpm);
        patch.ratePerMin = roundedRpm;
        patch.ratePerHr = roundedRph;
      }
      updates.push(patch);
    }

    return { updates };
  }

  async function saveGeneralSettings() {
    const parsedCount = Number.parseInt(tableCountStr.trim(), 10);
    if (!Number.isFinite(parsedCount) || parsedCount < 1 || parsedCount > 30) {
      notify("err", "Please enter a valid number of tables between 1 and 30.");
      return;
    }

    const parsedDefaultRpm = parseNonNegativeNumber(ratePerMinRs);
    if (parsedDefaultRpm === null) {
      notify("err", "Please enter a valid default rate per minute.");
      return;
    }

    const { error: tableErr, updates: dirtyTableUpdates } = buildValidatedDirtyTableUpdates(false);
    if (tableErr) {
      notify("err", tableErr);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clubName: clubName.trim() || config?.clubName || "My Snooker Club",
          activeTableCount: parsedCount,
          ratePerMinutePaisa: rupeesToPaisa(parsedDefaultRpm),
          ...(dirtyTableUpdates.length > 0 ? { tables: dirtyTableUpdates } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "Could not save Vault settings");
        return;
      }
      if (json.config && Array.isArray(json.tables)) {
        setConfig(json.config);
        hydrateForms(json.config, json.tables);
      }
      notify("ok", "Club profile, default rates & table settings saved!");
      await loadVault(true, true);
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  async function saveTableGridSettings() {
    const hasAnyDirty = tableDrafts.some((r) => r.dirtyName || r.dirtyRate);
    const { error: tableErr, updates } = buildValidatedDirtyTableUpdates(!hasAnyDirty);
    if (tableErr) {
      notify("err", tableErr);
      return;
    }

    // Check if top default controls also have unsaved edits; if so, save both together
    const parsedCount = Number.parseInt(tableCountStr.trim(), 10);
    const parsedDefaultRpm = parseNonNegativeNumber(ratePerMinRs);
    const topModified =
      Boolean(config) &&
      (clubName.trim() !== config!.clubName ||
        (Number.isFinite(parsedCount) && parsedCount !== config!.activeTableCount) ||
        (parsedDefaultRpm !== null && rupeesToPaisa(parsedDefaultRpm) !== config!.ratePerMinutePaisa));

    if (topModified) {
      await saveGeneralSettings();
      return;
    }

    if (updates.length === 0) {
      notify("ok", "All table names & rates are already up to date.");
      return;
    }

    setSavingTables(true);
    try {
      const res = await fetch("/api/vault/table", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tables: updates }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "Could not save table names & rates");
        return;
      }
      notify("ok", "Custom table names & rates saved to Cloud Firestore!");
      await loadVault(true, true);
      onChanged();
    } finally {
      setSavingTables(false);
    }
  }

  async function handleApplyDefaultRateToAll() {
    const parsedDefaultRpm = parseNonNegativeNumber(ratePerMinRs);
    if (parsedDefaultRpm === null) {
      notify("err", "Please enter a valid default rate per minute first.");
      return;
    }
    const defaultRpmPaisa = rupeesToPaisa(parsedDefaultRpm);
    const defaultMinStr = formatRateInput(parsedDefaultRpm);
    const defaultHrStr = formatRateInput(parsedDefaultRpm * 60);

    // Preserve any unsaved custom table names while resetting all rates to default
    const dirtyNameUpdates = tableDrafts
      .filter((row) => row.dirtyName)
      .map((row) => ({
        tableId: row.id,
        name: row.name.trim() || `Table ${row.tableNumber}`,
      }));

    // Instant UI update in the grid
    setTableDrafts((prev) =>
      prev.map((row) => ({
        ...row,
        ratePerMinStr: defaultMinStr,
        ratePerHrStr: defaultHrStr,
        hasCustomRate: false,
        dirtyRate: false,
      }))
    );

    setApplyingAllRates(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ratePerMinutePaisa: defaultRpmPaisa,
          applyDefaultRateToAll: true,
          ...(dirtyNameUpdates.length > 0 ? { tables: dirtyNameUpdates } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "Could not apply default rate to all tables");
        await loadVault(true, true);
        return;
      }
      if (json.config && Array.isArray(json.tables)) {
        setConfig(json.config);
        hydrateForms(json.config, json.tables);
      }
      notify(
        "ok",
        `Applied default rate (${formatNpr(defaultRpmPaisa)}/min • ${formatNpr(defaultRpmPaisa * 60)}/hr) to all tables!`
      );
      await loadVault(true, true);
      onChanged();
    } finally {
      setApplyingAllRates(false);
    }
  }

  async function handleTableQrUpload(tableId: string, file: File) {
    if (file.size > 2_500_000) {
      notify("err", "QR image must be under 2.5 MB");
      return;
    }
    const dataUrl = await readFileAsDataUrl(file);
    const res = await fetch("/api/vault/table", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableId, customQrImage: dataUrl }),
    });
    if (res.ok) {
      notify("ok", "Custom table QR uploaded & saved!");
      await loadVault();
      onChanged();
    }
  }

  async function resetTableQrToAuto(tableId: string) {
    const res = await fetch("/api/vault/table", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableId, customQrImage: null }),
    });
    if (res.ok) {
      notify("ok", "Restored auto-generated table QR.");
      await loadVault();
      onChanged();
    }
  }

  async function handlePaymentSlotUpload(slotKey: PaymentQrSlotKey, label: string, file: File) {
    if (file.size > 2_500_000) {
      notify("err", "QR image must be under 2.5 MB");
      return;
    }
    const prevValue = paymentQrs[slotKey];
    const dataUrl = await readFileAsDataUrl(file);
    setPaymentQrs((prev) => ({ ...prev, [slotKey]: dataUrl }));
    onQrPatch?.(slotKey, dataUrl);
    const res = await fetch("/api/vault", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [slotKey]: dataUrl }),
    });
    if (res.ok) {
      notify("ok", `${label} uploaded! Now visible at Checkout.`);
    } else {
      setPaymentQrs((prev) => ({ ...prev, [slotKey]: prevValue }));
      onQrPatch?.(slotKey, prevValue);
      notify("err", `Could not save ${label}.`);
    }
  }

  async function handlePaymentSlotRemove(slotKey: PaymentQrSlotKey, label: string) {
    const prevValue = paymentQrs[slotKey];
    setPaymentQrs((prev) => ({ ...prev, [slotKey]: null }));
    onQrPatch?.(slotKey, null);
    const res = await fetch("/api/vault", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [slotKey]: null }),
    });
    if (res.ok) {
      notify("ok", `${label} removed from Checkout.`);
    } else {
      setPaymentQrs((prev) => ({ ...prev, [slotKey]: prevValue }));
      onQrPatch?.(slotKey, prevValue);
      notify("err", `Could not remove ${label}.`);
    }
  }

  async function downloadSingleTablePng(table: VaultTable) {
    const pngUrl = await buildLabeledTableQrPng(table, config?.clubName || "CuePay");
    triggerDownload(pngUrl, `cuepay-${table.tableCode}-qr.png`);
  }

  async function downloadAllTablePngs() {
    setDownloadingAll(true);
    try {
      for (const t of tables) {
        const pngUrl = await buildLabeledTableQrPng(t, config?.clubName || "CuePay");
        triggerDownload(pngUrl, `cuepay-${t.tableCode}-qr.png`);
        await new Promise((r) => setTimeout(r, 180));
      }
      notify("ok", `Downloaded ${tables.length} labeled table QR PNGs!`);
    } finally {
      setDownloadingAll(false);
    }
  }

  async function printAllTableQrsPdf() {
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    tables.forEach((t, idx) => {
      if (idx > 0 && idx % 4 === 0) doc.addPage();
      const pos = idx % 4;
      const col = pos % 2;
      const row = Math.floor(pos / 2);
      const x = 15 + col * 95;
      const y = 18 + row * 135;

      doc.setDrawColor(16, 185, 129);
      doc.roundedRect(x, y, 85, 122, 4, 4);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text(t.name, x + 42.5, y + 13, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(config?.clubName || "CuePay Snooker Club", x + 42.5, y + 20, { align: "center" });
      doc.addImage(t.displayQrDataUrl, "PNG", x + 12.5, y + 26, 60, 60);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("SCAN TO START GAME", x + 42.5, y + 96, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text("Pay-as-you-go • No minimum fee • Powered by CuePay", x + 42.5, y + 104, { align: "center" });
    });
    doc.save("cuepay-table-qr-codes.pdf");
  }

  if (!open) return null;

  const uploadedCount = Object.values(paymentQrs).filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75" role="dialog" aria-modal="true">
      <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-700/80 bg-slate-900 shadow-lg">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Sliders className="h-5 w-5 text-emerald-400" /> Manager&apos;s Vault
            </h2>
            <p className="text-xs text-slate-400">
              Private club profile, rates, Table QRs, Payment QRs &amp; Account Password.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Manager Vault"
            title="Close"
            className="rounded-xl border border-slate-700/80 bg-slate-800/70 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 px-6 py-3 bg-slate-950/50">
          <Button size="sm" variant={tab === "pricing" ? "default" : "ghost"} onClick={() => setTab("pricing")}>
            <Sliders className="h-3.5 w-3.5" /> Profile &amp; Rates
          </Button>
          <Button size="sm" variant={tab === "qrs" ? "default" : "ghost"} onClick={() => setTab("qrs")}>
            <QrCode className="h-3.5 w-3.5" /> Table QRs ({tables.length})
          </Button>
          <Button size="sm" variant={tab === "payment" ? "default" : "ghost"} onClick={() => setTab("payment")}>
            <Upload className="h-3.5 w-3.5" /> Payment QRs ({uploadedCount}/3)
          </Button>
          <Button size="sm" variant={tab === "security" ? "default" : "ghost"} onClick={() => setTab("security")}>
            <KeyRound className="h-3.5 w-3.5" /> Change Password
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {msg && (
            <div
              className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
                msg.type === "ok"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-300"
              }`}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {msg.text}
            </div>
          )}

          {tab === "security" ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-emerald-400" /> Change Account Password
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Update your private login password anytime. Your current session on this device remains signed in.
                </p>
              </div>
              <ChangePasswordForm />
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-slate-400">Loading Vault...</div>
          ) : tab === "pricing" ? (
            <div className="space-y-5">
              {/* Top Default Controls */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">Club Profile &amp; Default Rates</h3>
                  <ThemeSwitcher />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="vaultClubName">Snooker House / Club Name</Label>
                    <Input
                      id="vaultClubName"
                      type="text"
                      value={clubName}
                      onChange={(e) => handleClubNameChange(e.target.value)}
                      placeholder="e.g. Himalayan Snooker House"
                    />
                  </div>
                  <div>
                    <Label htmlFor="vaultTableCount">Number of Tables (1–30)</Label>
                    <Input
                      id="vaultTableCount"
                      type="text"
                      inputMode="numeric"
                      value={tableCountStr}
                      onChange={(e) => handleTableCountChange(e.target.value)}
                      placeholder="e.g. 5"
                      className="font-mono text-base"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="vaultRateMin">Default Rate per Minute (NPR/min)</Label>
                    <Input
                      id="vaultRateMin"
                      type="text"
                      inputMode="decimal"
                      value={ratePerMinRs}
                      onChange={(e) => handlePerMinuteChange(e.target.value)}
                      placeholder="e.g. 4"
                      className="font-mono text-base text-emerald-300"
                    />
                  </div>
                  <div>
                    <Label htmlFor="vaultRateHr">Default Rate per Hour (NPR/hr) — Auto-Linked</Label>
                    <Input
                      id="vaultRateHr"
                      type="text"
                      inputMode="decimal"
                      value={ratePerHrRs}
                      onChange={(e) => handlePerHourChange(e.target.value)}
                      placeholder="e.g. 240"
                      className="font-mono text-base text-sky-300"
                    />
                  </div>
                </div>

                <p className="text-xs text-slate-400">
                  Zero minimum charge: default pay-as-you-go rate is{" "}
                  <strong className="text-slate-200">
                    {formatNpr(rupeesToPaisa(parseNonNegativeNumber(ratePerMinRs) ?? 0))}/min
                  </strong>
                  . Increasing tables keeps existing custom table names &amp; rates intact and appends new tables using the default rate.
                </p>

                <Button onClick={saveGeneralSettings} disabled={saving || savingTables || applyingAllRates} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save / Apply"}
                </Button>
              </div>

              {/* Editable Per-Table Name & Rate Grid */}
              {tableDrafts.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Table2 className="h-4 w-4 text-emerald-400" />
                        Per-Table Names &amp; Rates ({tableDrafts.length})
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Customize any table&apos;s name or rate below. Editing /min or /hr syncs the other automatically.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={handleApplyDefaultRateToAll}
                      disabled={applyingAllRates || saving || savingTables}
                      title="Reset every table's rate to the top Default Rate (preserves custom table names)"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
                      {applyingAllRates ? "Applying..." : "Apply Default Rate to All"}
                    </Button>
                  </div>

                  <div className="space-y-3">
                    {tableDrafts.map((row) => (
                      <div
                        key={row.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                          row.dirtyName || row.dirtyRate
                            ? "border-emerald-500/45 bg-emerald-500/5"
                            : "border-slate-800 bg-slate-900/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 min-w-[1.75rem] items-center justify-center rounded-md bg-slate-800 px-1.5 font-mono text-xs font-bold text-emerald-400">
                              #{row.tableNumber}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">{row.tableCode}</span>
                          </div>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                              row.hasCustomRate
                                ? "border-amber-500/35 bg-amber-500/15 text-amber-300"
                                : "border-slate-700 bg-slate-900 text-slate-400"
                            }`}
                          >
                            {row.hasCustomRate ? "Custom Rate" : "Default Rate"}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                          <div className="sm:col-span-6">
                            <Label htmlFor={`vaultTableName-${row.tableNumber}`} className="text-[11px]">
                              Table Name
                            </Label>
                            <Input
                              id={`vaultTableName-${row.tableNumber}`}
                              type="text"
                              value={row.name}
                              onChange={(e) => handleTableNameChange(row.id, e.target.value)}
                              placeholder={`Table ${row.tableNumber}`}
                              aria-label={`Table ${row.tableNumber} Name`}
                              className="h-9 text-sm"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <Label htmlFor={`vaultTableRateMin-${row.tableNumber}`} className="text-[11px]">
                              Rate / min (NPR)
                            </Label>
                            <Input
                              id={`vaultTableRateMin-${row.tableNumber}`}
                              type="text"
                              inputMode="decimal"
                              value={row.ratePerMinStr}
                              onChange={(e) => handleTableRateMinChange(row.id, e.target.value)}
                              placeholder={ratePerMinRs || "4"}
                              aria-label={`Table ${row.tableNumber} Rate per Minute`}
                              className="h-9 font-mono text-sm text-emerald-300"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <Label htmlFor={`vaultTableRateHr-${row.tableNumber}`} className="text-[11px]">
                              Rate / hr (NPR)
                            </Label>
                            <Input
                              id={`vaultTableRateHr-${row.tableNumber}`}
                              type="text"
                              inputMode="decimal"
                              value={row.ratePerHrStr}
                              onChange={(e) => handleTableRateHrChange(row.id, e.target.value)}
                              placeholder={ratePerHrRs || "240"}
                              aria-label={`Table ${row.tableNumber} Rate per Hour`}
                              className="h-9 font-mono text-sm text-sky-300"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-400">
                      {tableDrafts.some((r) => r.dirtyName || r.dirtyRate)
                        ? "You have unsaved table edits."
                        : "All table names and rates are saved."}
                    </span>
                    <Button
                      onClick={saveTableGridSettings}
                      disabled={savingTables || saving || applyingAllRates}
                      className="w-full sm:w-auto"
                    >
                      <Save className="h-4 w-4" />
                      {savingTables ? "Saving Tables..." : "Save Table Names & Rates"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : tab === "qrs" ? (
            loadingTables && tables.length === 0 ? (
              <div className="py-12 text-center text-slate-400">Generating Table QR plaques...</div>
            ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  {tables.length} unique table QR codes generated automatically. Download PNG plaques to stick onto each table.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="default" disabled={downloadingAll} onClick={downloadAllTablePngs}>
                    <Download className="h-4 w-4" />
                    {downloadingAll ? "Downloading..." : "Download All PNGs"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={printAllTableQrsPdf}>
                    <Printer className="h-4 w-4" /> Print All (PDF)
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-300">Active QR Base URL</span>
                  {baseUrl && (
                    <a
                      href={baseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono font-semibold text-white underline decoration-emerald-400/70 underline-offset-2 hover:text-emerald-200 break-all"
                    >
                      {baseUrl}
                    </a>
                  )}
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Every table QR automatically encodes{" "}
                  <code className="rounded bg-slate-900/80 px-1 py-0.5 text-emerald-300">
                    {baseUrl || "${NEXT_PUBLIC_BASE_URL}"}/play/{config?.clubSlug || "club"}/table-N
                  </code>{" "}
                  from <code className="rounded bg-slate-900/80 px-1 py-0.5 text-emerald-300">NEXT_PUBLIC_BASE_URL</code>.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {tables.map((t) => (
                  <div key={t.id} className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="font-bold text-white">{t.name}</div>
                        <div className="text-[11px] font-mono text-emerald-400 truncate max-w-[200px]" title={t.qrFullUrl}>
                          {t.qrFullUrl}
                        </div>
                      </div>
                      <StatusBadge status={t.status} />
                    </div>

                    <div className="flex flex-col items-center rounded-xl bg-white p-3">
                      <span className="text-xs font-extrabold text-slate-900 mb-1">{t.name}</span>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={t.displayQrDataUrl}
                        alt={`QR for ${t.name}`}
                        className="h-40 w-40 object-contain"
                      />
                      <span className="text-[10px] font-semibold text-emerald-700 mt-1">SCAN TO START • CuePay</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        className="col-span-2"
                        onClick={() => downloadSingleTablePng(t)}
                      >
                        <Download className="h-3.5 w-3.5" /> Download PNG ({t.name})
                      </Button>

                      <label className="cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800">
                        <Upload className="h-3.5 w-3.5 text-emerald-400" />
                        Custom QR
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleTableQrUpload(t.id, f);
                            e.target.value = "";
                          }}
                        />
                      </label>

                      <a
                        href={t.qrFullUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Open Link
                      </a>

                      {t.customQrImage && (
                        <button
                          type="button"
                          onClick={() => resetTableQrToAuto(t.id)}
                          className="col-span-2 text-[11px] text-amber-300 hover:underline text-center"
                        >
                          Revert to Auto-Generated QR
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-white">Club Payment QRs (Checkout)</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Upload only the payment QR(s) your club accepts. Zero defaults are included — at checkout, players and staff see only the QR(s) you upload here alongside Cash.
                </p>
              </div>

              <div className="grid gap-4">
                {PAYMENT_QR_SLOTS.map(({ key, title, subtitle, accent, icon: Icon }) => {
                  const img = paymentQrs[key];
                  return (
                    <div
                      key={key}
                      className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 border border-slate-800">
                            <Icon className={`h-4 w-4 ${accent}`} />
                          </div>
                          <div>
                            <div className="text-sm font-bold text-white">{title}</div>
                            <div className="text-xs text-slate-400">{subtitle}</div>
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                            img
                              ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                              : "border-slate-700 bg-slate-900 text-slate-400"
                          }`}
                        >
                          {img ? "Active at Checkout" : "Not Uploaded"}
                        </span>
                      </div>

                      {img ? (
                        <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-500/30 bg-white p-4">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={img}
                            alt={title}
                            className="max-h-48 w-auto object-contain rounded-lg"
                          />
                          <span className="text-xs font-bold text-slate-900">{title}</span>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/50 py-5 text-center text-xs text-slate-500">
                          No {title} uploaded. Hidden from checkout until uploaded.
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <label className="cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
                          <Upload className="h-3.5 w-3.5" />
                          {img ? `Replace ${title}` : `Upload ${title}`}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handlePaymentSlotUpload(key, title, f);
                              e.target.value = "";
                            }}
                          />
                        </label>

                        {img && (
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => handlePaymentSlotRemove(key, title)}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Remove QR
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
});
