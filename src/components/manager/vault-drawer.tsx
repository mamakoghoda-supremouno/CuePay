"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Plus,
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
import { DEFAULT_POOL_RATE_PER_FRAME_PAISA } from "@/lib/billing";
import { formatNpr, paisaToRupees, rupeesToPaisa } from "@/lib/money";
import type { HouseConfig, LiveTableCardData, TableMode } from "@/lib/types";

interface VaultTable extends LiveTableCardData {
  autoQrDataUrl: string;
  displayQrDataUrl: string;
}

interface TableDraftRow {
  id: string;
  tableNumber: number;
  tableCode: string;
  name: string;
  mode: TableMode;
  ratePerMinStr: string;
  ratePerHrStr: string;
  ratePerFrameStr: string;
  hasCustomSnookerRate: boolean;
  hasCustomPoolRate: boolean;
  dirtyName: boolean;
  dirtyMode: boolean;
  dirtySnookerRate: boolean;
  dirtyPoolRate: boolean;
}

const MAX_TABLES = 50;

function formatRateInput(val: number): string {
  if (!Number.isFinite(val) || val < 0) return "";
  return String(Math.round(val * 100) / 100);
}

function parsePositiveRate(raw: string, max = 5_000): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > max) return null;
  return num;
}

function parseNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function parseWholeTableCount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(num) || num < 1 || num > MAX_TABLES) return null;
  return num;
}

function isRowDirty(row: TableDraftRow): boolean {
  return row.dirtyName || row.dirtyMode || row.dirtySnookerRate || row.dirtyPoolRate;
}

function buildDraftsFromTables(tableList: LiveTableCardData[]): TableDraftRow[] {
  return [...tableList]
    .sort((a, b) => a.tableNumber - b.tableNumber)
    .map((t) => {
      const rpm = paisaToRupees(t.effectiveRatePerMinutePaisa);
      const rph = paisaToRupees(t.effectiveHourlyRatePaisa);
      const rpf = paisaToRupees(t.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);
      return {
        id: t.id,
        tableNumber: t.tableNumber,
        tableCode: t.tableCode,
        name: t.name,
        mode: t.mode === "pool" ? "pool" : "snooker",
        ratePerMinStr: formatRateInput(rpm),
        ratePerHrStr: formatRateInput(rph),
        ratePerFrameStr: formatRateInput(rpf),
        hasCustomSnookerRate: t.customRatePerMinutePaisa !== null,
        hasCustomPoolRate: t.customRatePerFramePaisa !== null,
        dirtyName: false,
        dirtyMode: false,
        dirtySnookerRate: false,
        dirtyPoolRate: false,
      };
    });
}

