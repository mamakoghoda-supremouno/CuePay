"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellRing,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Monitor,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  Sliders,
  Smartphone,
  Table2,
  Trash2,
  Upload,
  Volume2,
  Wallet,
  X,
} from "lucide-react";
import { ChangePasswordForm } from "@/components/manager/change-password-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { ThemeSwitcher } from "@/components/theme-provider";
import {
  DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  formatTableModeRateLabel,
  resolveTableBillingType,
} from "@/lib/billing";
import { paisaToRupees, rupeesToPaisa } from "@/lib/money";
import {
  enableDevicePushNotifications,
  getDevicePushStatus,
  triggerTestNotificationAndSound,
  type PushStatusResult,
} from "@/lib/push-client";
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
  ratePerFrameStr: string;
  dirtyName: boolean;
  dirtyMode: boolean;
  dirtyMinRate: boolean;
  dirtyFrameRate: boolean;
}

const MAX_TABLES = 50;

function formatRateInput(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "";
  return String(Math.round(val * 100) / 100);
}

function parsePositiveRate(raw: string, max = 50_000): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > max) return null;
  return Math.round(num * 100) / 100;
}

function parseWholeTableCount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(num) || num < 1 || num > MAX_TABLES) return null;
  return num;
}

function isRowDirty(row: TableDraftRow): boolean {
  return row.dirtyName || row.dirtyMode || row.dirtyMinRate || row.dirtyFrameRate;
}