function mergeTablesIntoDrafts(
  prevDrafts: TableDraftRow[],
  serverTables: LiveTableCardData[],
  clearedIds?: Set<string> | "all"
): TableDraftRow[] {
  const prevById = new Map(prevDrafts.map((r) => [r.id, r]));
  return [...serverTables]
    .sort((a, b) => a.tableNumber - b.tableNumber)
    .map((t) => {
      const prev = prevById.get(t.id);
      const shouldClear = clearedIds === "all" || (clearedIds ? clearedIds.has(t.id) : false);
      const rpm = paisaToRupees(t.effectiveRatePerMinutePaisa);
      const rph = paisaToRupees(t.effectiveHourlyRatePaisa);
      const rpf = paisaToRupees(t.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);
      const serverMode: TableMode = t.mode === "pool" ? "pool" : "snooker";

      if (prev && !shouldClear && isRowDirty(prev)) {
        return {
          ...prev,
          tableNumber: t.tableNumber,
          tableCode: t.tableCode,
          name: prev.dirtyName ? prev.name : t.name,
          mode: prev.dirtyMode ? prev.mode : serverMode,
          ratePerMinStr: prev.dirtySnookerRate ? prev.ratePerMinStr : formatRateInput(rpm),
          ratePerHrStr: prev.dirtySnookerRate ? prev.ratePerHrStr : formatRateInput(rph),
          ratePerFrameStr: prev.dirtyPoolRate ? prev.ratePerFrameStr : formatRateInput(rpf),
          hasCustomSnookerRate: prev.dirtySnookerRate
            ? prev.hasCustomSnookerRate
            : t.customRatePerMinutePaisa !== null,
          hasCustomPoolRate: prev.dirtyPoolRate
            ? prev.hasCustomPoolRate
            : t.customRatePerFramePaisa !== null,
        };
      }
      return {
        id: t.id,
        tableNumber: t.tableNumber,
        tableCode: t.tableCode,
        name: t.name,
        mode: serverMode,
        ratePerMinStr: formatRateInput(rpm),
        ratePerHrStr: formatRateInput(rph),
        ratePerFrameStr: formatRateInput(rpf),
        hasCustomSnookerRate: t.customRatePerMinutePaisa !== null,
        hasCustomPoolRate: t.customRatePerFramePaisa !== null,
        dirtyName: false,
        dirtyMode: false,
        dirtySnookerRate: false,
        dirtyPoolRate: false,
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
  onVaultSnapshot,
  onQrPatch,
}: {
  open: boolean;
  initialTab?: VaultTab;
  initialConfig?: HouseConfig | null;
  initialTables?: LiveTableCardData[];
  onClose: () => void;
  onChanged: () => void;
  onVaultSnapshot?: (config: HouseConfig, tables: LiveTableCardData[]) => void;
  onQrPatch?: (slotKey: PaymentQrSlotKey, value: string | null) => void;
}) {
  const [tab, setTab] = useState<VaultTab>(initialTab);
  const [tableModeTab, setTableModeTab] = useState<TableMode>("snooker");
  const [movedNotice, setMovedNotice] = useState<{ name: string; targetMode: TableMode } | null>(null);
  const [addingTableMode, setAddingTableMode] = useState<TableMode | null>(null);
  const [loading, setLoading] = useState(!initialConfig);
  const [loadingTables, setLoadingTables] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingTables, setSavingTables] = useState(false);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [applyingAllRates, setApplyingAllRates] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [savedDialog, setSavedDialog] = useState<{
    title: string;
    summary: string;
    details?: string[];
  } | null>(null);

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
  const [ratePerFrameRs, setRatePerFrameRs] = useState(() =>
    initialConfig
      ? formatRateInput(paisaToRupees(initialConfig.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA))
      : "50"
  );

  // Per-table editable grid drafts
  const [tableDrafts, setTableDrafts] = useState<TableDraftRow[]>(() =>
    buildDraftsFromTables(initialTables)
  );
  const topEditedRef = useRef(false);

  // 3 Separate Payment QR Upload Slots (ZERO defaults)
  const [paymentQrs, setPaymentQrs] = useState<Record<PaymentQrSlotKey, string | null>>({
    esewaQrImage: initialConfig?.esewaQrImage ?? null,
    khaltiQrImage: initialConfig?.khaltiQrImage ?? null,
    bankQrImage: initialConfig?.bankQrImage ?? null,
  });

  const hydrateTopControls = useCallback((cfg: HouseConfig) => {
    setClubName(cfg.clubName);
    setTableCountStr(String(cfg.activeTableCount));
    const rpm = paisaToRupees(cfg.ratePerMinutePaisa);
    const rpf = paisaToRupees(cfg.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);
    setRatePerMinRs(formatRateInput(rpm));
    setRatePerHrRs(formatRateInput(rpm * 60));
    setRatePerFrameRs(formatRateInput(rpf));
    setPaymentQrs({
      esewaQrImage: cfg.esewaQrImage ?? null,
      khaltiQrImage: cfg.khaltiQrImage ?? null,
      bankQrImage: cfg.bankQrImage ?? null,
    });
    topEditedRef.current = false;
  }, []);

  const hydrateForms = useCallback(
    (cfg: HouseConfig, tbls: LiveTableCardData[], clearedIds?: Set<string> | "all") => {
      hydrateTopControls(cfg);
      setTableDrafts((prev) =>
        clearedIds === "all" ? buildDraftsFromTables(tbls) : mergeTablesIntoDrafts(prev, tbls, clearedIds)
      );
    },
    [hydrateTopControls]
  );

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
        if (forceHydrate) {
          hydrateForms(json.config, json.tables, "all");
        } else {
          if (!topEditedRef.current) {
            hydrateTopControls(json.config);
          }
          // Merge safely so active user edits in ANY row are NEVER overwritten by background loads
          setTableDrafts((prev) => mergeTablesIntoDrafts(prev, json.tables));
        }
      } finally {
        setLoading(false);
        setLoadingTables(false);
      }
    },
    [hydrateForms, hydrateTopControls]
  );

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setSavedDialog(null);
    setTab(initialTab);
    topEditedRef.current = false;
    if (initialConfig) {
      setConfig(initialConfig);
      hydrateForms(initialConfig, initialTables, "all");
      setLoading(false);
    }
    void loadVault(Boolean(initialConfig), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  function notify(type: "ok" | "err", text: string) {
    setMsg({ type, text });
    if (type === "ok") {
      setTimeout(() => {
        setMsg((curr) => (curr?.text === text ? null : curr));
      }, 4500);
    }
  }

  function handleClubNameChange(val: string) {
    topEditedRef.current = true;
    setClubName(val);
  }

  function handleTableCountChange(val: string) {
    topEditedRef.current = true;
    setTableCountStr(val);
  }

  function handlePerMinuteChange(val: string) {
    topEditedRef.current = true;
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
    topEditedRef.current = true;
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

  function handleDefaultPoolRateChange(val: string) {
    topEditedRef.current = true;
    setRatePerFrameRs(val);
  }

  function handleTableNameChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) => (row.id === tableId ? { ...row, name: val, dirtyName: true } : row))
    );
  }

  function handleTableModeToggle(tableId: string, nextMode: TableMode) {
    let movedName = "";
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId || row.mode === nextMode) return row;
        movedName = row.name.trim() || `Table ${row.tableNumber}`;
        return {
          ...row,
          mode: nextMode,
          dirtyMode: true,
        };
      })
    );
    if (movedName) {
      setMovedNotice({ name: movedName, targetMode: nextMode });
    }
  }

  function handleTableRateMinChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId) return row;
        if (val.trim() === "") {
          return {
            ...row,
            ratePerMinStr: val,
            ratePerHrStr: "",
            hasCustomSnookerRate: true,
            dirtySnookerRate: true,
          };
        }
        const num = parseNonNegativeNumber(val);
        return {
          ...row,
          ratePerMinStr: val,
          ratePerHrStr: num !== null ? formatRateInput(num * 60) : row.ratePerHrStr,
          hasCustomSnookerRate: true,
          dirtySnookerRate: true,
        };
      })
    );
  }

  function handleTableRateHrChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId) return row;
        if (val.trim() === "") {
          return {
            ...row,
            ratePerHrStr: val,
            ratePerMinStr: "",
            hasCustomSnookerRate: true,
            dirtySnookerRate: true,
          };
        }
        const num = parseNonNegativeNumber(val);
        return {
          ...row,
          ratePerHrStr: val,
          ratePerMinStr: num !== null ? formatRateInput(num / 60) : row.ratePerMinStr,
          hasCustomSnookerRate: true,
          dirtySnookerRate: true,
        };
      })
    );
  }

  function handleTableRateFrameChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) =>
        row.id === tableId
          ? {
              ...row,
              ratePerFrameStr: val,
              hasCustomPoolRate: true,
              dirtyPoolRate: true,
            }
          : row
      )
    );
  }

  function validateRow(
    row: TableDraftRow,
    options: { requireSnookerRate?: boolean; requirePoolRate?: boolean }
  ): {
    error?: string;
    name?: string;
    rpm?: number;
    rph?: number;
    rpf?: number;
  } {
    const cleanName = row.name.trim();
    if (!cleanName) {
      return { error: `Table #${row.tableNumber} name cannot be empty.` };
    }
    if (cleanName.length > 60) {
      return { error: `Table #${row.tableNumber} name must be 60 characters or less.` };
    }
    let rpm: number | undefined;
    let rph: number | undefined;
    let rpf: number | undefined;

    if (options.requireSnookerRate) {
      const parsed = parsePositiveRate(row.ratePerMinStr, 5_000);
      if (parsed === null) {
        return {
          error: `Please enter a valid positive rate/min (greater than 0) for ${cleanName}.`,
        };
      }
      rpm = Math.round(parsed * 100) / 100;
      rph = Math.round(rpm * 60 * 100) / 100;
    }

    if (options.requirePoolRate) {
      const parsedFrame = parsePositiveRate(row.ratePerFrameStr, 50_000);
      if (parsedFrame === null) {
        return {
          error: `Please enter a valid positive rate/frame (greater than 0) for ${cleanName}.`,
        };
      }
      rpf = Math.round(parsedFrame * 100) / 100;
    }

    return { name: cleanName, rpm, rph, rpf };
  }

  function buildValidatedDirtyTableUpdates(includeAllRows = false): {
    error?: string;
    updates: Array<{
      tableId: string;
      name: string;
      mode: TableMode;
      customRatePerMinutePaisa?: number | null;
      customRatePerFramePaisa?: number | null;
      ratePerMin?: number | null;
      ratePerHr?: number | null;
      ratePerFrame?: number | null;
      summaryLabel: string;
    }>;
  } {
    const updates: Array<{
      tableId: string;
      name: string;
      mode: TableMode;
      customRatePerMinutePaisa?: number | null;
      customRatePerFramePaisa?: number | null;
      ratePerMin?: number | null;
      ratePerHr?: number | null;
      ratePerFrame?: number | null;
      summaryLabel: string;
    }> = [];

    for (const row of tableDrafts) {
      if (!includeAllRows && !isRowDirty(row)) continue;
      const shouldWriteSnookerRate =
        row.dirtySnookerRate || (includeAllRows && row.mode === "snooker" && row.hasCustomSnookerRate);
      const shouldWritePoolRate =
        row.dirtyPoolRate || (includeAllRows && row.mode === "pool" && row.hasCustomPoolRate);

      const checked = validateRow(row, {
        requireSnookerRate: shouldWriteSnookerRate,
        requirePoolRate: shouldWritePoolRate,
      });
      if (checked.error) {
        return { error: checked.error, updates: [] };
      }
      const cleanName = checked.name!;
      const displayRpm =
        checked.rpm ??
        parsePositiveRate(row.ratePerMinStr, 5_000) ??
        paisaToRupees(config?.ratePerMinutePaisa ?? 500);
      const displayRph = checked.rph ?? Math.round(displayRpm * 60 * 100) / 100;
      const displayRpf =
        checked.rpf ??
        parsePositiveRate(row.ratePerFrameStr, 50_000) ??
        paisaToRupees(config?.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);

      const summaryLabel =
        row.mode === "pool"
          ? `${cleanName} (Pool) — NPR ${formatRateInput(displayRpf)}/frame`
          : `${cleanName} (Snooker) — NPR ${formatRateInput(displayRpm)}/min (NPR ${formatRateInput(displayRph)}/hr)`;

      const patch: {
        tableId: string;
        name: string;
        mode: TableMode;
        customRatePerMinutePaisa?: number | null;
        customRatePerFramePaisa?: number | null;
        ratePerMin?: number | null;
        ratePerHr?: number | null;
        ratePerFrame?: number | null;
        summaryLabel: string;
      } = {
        tableId: row.id,
        name: cleanName,
        mode: row.mode,
        summaryLabel,
      };

      if (shouldWriteSnookerRate && checked.rpm !== undefined && checked.rph !== undefined) {
        patch.customRatePerMinutePaisa = rupeesToPaisa(checked.rpm);
        patch.ratePerMin = checked.rpm;
        patch.ratePerHr = checked.rph;
      }
      if (shouldWritePoolRate && checked.rpf !== undefined) {
        patch.customRatePerFramePaisa = rupeesToPaisa(checked.rpf);
        patch.ratePerFrame = checked.rpf;
      }
      updates.push(patch);
    }

    return { updates };
  }

  function applyConfirmedSnapshot(
    nextConfig: HouseConfig,
    nextTables: LiveTableCardData[],
    clearedIds?: Set<string> | "all"
  ) {
    setConfig(nextConfig);
    setTableDrafts((prev) => mergeTablesIntoDrafts(prev, nextTables, clearedIds));
    if (onVaultSnapshot) {
      onVaultSnapshot(nextConfig, nextTables);
    } else {
      onChanged();
    }
    // Quietly refresh Table QRs tab in background without overwriting any remaining dirty drafts
    void loadVault(true, false);
  }

  async function saveGeneralSettings() {
    setMsg(null);
    const parsedCount = parseWholeTableCount(tableCountStr);
    if (parsedCount === null) {
      notify("err", `Number of tables must be a whole number between 1 and ${MAX_TABLES}.`);
      return;
    }

    const parsedDefaultRpm = parsePositiveRate(ratePerMinRs, 5_000);
    if (parsedDefaultRpm === null) {
      notify("err", "Default Snooker rate per minute must be a valid positive number greater than 0.");
      return;
    }
    const parsedDefaultRpf = parsePositiveRate(ratePerFrameRs, 50_000);
    if (parsedDefaultRpf === null) {
      notify("err", "Default Pool rate per frame must be a valid positive number greater than 0.");
      return;
    }
    const roundedDefaultRpm = Math.round(parsedDefaultRpm * 100) / 100;
    const roundedDefaultRph = Math.round(roundedDefaultRpm * 60 * 100) / 100;
    const roundedDefaultRpf = Math.round(parsedDefaultRpf * 100) / 100;

    const cleanClubName = clubName.trim() || config?.clubName || "My Snooker Club";
    if (cleanClubName.length < 2) {
      notify("err", "Club name must be at least 2 characters.");
      return;
    }

    const { error: tableErr, updates: dirtyTableUpdates } = buildValidatedDirtyTableUpdates(false);
    if (tableErr) {
      notify("err", tableErr);
      return;
    }

    const prevCount = config?.activeTableCount ?? tableDrafts.length;

    setSaving(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clubName: cleanClubName,
          activeTableCount: parsedCount,
          ratePerMinutePaisa: rupeesToPaisa(roundedDefaultRpm),
          ratePerFramePaisa: rupeesToPaisa(roundedDefaultRpf),
          ...(dirtyTableUpdates.length > 0
            ? {
                tables: dirtyTableUpdates.map(({ summaryLabel: _lbl, ...payload }) => {
                  void _lbl;
                  return payload;
                }),
              }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not save Vault settings (HTTP ${res.status}).`);
        return;
      }

      setMovedNotice(null);
      hydrateTopControls(json.config);
      applyConfirmedSnapshot(json.config, json.tables, "all");

      const addedCount = Math.max(0, json.tables.length - prevCount);
      const details: string[] = [
        `Default Snooker rate: NPR ${formatRateInput(roundedDefaultRpm)}/min (NPR ${formatRateInput(roundedDefaultRph)}/hr)`,
        `Default Pool rate: NPR ${formatRateInput(roundedDefaultRpf)}/frame`,
      ];
      if (addedCount > 0) {
        details.push(
          `Added ${addedCount} new ${addedCount === 1 ? "table" : "tables"} (Tables ${prevCount + 1}–${json.tables.length}) while preserving existing custom names & rates.`
        );
      }
      if (dirtyTableUpdates.length > 0) {
        details.push(
          `Also saved ${dirtyTableUpdates.length} customized ${dirtyTableUpdates.length === 1 ? "table" : "tables"}.`
        );
      }

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: ${json.tables.length} ${json.tables.length === 1 ? "table" : "tables"} updated`,
        details,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error while saving: ${err.message}` : "Network error while saving Vault settings."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickAddTable(targetMode: TableMode) {
    setMsg(null);
    const currentCount = config?.activeTableCount ?? tableDrafts.length;
    if (currentCount >= MAX_TABLES) {
      notify("err", `Maximum of ${MAX_TABLES} tables reached.`);
      return;
    }

    const nextCount = currentCount + 1;
    const sameModeCount = tableDrafts.filter((r) => r.mode === targetMode).length;
    const defaultNewName =
      targetMode === "pool" ? `Pool Table ${sameModeCount + 1}` : `Snooker Table ${sameModeCount + 1}`;
    const newTableCode = `table-${nextCount}`;

    setAddingTableMode(targetMode);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeTableCount: nextCount,
          tables: [
            {
              tableId: newTableCode,
              name: defaultNewName,
              mode: targetMode,
            },
          ],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not add ${targetMode} table (HTTP ${res.status}).`);
        return;
      }

      setTableModeTab(targetMode);
      setMovedNotice(null);
      hydrateTopControls(json.config);
      applyConfirmedSnapshot(json.config, json.tables);

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: Added ${defaultNewName} (${targetMode === "pool" ? "Pool" : "Snooker"})`,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error adding table: ${err.message}` : "Network error adding table."
      );
    } finally {
      setAddingTableMode(null);
    }
  }

  async function saveSingleTableRow(row: TableDraftRow) {
    setMsg(null);
    const isPool = row.mode === "pool";
    const checked = validateRow(row, {
      requireSnookerRate: !isPool,
      requirePoolRate: isPool,
    });
    if (checked.error || !checked.name) {
      notify("err", checked.error || "Invalid table settings.");
      return;
    }

    const cleanName = checked.name;
    const payload: Record<string, unknown> = {
      tableId: row.id,
      name: cleanName,
      mode: row.mode,
    };

    if (isPool && checked.rpf !== undefined) {
      payload.customRatePerFramePaisa = rupeesToPaisa(checked.rpf);
      payload.ratePerFrame = checked.rpf;
    } else if (!isPool && checked.rpm !== undefined && checked.rph !== undefined) {
      payload.customRatePerMinutePaisa = rupeesToPaisa(checked.rpm);
      payload.ratePerMin = checked.rpm;
      payload.ratePerHr = checked.rph;
    }

    setSavingRowId(row.id);
    try {
      const res = await fetch("/api/vault/table", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not save ${cleanName} (HTTP ${res.status}).`);
        return;
      }

      setMovedNotice(null);
      // Clear dirty state ONLY for this saved row; keep any unsaved edits in OTHER rows untouched!
      applyConfirmedSnapshot(json.config, json.tables, new Set([row.id]));

      const rateSummary = isPool
        ? `NPR ${formatRateInput(checked.rpf!)}/frame`
        : `NPR ${formatRateInput(checked.rpm!)}/min (NPR ${formatRateInput(checked.rph!)}/hr)`;

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: ${cleanName} (${isPool ? "Pool" : "Snooker"}) — ${rateSummary}`,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error saving ${cleanName}: ${err.message}` : `Network error saving ${cleanName}.`
      );
    } finally {
      setSavingRowId(null);
    }
  }

  async function saveTableGridSettings() {
    setMsg(null);
    const hasAnyDirty = tableDrafts.some((r) => isRowDirty(r));
    const { error: tableErr, updates } = buildValidatedDirtyTableUpdates(!hasAnyDirty);
    if (tableErr) {
      notify("err", tableErr);
      return;
    }

    if (updates.length === 0) {
      notify("ok", "No tables to save.");
      return;
    }

    setSavingTables(true);
    try {
      const res = await fetch("/api/vault/table", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tables: updates.map(({ summaryLabel: _lbl, ...payload }) => {
            void _lbl;
            return payload;
          }),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not save table changes (HTTP ${res.status}).`);
        return;
      }

      setMovedNotice(null);
      const savedIds = new Set(updates.map((u) => u.tableId));
      applyConfirmedSnapshot(json.config, json.tables, savedIds);

      const previewDetails = updates.slice(0, 8).map((u) => u.summaryLabel);
      if (updates.length > 8) {
        previewDetails.push(`…and ${updates.length - 8} more tables`);
      }

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: ${updates.length} ${updates.length === 1 ? "table" : "tables"} updated`,
        details: previewDetails,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error saving tables: ${err.message}` : "Network error saving table changes."
      );
    } finally {
      setSavingTables(false);
    }
  }

  async function handleApplyDefaultRateToAll() {
    setMsg(null);
    const parsedDefaultRpm = parsePositiveRate(ratePerMinRs, 5_000);
    if (parsedDefaultRpm === null) {
      notify("err", "Please enter a valid positive default Snooker rate per minute first.");
      return;
    }
    const parsedDefaultRpf = parsePositiveRate(ratePerFrameRs, 50_000);
    if (parsedDefaultRpf === null) {
      notify("err", "Please enter a valid positive default Pool rate per frame first.");
      return;
    }
    const roundedDefaultRpm = Math.round(parsedDefaultRpm * 100) / 100;
    const roundedDefaultRph = Math.round(roundedDefaultRpm * 60 * 100) / 100;
    const roundedDefaultRpf = Math.round(parsedDefaultRpf * 100) / 100;
    const defaultRpmPaisa = rupeesToPaisa(roundedDefaultRpm);
    const defaultRpfPaisa = rupeesToPaisa(roundedDefaultRpf);

    // Preserve any unsaved custom table names & modes while resetting all rates to defaults
    const dirtyMetaUpdates: Array<{ tableId: string; name?: string; mode?: TableMode }> = [];
    for (const row of tableDrafts) {
      if (!row.dirtyName && !row.dirtyMode) continue;
      const checked = validateRow(row, {});
      if (checked.error || !checked.name) {
        notify("err", checked.error || "Invalid table name.");
        return;
      }
      dirtyMetaUpdates.push({ tableId: row.id, name: checked.name, mode: row.mode });
    }

    setApplyingAllRates(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ratePerMinutePaisa: defaultRpmPaisa,
          ratePerFramePaisa: defaultRpfPaisa,
          applyDefaultRateToAll: true,
          ...(dirtyMetaUpdates.length > 0 ? { tables: dirtyMetaUpdates } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not apply default rate to all tables (HTTP ${res.status}).`);
        return;
      }

      setMovedNotice(null);
      hydrateTopControls(json.config);
      applyConfirmedSnapshot(json.config, json.tables, "all");

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: Applied default rates to all ${json.tables.length} tables`,
        details: [
          `Snooker default: NPR ${formatRateInput(roundedDefaultRpm)}/min (NPR ${formatRateInput(roundedDefaultRph)}/hr)`,
          `Pool default: NPR ${formatRateInput(roundedDefaultRpf)}/frame`,
          "All custom table names & modes were preserved.",
        ],
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error
          ? `Network error applying default rate: ${err.message}`
          : "Network error applying default rate to all tables."
      );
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
  const anyBulkBusy =
    saving || savingTables || applyingAllRates || savingRowId !== null || addingTableMode !== null;
  const dirtyRowCount = tableDrafts.filter((r) => isRowDirty(r)).length;
  const snookerDrafts = tableDrafts.filter((r) => r.mode === "snooker");
  const poolDrafts = tableDrafts.filter((r) => r.mode === "pool");
  const activeModeDrafts = tableModeTab === "pool" ? poolDrafts : snookerDrafts;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75" role="dialog" aria-modal="true">
      <aside className="relative z-10 flex h-full w-full max-w-3xl flex-col border-l border-slate-700/80 bg-slate-900 shadow-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 sm:px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Sliders className="h-5 w-5 text-emerald-400 shrink-0" /> Manager&apos;s Vault
            </h2>
            <p className="text-xs text-slate-400">
              Private club profile, Snooker &amp; Pool tables, Table QRs, Payment QRs &amp; Password.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Manager Vault"
            title="Close"
            className="shrink-0 rounded-xl border border-slate-700/80 bg-slate-800/70 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 px-4 sm:px-6 py-3 bg-slate-950/50">
          <Button size="sm" variant={tab === "pricing" ? "default" : "ghost"} onClick={() => setTab("pricing")}>
            <Sliders className="h-3.5 w-3.5" /> Profile &amp; Tables
          </Button>
          <Button size="sm" variant={tab === "qrs" ? "default" : "ghost"} onClick={() => setTab("qrs")}>
            <QrCode className="h-3.5 w-3.5" /> Table QRs ({tables.length})
          </Button>
          <Button size="sm" variant={tab === "payment" ? "default" : "ghost"} onClick={() => setTab("payment")}>
            <Upload className="h-3.5 w-3.5" /> Payment QRs ({uploadedCount}/3)
          </Button>
          <Button size="sm" variant={tab === "security" ? "default" : "ghost"} onClick={() => setTab("security")}>
            <KeyRound className="h-3.5 w-3.5" /> Password
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {msg && (
            <div
              role="alert"
              className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center justify-between gap-2 ${
                msg.type === "ok"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/45 bg-rose-500/10 text-rose-300"
              }`}
            >
              <div className="flex items-center gap-2">
                {msg.type === "ok" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>{msg.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setMsg(null)}
                aria-label="Dismiss message"
                className="rounded-md p-1 opacity-75 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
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
                    <Label htmlFor="vaultTableCount">Number of Tables (1–{MAX_TABLES})</Label>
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

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="vaultRateMin">Snooker Rate / min (NPR)</Label>
                    <Input
                      id="vaultRateMin"
                      type="text"
                      inputMode="decimal"
                      value={ratePerMinRs}
                      onChange={(e) => handlePerMinuteChange(e.target.value)}
                      placeholder="e.g. 5"
                      className="font-mono text-base text-emerald-300"
                    />
                  </div>
                  <div>
                    <Label htmlFor="vaultRateHr">Snooker Rate / hr (Auto-Linked)</Label>
                    <Input
                      id="vaultRateHr"
                      type="text"
                      inputMode="decimal"
                      value={ratePerHrRs}
                      onChange={(e) => handlePerHourChange(e.target.value)}
                      placeholder="e.g. 300"
                      className="font-mono text-base text-sky-300"
                    />
                  </div>
                  <div>
                    <Label htmlFor="vaultRateFrame">Pool Rate / frame (NPR)</Label>
                    <Input
                      id="vaultRateFrame"
                      type="text"
                      inputMode="decimal"
                      value={ratePerFrameRs}
                      onChange={(e) => handleDefaultPoolRateChange(e.target.value)}
                      placeholder="e.g. 50"
                      className="font-mono text-base text-amber-300"
                    />
                  </div>
                </div>

                <p className="text-xs text-slate-400">
                  Snooker default:{" "}
                  <strong className="text-slate-200">
                    {formatNpr(rupeesToPaisa(parseNonNegativeNumber(ratePerMinRs) ?? 0))}/min
                  </strong>{" "}
                  • Pool default:{" "}
                  <strong className="text-slate-200">
                    {formatNpr(rupeesToPaisa(parseNonNegativeNumber(ratePerFrameRs) ?? 0))}/frame
                  </strong>
                  . Supports up to {MAX_TABLES} tables while preserving custom names, modes &amp; rates.
                </p>

                <Button onClick={saveGeneralSettings} disabled={anyBulkBusy} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save / Apply"}
                </Button>
              </div>

              {/* Editable Per-Table Configuration Split into Snooker Tables & Pool Tables */}
              {tableDrafts.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Table2 className="h-4 w-4 text-emerald-400" />
                        Snooker &amp; Pool Tables ({tableDrafts.length})
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Configure Snooker tables (rate/min) and Pool tables (rate/frame). Switching a table&apos;s mode moves it cleanly while preserving its name &amp; custom rate.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <Button
                        size="sm"
                        onClick={saveTableGridSettings}
                        disabled={anyBulkBusy}
                        className="flex-1 sm:flex-initial"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingTables
                          ? "Saving..."
                          : dirtyRowCount > 0
                          ? `Save All Changes (${dirtyRowCount})`
                          : "Save All Changes"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={handleApplyDefaultRateToAll}
                        disabled={anyBulkBusy}
                        className="flex-1 sm:flex-initial"
                        title="Reset every table's rate to the top Default Rate (preserves custom table names & modes)"
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
                        {applyingAllRates ? "Saving..." : "Apply Default Rate to All"}
                      </Button>
                    </div>
                  </div>

                  {/* Two Clean Mode Tabs: Snooker Tables vs Pool Tables */}
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setTableModeTab("snooker");
                        setMovedNotice(null);
                      }}
                      className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs sm:text-sm font-semibold transition-colors ${
                        tableModeTab === "snooker"
                          ? "bg-emerald-500 text-slate-950 shadow-sm"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <span>Snooker Tables</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          tableModeTab === "snooker"
                            ? "bg-slate-950/20 text-slate-950"
                            : "bg-slate-800 text-emerald-300"
                        }`}
                      >
                        {snookerDrafts.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTableModeTab("pool");
                        setMovedNotice(null);
                      }}
                      className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs sm:text-sm font-semibold transition-colors ${
                        tableModeTab === "pool"
                          ? "bg-sky-500 text-slate-950 shadow-sm"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <span>Pool Tables</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          tableModeTab === "pool"
                            ? "bg-slate-950/20 text-slate-950"
                            : "bg-slate-800 text-sky-300"
                        }`}
                      >
                        {poolDrafts.length}
                      </span>
                    </button>
                  </div>

                  {/* Quick Add Table into Current Tab */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/40 px-3.5 py-2.5">
                    <span className="text-xs text-slate-400">
                      {tableModeTab === "pool"
                        ? "Pool tables bill per frame played (+1 Frame button on card & checkout)."
                        : "Snooker tables run a live millisecond-synced timer and bill per minute."}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={anyBulkBusy || tableDrafts.length >= MAX_TABLES}
                      onClick={() => handleQuickAddTable(tableModeTab)}
                      className="w-full sm:w-auto"
                    >
                      <Plus className="h-3.5 w-3.5 text-emerald-400" />
                      {addingTableMode === tableModeTab
                        ? "Adding..."
                        : tableModeTab === "pool"
                        ? "+ Add Pool Table"
                        : "+ Add Snooker Table"}
                    </Button>
                  </div>

                  {movedNotice && movedNotice.targetMode !== tableModeTab && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200">
                      <span>
                        Moved <strong>{movedNotice.name}</strong> to{" "}
                        <strong>{movedNotice.targetMode === "pool" ? "Pool Tables" : "Snooker Tables"}</strong>{" "}
                        (unsaved — click Save All Changes or open that tab to edit rate &amp; save).
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setTableModeTab(movedNotice.targetMode);
                          setMovedNotice(null);
                        }}
                      >
                        View {movedNotice.targetMode === "pool" ? "Pool Tables" : "Snooker Tables"}
                      </Button>
                    </div>
                  )}

                  {activeModeDrafts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center space-y-3">
                      <p className="text-sm text-slate-300 font-medium">
                        No {tableModeTab === "pool" ? "Pool" : "Snooker"} tables configured yet.
                      </p>
                      <p className="text-xs text-slate-400">
                        Add a new {tableModeTab === "pool" ? "Pool" : "Snooker"} table above, or switch any existing table&apos;s mode from the{" "}
                        {tableModeTab === "pool" ? "Snooker Tables" : "Pool Tables"} tab.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeModeDrafts.map((row) => {
                        const isRowSaving = savingRowId === row.id;
                        const rowDirty = isRowDirty(row);
                        const isPool = row.mode === "pool";
                        const hasCustom = isPool ? row.hasCustomPoolRate : row.hasCustomSnookerRate;
                        return (
                          <div
                            key={row.id}
                            className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                              rowDirty
                                ? "border-emerald-500/45 bg-emerald-500/5"
                                : "border-slate-800 bg-slate-900/60"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="flex h-6 min-w-[1.75rem] items-center justify-center rounded-md bg-slate-800 px-1.5 font-mono text-xs font-bold text-emerald-400">
                                  #{row.tableNumber}
                                </span>
                                <span className="text-[11px] font-mono text-slate-500">{row.tableCode}</span>
                                {rowDirty && (
                                  <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    Unsaved
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {/* Mode Toggle: Snooker vs Pool */}
                                <div
                                  className="inline-flex rounded-lg border border-slate-700/80 bg-slate-950/90 p-0.5"
                                  role="group"
                                  aria-label={`Table ${row.tableNumber} Mode`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleTableModeToggle(row.id, "snooker")}
                                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                      row.mode === "snooker"
                                        ? "bg-emerald-500 text-slate-950"
                                        : "text-slate-400 hover:text-white"
                                    }`}
                                  >
                                    Snooker
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleTableModeToggle(row.id, "pool")}
                                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                      row.mode === "pool"
                                        ? "bg-sky-500 text-slate-950"
                                        : "text-slate-400 hover:text-white"
                                    }`}
                                  >
                                    Pool
                                  </button>
                                </div>

                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    hasCustom
                                      ? "border-amber-500/35 bg-amber-500/15 text-amber-300"
                                      : "border-slate-700 bg-slate-900 text-slate-400"
                                  }`}
                                >
                                  {hasCustom ? "Custom Rate" : "Default Rate"}
                                </span>
                              </div>
                            </div>

                            {isPool ? (
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                                <div className="sm:col-span-6">
                                  <Label htmlFor={`vaultTableName-${row.tableNumber}`} className="text-[11px]">
                                    Pool Table Name
                                  </Label>
                                  <Input
                                    id={`vaultTableName-${row.tableNumber}`}
                                    type="text"
                                    value={row.name}
                                    onChange={(e) => handleTableNameChange(row.id, e.target.value)}
                                    placeholder={`Pool Table ${row.tableNumber}`}
                                    aria-label={`Table ${row.tableNumber} Name`}
                                    className="h-10 text-sm"
                                  />
                                </div>

                                <div className="sm:col-span-4">
                                  <Label htmlFor={`vaultTableRateFrame-${row.tableNumber}`} className="text-[11px]">
                                    Rate / frame (NPR)
                                  </Label>
                                  <Input
                                    id={`vaultTableRateFrame-${row.tableNumber}`}
                                    type="text"
                                    inputMode="decimal"
                                    value={row.ratePerFrameStr}
                                    onChange={(e) => handleTableRateFrameChange(row.id, e.target.value)}
                                    placeholder={ratePerFrameRs || "50"}
                                    aria-label={`Table ${row.tableNumber} Rate per Frame`}
                                    className="h-10 font-mono text-sm text-amber-300"
                                  />
                                </div>

                                <div className="sm:col-span-2">
                                  <Button
                                    id={`vaultTableSave-${row.tableNumber}`}
                                    size="sm"
                                    variant={rowDirty ? "default" : "secondary"}
                                    className="h-10 w-full"
                                    disabled={anyBulkBusy}
                                    onClick={() => saveSingleTableRow(row)}
                                    aria-label={`Save Table ${row.tableNumber}`}
                                  >
                                    <Save className="h-3.5 w-3.5" />
                                    {isRowSaving ? "Saving..." : "Save"}
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                                <div className="sm:col-span-5">
                                  <Label htmlFor={`vaultTableName-${row.tableNumber}`} className="text-[11px]">
                                    Snooker Table Name
                                  </Label>
                                  <Input
                                    id={`vaultTableName-${row.tableNumber}`}
                                    type="text"
                                    value={row.name}
                                    onChange={(e) => handleTableNameChange(row.id, e.target.value)}
                                    placeholder={`Snooker Table ${row.tableNumber}`}
                                    aria-label={`Table ${row.tableNumber} Name`}
                                    className="h-10 text-sm"
                                  />
                                </div>

                                <div className="grid grid-cols-2 gap-2.5 sm:col-span-5">
                                  <div>
                                    <Label htmlFor={`vaultTableRateMin-${row.tableNumber}`} className="text-[11px]">
                                      Rate / min
                                    </Label>
                                    <Input
                                      id={`vaultTableRateMin-${row.tableNumber}`}
                                      type="text"
                                      inputMode="decimal"
                                      value={row.ratePerMinStr}
                                      onChange={(e) => handleTableRateMinChange(row.id, e.target.value)}
                                      placeholder={ratePerMinRs || "5"}
                                      aria-label={`Table ${row.tableNumber} Rate per Minute`}
                                      className="h-10 font-mono text-sm text-emerald-300"
                                    />
                                  </div>

                                  <div>
                                    <Label htmlFor={`vaultTableRateHr-${row.tableNumber}`} className="text-[11px]">
                                      Rate / hr (NPR)
                                    </Label>
                                    <Input
                                      id={`vaultTableRateHr-${row.tableNumber}`}
                                      type="text"
                                      inputMode="decimal"
                                      value={row.ratePerHrStr}
                                      onChange={(e) => handleTableRateHrChange(row.id, e.target.value)}
                                      placeholder={ratePerHrRs || "300"}
                                      aria-label={`Table ${row.tableNumber} Rate per Hour`}
                                      className="h-10 font-mono text-sm text-sky-300"
                                    />
                                  </div>
                                </div>

                                <div className="sm:col-span-2">
                                  <Button
                                    id={`vaultTableSave-${row.tableNumber}`}
                                    size="sm"
                                    variant={rowDirty ? "default" : "secondary"}
                                    className="h-10 w-full"
                                    disabled={anyBulkBusy}
                                    onClick={() => saveSingleTableRow(row)}
                                    aria-label={`Save Table ${row.tableNumber}`}
                                  >
                                    <Save className="h-3.5 w-3.5" />
                                    {isRowSaving ? "Saving..." : "Save"}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-400">
                      {dirtyRowCount > 0
                        ? `${dirtyRowCount} ${dirtyRowCount === 1 ? "table has" : "tables have"} unsaved edits across Snooker & Pool tabs.`
                        : "All table names, modes, and rates are saved."}
                    </span>
                    <Button
                      onClick={saveTableGridSettings}
                      disabled={anyBulkBusy}
                      className="w-full sm:w-auto"
                    >
                      <Save className="h-4 w-4" />
                      {savingTables ? "Saving..." : "Save All Changes"}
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

      {/* Clear "Successfully Saved" Confirmation Dialog (Manual Close Only via × or OK) */}
      {savedDialog && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="vault-saved-dialog-title"
        >
          <div className="relative w-full max-w-md rounded-2xl border border-emerald-500/45 bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                </div>
                <h3 id="vault-saved-dialog-title" className="text-base font-bold text-white">
                  {savedDialog.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSavedDialog(null)}
                aria-label="Close confirmation dialog"
                title="Close"
                className="shrink-0 rounded-lg border border-slate-700/80 bg-slate-800/70 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-200">
              {savedDialog.summary}
            </div>

            {savedDialog.details && savedDialog.details.length > 0 && (
              <ul className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-xs text-slate-300">
                {savedDialog.details.map((line, i) => (
                  <li key={i} className="leading-relaxed">
                    {line}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex justify-end pt-1">
              <Button className="w-full sm:w-auto min-w-[96px]" onClick={() => setSavedDialog(null)}>
                OK
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