function buildDraftsFromTables(tableList: LiveTableCardData[]): TableDraftRow[] {
  return [...tableList]
    .sort((a, b) => a.tableNumber - b.tableNumber)
    .map((t) => {
      const mode: TableMode = t.mode === "pool" ? "pool" : "snooker";
      const billingType = resolveTableBillingType({
        mode,
        customRatePerMinutePaisa: t.customRatePerMinutePaisa,
        customRatePerFramePaisa: t.customRatePerFramePaisa,
      });
      const minStr =
        billingType === "minute" &&
        t.customRatePerMinutePaisa !== null &&
        t.customRatePerMinutePaisa > 0
          ? formatRateInput(paisaToRupees(t.customRatePerMinutePaisa))
          : "";
      const frameStr =
        billingType === "frame" &&
        t.customRatePerFramePaisa !== null &&
        t.customRatePerFramePaisa > 0
          ? formatRateInput(paisaToRupees(t.customRatePerFramePaisa))
          : "";
      return {
        id: t.id,
        tableNumber: t.tableNumber,
        tableCode: t.tableCode,
        name: t.name,
        mode,
        ratePerMinStr: minStr,
        ratePerFrameStr: frameStr,
        dirtyName: false,
        dirtyMode: false,
        dirtyMinRate: false,
        dirtyFrameRate: false,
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
      const serverMode: TableMode = t.mode === "pool" ? "pool" : "snooker";
      const serverBilling = resolveTableBillingType({
        mode: serverMode,
        customRatePerMinutePaisa: t.customRatePerMinutePaisa,
        customRatePerFramePaisa: t.customRatePerFramePaisa,
      });
      const serverMinStr =
        serverBilling === "minute" &&
        t.customRatePerMinutePaisa !== null &&
        t.customRatePerMinutePaisa > 0
          ? formatRateInput(paisaToRupees(t.customRatePerMinutePaisa))
          : "";
      const serverFrameStr =
        serverBilling === "frame" &&
        t.customRatePerFramePaisa !== null &&
        t.customRatePerFramePaisa > 0
          ? formatRateInput(paisaToRupees(t.customRatePerFramePaisa))
          : "";

      if (prev && !shouldClear && isRowDirty(prev)) {
        return {
          ...prev,
          tableNumber: t.tableNumber,
          tableCode: t.tableCode,
          name: prev.dirtyName ? prev.name : t.name,
          mode: prev.dirtyMode ? prev.mode : serverMode,
          ratePerMinStr: prev.dirtyMinRate ? prev.ratePerMinStr : serverMinStr,
          ratePerFrameStr: prev.dirtyFrameRate ? prev.ratePerFrameStr : serverFrameStr,
        };
      }
      return {
        id: t.id,
        tableNumber: t.tableNumber,
        tableCode: t.tableCode,
        name: t.name,
        mode: serverMode,
        ratePerMinStr: serverMinStr,
        ratePerFrameStr: serverFrameStr,
        dirtyName: false,
        dirtyMode: false,
        dirtyMinRate: false,
        dirtyFrameRate: false,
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

function getTableQrLabel(table: LiveTableCardData): string {
  const billingType = table.billingType || resolveTableBillingType(table);
  const modeRate = formatTableModeRateLabel({
    mode: table.mode,
    billingType,
    ratePerMinutePaisa: table.effectiveRatePerMinutePaisa,
    ratePerFramePaisa: table.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  });
  return `${table.name} — ${modeRate}`;
}

async function buildLabeledTableQrPng(table: VaultTable, clubName: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const width = 520;
      const height = 670;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(table.displayQrDataUrl);
        return;
      }

      const modeRateLabel = formatTableModeRateLabel({
        mode: table.mode,
        billingType: table.billingType || resolveTableBillingType(table),
        ratePerMinutePaisa: table.effectiveRatePerMinutePaisa,
        ratePerFramePaisa: table.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA,
      });

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = "#10B981";
      ctx.lineWidth = 10;
      ctx.strokeRect(14, 14, width - 28, height - 28);

      ctx.fillStyle = "#0F172A";
      ctx.font = "bold 38px Inter, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(table.name, width / 2, 74);

      ctx.fillStyle = "#047857";
      ctx.font = "bold 20px Inter, Arial, sans-serif";
      ctx.fillText(modeRateLabel, width / 2, 108);

      ctx.fillStyle = "#475569";
      ctx.font = "600 17px Inter, Arial, sans-serif";
      ctx.fillText(clubName || "CuePay Club", width / 2, 138);

      const qrSize = 360;
      ctx.drawImage(img, (width - qrSize) / 2, 162, qrSize, qrSize);

      ctx.fillStyle = "#059669";
      ctx.font = "bold 24px Inter, Arial, sans-serif";
      ctx.fillText("SCAN TO START GAME", width / 2, 572);

      ctx.fillStyle = "#64748B";
      ctx.font = "500 16px Inter, Arial, sans-serif";
      ctx.fillText("CuePay • All-purpose app for snooker and pool houses", width / 2, 608);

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

export type VaultTab = "pricing" | "qrs" | "payment" | "alerts" | "security";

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
  const [loading, setLoading] = useState(!initialConfig);
  const [loadingTables, setLoadingTables] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingTables, setSavingTables] = useState(false);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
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

  // Push Notification status inside Vault Alerts tab
  const [pushStatus, setPushStatus] = useState<PushStatusResult | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [resubscribingPush, setResubscribingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  // Clean Top Controls ONLY: House / Club Name + Number of Tables
  const [clubName, setClubName] = useState(initialConfig?.clubName || "");
  const [tableCountStr, setTableCountStr] = useState(() =>
    initialConfig ? String(initialConfig.activeTableCount) : "4"
  );

  // One flat per-table list (#1 to #N)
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
          setTableDrafts((prev) => mergeTablesIntoDrafts(prev, json.tables));
        }
      } finally {
        setLoading(false);
        setLoadingTables(false);
      }
    },
    [hydrateForms, hydrateTopControls]
  );

  const refreshPushStatus = useCallback(async () => {
    const status = await getDevicePushStatus();
    setPushStatus(status);
  }, []);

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
    void refreshPushStatus();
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

  function handleTableNameChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) => (row.id === tableId ? { ...row, name: val, dirtyName: true } : row))
    );
  }

  function handleTableModeSelect(tableId: string, tableNumber: number, nextMode: TableMode) {
    setTableDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== tableId) return row;
        if (nextMode === "snooker") {
          return {
            ...row,
            mode: "snooker",
            ratePerFrameStr: "",
            dirtyMode: true,
            dirtyFrameRate: true,
          };
        }
        return {
          ...row,
          mode: "pool",
          ratePerMinStr: "",
          dirtyMode: true,
          dirtyMinRate: true,
        };
      })
    );
    // Focus default rate box for chosen table type (Snooker -> Rate / min, Pool -> Rate / frame)
    requestAnimationFrame(() => {
      const targetId =
        nextMode === "pool"
          ? `vaultTableRateFrame-${tableNumber}`
          : `vaultTableRateMin-${tableNumber}`;
      document.getElementById(targetId)?.focus();
    });
  }

  function handleTableRateMinChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) =>
        row.id === tableId
          ? {
              ...row,
              ratePerMinStr: val,
              ratePerFrameStr: val.trim() !== "" ? "" : row.ratePerFrameStr,
              dirtyMinRate: true,
              dirtyFrameRate: val.trim() !== "" ? true : row.dirtyFrameRate,
            }
          : row
      )
    );
  }

  function handleTableRateFrameChange(tableId: string, val: string) {
    setTableDrafts((prev) =>
      prev.map((row) =>
        row.id === tableId
          ? {
              ...row,
              ratePerFrameStr: val,
              ratePerMinStr: val.trim() !== "" ? "" : row.ratePerMinStr,
              dirtyFrameRate: true,
              dirtyMinRate: val.trim() !== "" ? true : row.dirtyMinRate,
            }
          : row
      )
    );
  }

  function validateTableRow(row: TableDraftRow): {
    error?: string;
    name?: string;
    ratePerMinPaisa?: number | null;
    ratePerFramePaisa?: number | null;
    summaryLabel?: string;
  } {
    const cleanName = row.name.trim();
    if (!cleanName) {
      return { error: `Table #${row.tableNumber} name cannot be empty.` };
    }
    if (cleanName.length > 60) {
      return { error: `Table #${row.tableNumber} name must be 60 characters or less.` };
    }

    const rawMin = row.ratePerMinStr.trim();
    const rawFrame = row.ratePerFrameStr.trim();

    let minRs: number | null = null;
    if (rawMin !== "") {
      minRs = parsePositiveRate(rawMin, 5_000);
      if (minRs === null) {
        return { error: `Enter a valid Rate / min (> 0) for ${cleanName}, or leave it empty.` };
      }
    }

    let frameRs: number | null = null;
    if (rawFrame !== "") {
      frameRs = parsePositiveRate(rawFrame, 50_000);
      if (frameRs === null) {
        return { error: `Enter a valid Rate / frame (> 0) for ${cleanName}, or leave it empty.` };
      }
    }

    if (minRs === null && frameRs === null) {
      return {
        error: `Please enter either Rate / min or Rate / frame for ${cleanName}.`,
      };
    }

    const ratePerMinPaisa = minRs !== null ? rupeesToPaisa(minRs) : null;
    const ratePerFramePaisa = frameRs !== null ? rupeesToPaisa(frameRs) : null;
    const billingType = resolveTableBillingType({
      mode: row.mode,
      customRatePerMinutePaisa: ratePerMinPaisa,
      customRatePerFramePaisa: ratePerFramePaisa,
    });
    const modeRateLabel = formatTableModeRateLabel({
      mode: row.mode,
      billingType,
      ratePerMinutePaisa: ratePerMinPaisa ?? config?.ratePerMinutePaisa ?? 500,
      ratePerFramePaisa:
        ratePerFramePaisa ?? config?.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA,
    });

    return {
      name: cleanName,
      ratePerMinPaisa,
      ratePerFramePaisa,
      summaryLabel: `${cleanName} — ${modeRateLabel}`,
    };
  }

  function buildValidatedTableUpdates(includeAllRows = false): {
    error?: string;
    updates: Array<{
      tableId: string;
      name: string;
      mode: TableMode;
      customRatePerMinutePaisa: number | null;
      customRatePerFramePaisa: number | null;
      summaryLabel: string;
    }>;
  } {
    const updates: Array<{
      tableId: string;
      name: string;
      mode: TableMode;
      customRatePerMinutePaisa: number | null;
      customRatePerFramePaisa: number | null;
      summaryLabel: string;
    }> = [];

    for (const row of tableDrafts) {
      const dirty = isRowDirty(row);
      const hasAnyRate = row.ratePerMinStr.trim() !== "" || row.ratePerFrameStr.trim() !== "";
      if (!dirty && !(includeAllRows && hasAnyRate)) continue;

      const checked = validateTableRow(row);
      if (checked.error || !checked.name) {
        return { error: checked.error || `Invalid settings for Table #${row.tableNumber}.`, updates: [] };
      }
      updates.push({
        tableId: row.id,
        name: checked.name,
        mode: row.mode,
        customRatePerMinutePaisa: checked.ratePerMinPaisa ?? null,
        customRatePerFramePaisa: checked.ratePerFramePaisa ?? null,
        summaryLabel: checked.summaryLabel || checked.name,
      });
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
    void loadVault(true, false);
  }

  async function saveGeneralSettings() {
    setMsg(null);
    const parsedCount = parseWholeTableCount(tableCountStr);
    if (parsedCount === null) {
      notify("err", `Number of tables must be a whole number between 1 and ${MAX_TABLES}.`);
      return;
    }

    const cleanClubName = clubName.trim() || config?.clubName || "My Snooker Club";
    if (cleanClubName.length < 2) {
      notify("err", "House / Club name must be at least 2 characters.");
      return;
    }

    const { error: tableErr, updates: dirtyTableUpdates } = buildValidatedTableUpdates(false);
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
          clubName: cleanClubName,
          activeTableCount: parsedCount,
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

      hydrateTopControls(json.config);
      applyConfirmedSnapshot(json.config, json.tables, "all");

      const details: string[] = [
        `House Name: ${json.config.clubName}`,
        `Total Tables: ${json.tables.length}`,
      ];
      if (dirtyTableUpdates.length > 0) {
        details.push(
          `Also saved ${dirtyTableUpdates.length} edited ${dirtyTableUpdates.length === 1 ? "table" : "tables"}.`
        );
      }

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: ${json.config.clubName} (${json.tables.length} ${json.tables.length === 1 ? "table" : "tables"})`,
        details,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error while saving: ${err.message}` : "Network error while saving."
      );
    } finally {
      setSaving(false);
    }
  }

  async function saveSingleTableRow(row: TableDraftRow) {
    setMsg(null);
    const checked = validateTableRow(row);
    if (checked.error || !checked.name) {
      notify("err", checked.error || "Invalid table settings.");
      return;
    }

    setSavingRowId(row.id);
    try {
      const res = await fetch("/api/vault/table", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableId: row.id,
          name: checked.name,
          mode: row.mode,
          customRatePerMinutePaisa: checked.ratePerMinPaisa ?? null,
          customRatePerFramePaisa: checked.ratePerFramePaisa ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        config?: HouseConfig;
        tables?: LiveTableCardData[];
      };
      if (!res.ok || !json.config || !Array.isArray(json.tables)) {
        notify("err", json.error || `Could not save ${checked.name} (HTTP ${res.status}).`);
        return;
      }

      applyConfirmedSnapshot(json.config, json.tables, new Set([row.id]));

      setSavedDialog({
        title: "Successfully Saved",
        summary: `Successfully saved: ${checked.summaryLabel}`,
      });
    } catch (err) {
      notify(
        "err",
        err instanceof Error ? `Network error saving ${checked.name}: ${err.message}` : `Network error saving ${checked.name}.`
      );
    } finally {
      setSavingRowId(null);
    }
  }

  async function saveTableGridSettings() {
    setMsg(null);
    const hasAnyDirty = tableDrafts.some((r) => isRowDirty(r));
    const { error: tableErr, updates } = buildValidatedTableUpdates(!hasAnyDirty);
    if (tableErr) {
      notify("err", tableErr);
      return;
    }

    if (updates.length === 0) {
      notify("err", "Edit at least one table's name, type, Rate / min, or Rate / frame before saving.");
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

  async function handleEnableNotifications() {
    setPushBusy(true);
    setMsg(null);
    try {
      const res = await enableDevicePushNotifications({ forceResubscribe: false });
      notify(res.ok ? "ok" : "err", res.message);
      await refreshPushStatus();
    } finally {
      setPushBusy(false);
    }
  }

  async function handleResubscribeDevice() {
    setResubscribingPush(true);
    setMsg(null);
    try {
      const res = await enableDevicePushNotifications({ forceResubscribe: true });
      notify(res.ok ? "ok" : "err", res.message);
      await refreshPushStatus();
    } finally {
      setResubscribingPush(false);
    }
  }

  async function handleTestNotificationAndSound() {
    setTestingPush(true);
    setMsg(null);
    try {
      const res = await triggerTestNotificationAndSound(config?.clubName || "CuePay");
      notify(res.ok ? "ok" : "err", res.message);
      await refreshPushStatus();
    } finally {
      setTestingPush(false);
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

      const modeRateLabel = formatTableModeRateLabel({
        mode: t.mode,
        billingType: t.billingType || resolveTableBillingType(t),
        ratePerMinutePaisa: t.effectiveRatePerMinutePaisa,
        ratePerFramePaisa: t.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA,
      });

      doc.setDrawColor(16, 185, 129);
      doc.roundedRect(x, y, 85, 122, 4, 4);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text(t.name, x + 42.5, y + 12, { align: "center" });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.text(modeRateLabel, x + 42.5, y + 18, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(config?.clubName || "CuePay Club", x + 42.5, y + 23.5, { align: "center" });
      doc.addImage(t.displayQrDataUrl, "PNG", x + 12.5, y + 27, 60, 60);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("SCAN TO START GAME", x + 42.5, y + 97, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.text("CuePay • All-purpose app for snooker and pool houses", x + 42.5, y + 104, { align: "center" });
    });
    doc.save("cuepay-table-qr-codes.pdf");
  }

  if (!open) return null;

  const uploadedCount = Object.values(paymentQrs).filter(Boolean).length;
  const anyBulkBusy = saving || savingTables || savingRowId !== null;
  const dirtyRowCount = tableDrafts.filter((r) => isRowDirty(r)).length;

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
              House profile, per-table rates, Table QRs, Payment QRs, Alerts &amp; Password.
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
          <Button size="sm" variant={tab === "alerts" ? "default" : "ghost"} onClick={() => setTab("alerts")}>
            <Bell className="h-3.5 w-3.5" /> Alerts &amp; Sound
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
          ) : tab === "alerts" ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      <BellRing className="h-4 w-4 text-emerald-400" /> Push Notifications &amp; Sound
                    </h3>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Receive instant high-priority OS notifications and an audible chime on every subscribed phone or desktop whenever a game <strong>Starts</strong> or a player requests <strong>End Game</strong> — even when CuePay is closed.
                    </p>
                  </div>
                  <ThemeSwitcher />
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div
                    id="vaultMobileSubCountCard"
                    className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                        <Smartphone className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200">Mobile devices subscribed</div>
                        <div className="text-[11px] text-slate-400">
                          {pushStatus?.deviceType === "mobile"
                            ? "This phone is detected as Mobile"
                            : "Open CuePay on your phone to subscribe"}
                        </div>
                      </div>
                    </div>
                    <span
                      id="vaultMobileSubCount"
                      className={`inline-flex h-8 min-w-[2.25rem] shrink-0 items-center justify-center rounded-lg border px-2.5 font-mono text-sm font-bold ${
                        (pushStatus?.mobileSubscriptionCount ?? 0) > 0
                          ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                          : "border-slate-700 bg-slate-800 text-slate-300"
                      }`}
                    >
                      {pushStatus?.mobileSubscriptionCount ?? 0}
                    </span>
                  </div>

                  <div
                    id="vaultDesktopSubCountCard"
                    className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
                        <Monitor className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200">Desktop devices subscribed</div>
                        <div className="text-[11px] text-slate-400">
                          {pushStatus?.deviceType === "desktop"
                            ? "This browser is detected as Desktop"
                            : "Counter PC / laptop browsers"}
                        </div>
                      </div>
                    </div>
                    <span
                      id="vaultDesktopSubCount"
                      className={`inline-flex h-8 min-w-[2.25rem] shrink-0 items-center justify-center rounded-lg border px-2.5 font-mono text-sm font-bold ${
                        (pushStatus?.desktopSubscriptionCount ?? 0) > 0
                          ? "border-sky-500/45 bg-sky-500/15 text-sky-300"
                          : "border-slate-700 bg-slate-800 text-slate-300"
                      }`}
                    >
                      {pushStatus?.desktopSubscriptionCount ?? 0}
                    </span>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs space-y-1">
                    <div className="text-slate-400">Permission</div>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 font-semibold capitalize ${
                        pushStatus?.permission === "granted"
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : pushStatus?.permission === "denied"
                          ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                          : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {pushStatus?.permission || "checking..."}
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs space-y-1">
                    <div className="text-slate-400">This device subscribed</div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 font-semibold ${
                          pushStatus?.subscribed
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-slate-700 bg-slate-800 text-slate-300"
                        }`}
                      >
                        {pushStatus?.subscribed ? "Yes" : "No"}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">
                        ({pushStatus?.subscriptionCount ?? 0} total)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs space-y-1">
                    <div className="text-slate-400">VAPID configured</div>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 font-semibold ${
                        pushStatus?.configured
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {pushStatus?.configured ? "Yes" : "No"}
                    </span>
                  </div>
                </div>

                {pushStatus?.lastError && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                    Push status note: {pushStatus.lastError}
                  </div>
                )}

                <div className="flex flex-wrap gap-2.5">
                  <Button
                    type="button"
                    disabled={pushBusy || resubscribingPush}
                    onClick={handleEnableNotifications}
                    className="flex-1 sm:flex-initial"
                  >
                    <Bell className="h-4 w-4" />
                    {pushBusy
                      ? "Enabling..."
                      : pushStatus?.permission === "granted" && pushStatus.subscribed
                      ? "Notifications Enabled"
                      : "Enable Notifications"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pushBusy || resubscribingPush}
                    onClick={handleResubscribeDevice}
                    className="flex-1 sm:flex-initial"
                  >
                    <RefreshCw className={`h-4 w-4 text-emerald-400 ${resubscribingPush ? "animate-spin" : ""}`} />
                    {resubscribingPush ? "Refreshing..." : "Refresh / Re-subscribe This Device"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={testingPush}
                    onClick={handleTestNotificationAndSound}
                    className="flex-1 sm:flex-initial"
                  >
                    <Volume2 className="h-4 w-4 text-emerald-400" />
                    {testingPush ? "Testing..." : "Test Notification & Sound"}
                  </Button>
                </div>
              </div>
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-slate-400">Loading Vault...</div>
          ) : tab === "pricing" ? (
            <div className="space-y-5">
              {/* Clean Top Card ONLY: House / Club Name + Number of Tables + Save */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 sm:p-5 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="vaultClubName">House / Club Name</Label>
                    <Input
                      id="vaultClubName"
                      type="text"
                      value={clubName}
                      onChange={(e) => handleClubNameChange(e.target.value)}
                      placeholder="e.g. My Snooker House"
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
                      placeholder="e.g. 4"
                      className="font-mono text-base"
                    />
                  </div>
                </div>

                <Button onClick={saveGeneralSettings} disabled={anyBulkBusy} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save"}
                </Button>
              </div>

              {/* Clean Single Flat Table List (#1 to #N) */}
              {tableDrafts.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Table2 className="h-4 w-4 text-emerald-400" />
                        Tables ({tableDrafts.length})
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Fill <strong>Rate / min</strong> for live timer billing, or leave it empty and fill{" "}
                        <strong>Rate / frame</strong> for frame counter billing.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={saveTableGridSettings}
                      disabled={anyBulkBusy}
                      className="w-full sm:w-auto"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingTables
                        ? "Saving..."
                        : dirtyRowCount > 0
                        ? `Save All Changes (${dirtyRowCount})`
                        : "Save All Changes"}
                    </Button>
                  </div>

                  <div className="space-y-3">
                    {tableDrafts.map((row) => {
                      const isRowSaving = savingRowId === row.id;
                      const rowDirty = isRowDirty(row);
                      return (
                        <div
                          key={row.id}
                          className={`rounded-xl border p-3.5 space-y-3 ${
                            rowDirty
                              ? "border-emerald-500/45 bg-emerald-500/5"
                              : "border-slate-800 bg-slate-900/60"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="flex h-6 min-w-[1.75rem] items-center justify-center rounded-md bg-slate-800 px-1.5 font-mono text-xs font-bold text-emerald-400">
                                #{row.tableNumber}
                              </span>
                              {rowDirty && (
                                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  Unsaved
                                </span>
                              )}
                            </div>
                          </div>

                          <div
                            data-vault-table-row={row.tableNumber}
                            className="grid grid-cols-1 gap-2.5 items-end sm:grid-cols-2 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.08fr)_92px]"
                          >
                            <div className="min-w-0">
                              <Label
                                htmlFor={`vaultTableName-${row.tableNumber}`}
                                className="text-[11px] leading-none whitespace-nowrap"
                              >
                                Table Name
                              </Label>
                              <Input
                                id={`vaultTableName-${row.tableNumber}`}
                                type="text"
                                value={row.name}
                                onChange={(e) => handleTableNameChange(row.id, e.target.value)}
                                placeholder={`Table ${row.tableNumber}`}
                                aria-label={`Table ${row.tableNumber} Name`}
                                className="h-10 text-sm"
                              />
                            </div>

                            <div className="min-w-0">
                              <Label
                                htmlFor={`vaultTableType-${row.tableNumber}`}
                                className="text-[11px] leading-none whitespace-nowrap"
                              >
                                Table Type
                              </Label>
                              <Select
                                id={`vaultTableType-${row.tableNumber}`}
                                value={row.mode}
                                onChange={(e) =>
                                  handleTableModeSelect(
                                    row.id,
                                    row.tableNumber,
                                    e.target.value === "pool" ? "pool" : "snooker"
                                  )
                                }
                                aria-label={`Table ${row.tableNumber} Type`}
                                className="h-10 text-sm font-medium"
                              >
                                <option value="snooker">Snooker</option>
                                <option value="pool">Pool</option>
                              </Select>
                            </div>

                            <div className="min-w-0">
                              <Label
                                htmlFor={`vaultTableRateMin-${row.tableNumber}`}
                                className="text-[11px] leading-none whitespace-nowrap"
                              >
                                Rate/min (NPR)
                              </Label>
                              <Input
                                id={`vaultTableRateMin-${row.tableNumber}`}
                                type="text"
                                inputMode="decimal"
                                value={row.ratePerMinStr}
                                onChange={(e) => handleTableRateMinChange(row.id, e.target.value)}
                                placeholder="Empty"
                                aria-label={`Table ${row.tableNumber} Rate per Minute`}
                                className="h-10 font-mono text-sm text-emerald-300"
                              />
                            </div>

                            <div className="min-w-0">
                              <Label
                                htmlFor={`vaultTableRateFrame-${row.tableNumber}`}
                                className="text-[11px] leading-none whitespace-nowrap"
                              >
                                Rate/frame (NPR)
                              </Label>
                              <Input
                                id={`vaultTableRateFrame-${row.tableNumber}`}
                                type="text"
                                inputMode="decimal"
                                value={row.ratePerFrameStr}
                                onChange={(e) => handleTableRateFrameChange(row.id, e.target.value)}
                                placeholder="Empty"
                                aria-label={`Table ${row.tableNumber} Rate per Frame`}
                                className="h-10 font-mono text-sm text-amber-300"
                              />
                            </div>

                            <div className="sm:col-span-2 md:col-span-1">
                              <Button
                                id={`vaultTableSave-${row.tableNumber}`}
                                size="default"
                                variant={rowDirty ? "default" : "secondary"}
                                className="h-10 w-full rounded-xl px-3 text-xs"
                                disabled={anyBulkBusy}
                                onClick={() => saveSingleTableRow(row)}
                                aria-label={`Save Table ${row.tableNumber}`}
                              >
                                <Save className="h-3.5 w-3.5 shrink-0" />
                                {isRowSaving ? "Saving..." : "Save"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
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
                    {tables.length} mode-aware table QRs. Scanning opens each table&apos;s exact Snooker/Pool arena &amp; rate.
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
                    </code>
                    .
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {tables.map((t) => {
                    const qrLabel = getTableQrLabel(t);
                    return (
                      <div key={t.id} className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-white text-sm leading-snug">{qrLabel}</div>
                            <div
                              className="text-[11px] font-mono text-emerald-400 truncate max-w-[210px] mt-0.5"
                              title={t.qrFullUrl}
                            >
                              {t.qrFullUrl}
                            </div>
                          </div>
                          <StatusBadge status={t.status} />
                        </div>

                        <div className="flex flex-col items-center rounded-xl bg-white p-3">
                          <span className="text-xs font-extrabold text-slate-900 mb-0.5 text-center">
                            {qrLabel}
                          </span>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={t.displayQrDataUrl}
                            alt={`QR for ${qrLabel}`}
                            className="h-40 w-40 object-contain"
                          />
                          <span className="text-[10px] font-semibold text-emerald-700 mt-1">SCAN TO START • CuePay</span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <Button size="sm" className="col-span-2" onClick={() => downloadSingleTablePng(t)}>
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
                    );
                  })}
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
