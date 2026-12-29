"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  Banknote,
  Bell,
  BellRing,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  History,
  KeyRound,
  LogOut,
  Monitor,
  PanelLeft,
  QrCode,
  Radio,
  Smartphone,
  SplitSquareHorizontal,
  Upload,
  Volume2,
  VolumeX,
  Wallet,
  WifiOff,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { CheckoutReceipt, CreditCheckoutPanel } from "@/components/checkout-receipt";
import { InstallCuePayButton } from "@/components/pwa-provider";
import { ThemeSwitcher } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { ChangePasswordForm } from "@/components/manager/change-password-form";
import { ClubSidebarPanel } from "@/components/manager/club-sidebar-panel";
import { CreditKhataDrawer } from "@/components/manager/credit-khata-drawer";
import { ExpensePnlDrawer } from "@/components/manager/expense-pnl-drawer";
import { MenuBillingModal } from "@/components/manager/menu-billing-modal";
import {
  EndGameRequestRow,
  PaymentQueueRow,
  TableCard,
  type TableCardConfigPatch,
} from "@/components/manager/table-card";
import {
  calculateMenuSubtotalPaisa,
  calculatePayAsYouGoBill,
  calculatePoolFrameBill,
  DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  formatCompactNprAmount,
  formatTableModeRateLabel,
  normalizeMenuItems,
  resolveTableBillingType,
} from "@/lib/billing";
import { getSyncedNow, startClockSync } from "@/lib/clock-sync";
import { isFirebaseConfigured, subscribeClubSessions, subscribeClubTables } from "@/lib/firebase";
import { formatDurationReadable, formatNepalTime, formatNpr } from "@/lib/money";
import {
  clearVerifiedAccountCache,
  enqueueOfflineMutation,
  flushOfflineQueue,
  loadDashboardCache,
  loadOfflineQueue,
  saveDashboardCache,
} from "@/lib/offline-store";
import {
  enableDevicePushNotifications,
  getDevicePushStatus,
  showLocalOsNotification,
  triggerTestNotificationAndSound,
} from "@/lib/push-client";
import { playCuePayChime } from "@/lib/sound";
import type {
  CreditCustomer,
  HouseAccount,
  HouseConfig,
  LiveTableCardData,
  MenuBillItem,
  PaidNowMethod,
  SettledBillRecord,
  SettlementMethod,
  TableBillingType,
  TableMode,
} from "@/lib/types";

type PaymentQrMethod = "esewa" | "khalti" | "bank_qr";

const PAYMENT_QR_MODES: Array<{
  method: PaymentQrMethod;
  configKey: "esewaQrImage" | "khaltiQrImage" | "bankQrImage";
  label: string;
  shortLabel: string;
  activeClass: string;
  idleClass: string;
  confirmClass: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    method: "esewa",
    configKey: "esewaQrImage",
    label: "eSewa QR",
    shortLabel: "eSewa QR",
    activeClass: "border-emerald-500 bg-emerald-500 text-slate-950 font-bold",
    idleClass: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20",
    confirmClass: "border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30",
    icon: Smartphone,
  },
  {
    method: "khalti",
    configKey: "khaltiQrImage",
    label: "Khalti QR",
    shortLabel: "Khalti QR",
    activeClass: "border-purple-500 bg-purple-500 text-white font-bold",
    idleClass: "border-purple-500/35 bg-purple-500/10 text-purple-200 hover:bg-purple-500/20",
    confirmClass: "border-purple-500/50 bg-purple-500/20 text-purple-200 hover:bg-purple-500/30",
    icon: Wallet,
  },
  {
    method: "bank_qr",
    configKey: "bankQrImage",
    label: "Bank / Business QR",
    shortLabel: "Bank QR",
    activeClass: "border-sky-500 bg-sky-500 text-slate-950 font-bold",
    idleClass: "border-sky-500/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20",
    confirmClass: "border-sky-500/50 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30",
    icon: Building2,
  },
];

interface DashboardSnapshot {
  serverTime: string;
  baseUrl?: string;
  config: HouseConfig;
  tables: LiveTableCardData[];
  queuedBills: LiveTableCardData[];
  endGameRequests: LiveTableCardData[];
  stats: {
    totalTables: number;
    availableTables: number;
    activeTables: number;
    queuedTables: number;
    endRequestCount: number;
    queuedTotalPaisa: number;
    todayCashPaisa: number;
    todayQrPaisa: number;
    todayKhaltiPaisa: number;
    todayEsewaPaisa: number;
    todayBankQrPaisa: number;
    todayCreditPaisa?: number;
    todayTotalPaisa: number;
    todaySettledCount: number;
  };
  recentSettled: SettledBillRecord[];
}

function getNepalDateKey(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kathmandu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function recomputeSnapshotDerived(snap: DashboardSnapshot, tables: LiveTableCardData[]): DashboardSnapshot {
  const queuedBills = tables.filter((t) => t.status === "awaiting_payment" && t.activeSession);
  const endGameRequests = tables.filter(
    (t) => t.status === "active" && Boolean(t.activeSession?.endRequestedAt)
  );
  return {
    ...snap,
    tables,
    queuedBills,
    endGameRequests,
    stats: {
      ...snap.stats,
      totalTables: tables.length,
      availableTables: tables.filter((t) => t.status === "available").length,
      activeTables: tables.filter((t) => t.status === "active").length,
      queuedTables: queuedBills.length,
      endRequestCount: endGameRequests.length,
      queuedTotalPaisa: queuedBills.reduce((sum, t) => sum + (t.activeSession?.currentAmountPaisa ?? 0), 0),
    },
  };
}

function formatPaymentMethodLabel(method: SettlementMethod): string {
  switch (method) {
    case "khalti":
      return "Khalti";
    case "esewa":
      return "eSewa";
    case "bank_qr":
      return "Bank / Business QR";
    case "qr":
      return "QR Pay";
    case "cash":
      return "Cash";
    case "credit":
      return "Credit / Khata";
    case "split":
      return "Split (Pay Now + Credit)";
  }
}

function playSubtleChime(urgent = false) {
  playCuePayChime(urgent);
}

/**
 * Isolated QR image viewer with broken-image protection and clear fallback notice when not uploaded yet.
 */
const PaymentQrViewer = React.memo(function PaymentQrViewer({
  method,
  config,
  onOpenPaymentSetup,
}: {
  method: PaymentQrMethod;
  config: HouseConfig;
  onOpenPaymentSetup: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const mode = PAYMENT_QR_MODES.find((m) => m.method === method) || PAYMENT_QR_MODES[0];
  const imageSrc = config[mode.configKey] || null;

  useEffect(() => {
    setImgFailed(false);
  }, [method, imageSrc]);

  if (!imageSrc || imgFailed) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-950/75 p-5 text-center space-y-3">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 border border-slate-800">
          <QrCode className="h-5 w-5 text-slate-400" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-white">
            {imgFailed ? `${mode.label} image could not be loaded` : `${mode.label} not uploaded yet`}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Upload your club&apos;s {mode.label} inside{" "}
            <strong className="text-emerald-400">Payment QRs</strong> in the left panel to display it here.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={onOpenPaymentSetup}>
          <Upload className="h-3.5 w-3.5 text-emerald-400" /> Upload {mode.label}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-white p-4">
      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
        {config.clubName} • {mode.label}
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={`${method}-${imageSrc.length}`}
        src={imageSrc}
        alt={`${config.clubName} ${mode.label}`}
        onError={() => setImgFailed(true)}
        className="max-h-60 w-auto max-w-[260px] object-contain rounded-lg"
      />
      <span className="text-[11px] font-semibold text-slate-600">
        Scan with {mode.shortLabel} to pay
      </span>
    </div>
  );
});

export function ManagerBoard({
  account,
  onLocked,
  onForceLockout,
}: {
  account: HouseAccount;
  onLocked: () => void;
  onForceLockout: () => void;
}) {
  const [data, setData] = useState<DashboardSnapshot | null>(null);
  const dataRef = useRef<DashboardSnapshot | null>(null);
  dataRef.current = data;

  const [loading, setLoading] = useState(true);
  const [realtimeLive, setRealtimeLive] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [offlineQueueCount, setOfflineQueueCount] = useState(() =>
    account.clubId ? loadOfflineQueue(account.clubId).length : 0
  );
  const [modeFilter, setModeFilter] = useState<"all" | TableMode>("all");
  const [soundOn, setSoundOn] = useState(true);
  const [tvMode, setTvMode] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);
  const soundOnRef = useRef(true);
  soundOnRef.current = soundOn;

  const [toasts, setToasts] = useState<Array<{ id: string; text: string; tone: "emerald" | "amber" | "rose" }>>([]);

  // Stable modal & drawer state (NEVER auto-dismissed by background snapshots or timer ticks)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [expenseDrawerOpen, setExpenseDrawerOpen] = useState(false);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);

  // Customer Credit / Khata Drawer & Checkout state
  const [creditDrawerOpen, setCreditDrawerOpen] = useState(false);
  const [creditDrawerCustomerId, setCreditDrawerCustomerId] = useState<string | null>(null);
  const [creditCustomers, setCreditCustomers] = useState<CreditCustomer[]>([]);
  const [creditCustomersLoading, setCreditCustomersLoading] = useState(false);
  const [creditSummary, setCreditSummary] = useState({
    customerCount: 0,
    customersWithDueCount: 0,
    totalPendingPaisa: 0,
  });
  const [checkoutTab, setCheckoutTab] = useState<"full" | "credit" | "split">("full");
  const [checkoutCreditBusy, setCheckoutCreditBusy] = useState(false);
  const [checkoutCreditError, setCheckoutCreditError] = useState<string | null>(null);

  // Standalone Quick Payment QR Modal (eSewa QR / Khalti QR / Bank QR — manual close via × only)
  const [quickQrMethod, setQuickQrMethod] = useState<PaymentQrMethod | null>(null);

  // Menu Billing Modal (manual close via × or Done only)
  const [menuModalTableId, setMenuModalTableId] = useState<string | null>(null);

  // Shared Manager & Waiter Payment Settlement Modal (manual close via × only)
  const [settleModal, setSettleModal] = useState<{
    table: LiveTableCardData;
    settledMethod: SettlementMethod | null;
    settledCreditCustomer?: { id: string; name: string } | null;
    settledSplitSummary?: {
      totalBillPaisa: number;
      paidNowPaisa: number;
      paidNowMethod: PaidNowMethod;
      creditAmountPaisa: number;
    } | null;
  } | null>(null);
  const [selectedQrMethod, setSelectedQrMethod] = useState<PaymentQrMethod>("esewa");
  const settleModalRef = useRef(settleModal);
  settleModalRef.current = settleModal;
  const tvModeRef = useRef(false);
  tvModeRef.current = tvMode;

  // Direct Staff End Game Confirmation Modal
  const [endTarget, setEndTarget] = useState<LiveTableCardData | null>(null);

  // Scannable Digital Table QR Modal
  const [qrModalTable, setQrModalTable] = useState<{ table: LiveTableCardData; imgUrl: string } | null>(null);

  // Recent Settled History Modal
  const [historyOpen, setHistoryOpen] = useState(false);

  // Non-blocking inline sync counter & in-flight optimistic table tracker
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const inFlightTableIdsRef = useRef<Set<string>>(new Set());
  const prevEndReqIdsRef = useRef<Set<string>>(new Set());
  const seenStartedSessionIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedOverviewRef = useRef(false);

  // Keep latest callbacks in refs so Firestore onSnapshot effect subscribes STRICTLY ONCE per clubId
  const onLockedRef = useRef(onLocked);
  onLockedRef.current = onLocked;
  const onForceLockoutRef = useRef(onForceLockout);
  onForceLockoutRef.current = onForceLockout;

  const pushToast = useCallback((text: string, tone: "emerald" | "amber" | "rose" = "emerald") => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [{ id, text, tone }, ...prev].slice(0, 4));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const closeAllOverlays = useCallback(() => {
    setMobileSidebarOpen(false);
    setExpenseDrawerOpen(false);
    setAlertsModalOpen(false);
    setAccountModalOpen(false);
    setCreditDrawerOpen(false);
    setCreditDrawerCustomerId(null);
    setCheckoutTab("full");
    setCheckoutCreditError(null);
    setQuickQrMethod(null);
    setMenuModalTableId(null);
    setSettleModal(null);
    setEndTarget(null);
    setQrModalTable(null);
    setHistoryOpen(false);
  }, []);

  const loadCreditCustomers = useCallback(async () => {
    setCreditCustomersLoading(true);
    try {
      const res = await fetch("/api/credits", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        customers?: CreditCustomer[];
        summary?: {
          customerCount: number;
          customersWithDueCount: number;
          totalPendingPaisa: number;
        };
      };
      setCreditCustomers(json.customers || []);
      if (json.summary) {
        setCreditSummary(json.summary);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setCreditCustomersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCreditCustomers();
  }, [loadCreditCustomers]);

  // Persist latest snapshot locally for instant offline resilience after one-time verification
  const commitDashboardSnapshot = useCallback(
    (next: DashboardSnapshot) => {
      setData(next);
      if (account.clubId) {
        saveDashboardCache(account.clubId, next);
      }
    },
    [account.clubId]
  );

  const pickDefaultQrMethod = useCallback((cfg?: HouseConfig | null): PaymentQrMethod => {
    if (cfg?.esewaQrImage) return "esewa";
    if (cfg?.khaltiQrImage) return "khalti";
    if (cfg?.bankQrImage) return "bank_qr";
    return "esewa";
  }, []);

  const openSettleForTable = useCallback(
    (table: LiveTableCardData) => {
      setSelectedQrMethod(pickDefaultQrMethod(dataRef.current?.config));
      setCheckoutTab("full");
      setCheckoutCreditError(null);
      setSettleModal({
        table,
        settledMethod: null,
        settledCreditCustomer: null,
        settledSplitSummary: null,
      });
    },
    [pickDefaultQrMethod]
  );

  const loadOverview = useCallback(
    async (autoOpenEndedTableId?: string) => {
      try {
        const res = await fetch("/api/dashboard/overview", { cache: "no-store" });
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          const errJson = await res.json().catch(() => ({}));
          clearVerifiedAccountCache(account.clubId);
          closeAllOverlays();
          if (errJson?.code === "ACCOUNT_SUSPENDED") {
            onForceLockoutRef.current();
          } else {
            onLockedRef.current();
          }
          return;
        }
        if (!res.ok) return;
        const json = (await res.json()) as DashboardSnapshot;
        setIsOnline(true);
        commitDashboardSnapshot(json);

        // Seed seen started sessions on initial load so reload doesn't chime for already-running games
        if (!hasHydratedOverviewRef.current) {
          hasHydratedOverviewRef.current = true;
          for (const t of json.tables) {
            if (t.activeSession?.id) {
              seenStartedSessionIdsRef.current.add(t.activeSession.id);
            }
          }
        } else {
          for (const t of json.tables) {
            if (t.status === "active" && t.activeSession?.id && !seenStartedSessionIdsRef.current.has(t.activeSession.id)) {
              seenStartedSessionIdsRef.current.add(t.activeSession.id);
              const modeLabel = t.activeSession.mode === "pool" ? "Pool" : "Snooker";
              const rateText =
                t.activeSession.billingType === "frame"
                  ? `NPR ${formatCompactNprAmount(t.activeSession.ratePerFramePaisa)}/frame`
                  : `NPR ${formatCompactNprAmount(t.activeSession.ratePerMinutePaisa)}/min`;
              const startMsg = `${t.name} (${modeLabel}) started • ${rateText}`;
              if (soundOnRef.current) playSubtleChime(false);
              pushToast(startMsg, "emerald");
              void showLocalOsNotification({
                title: "CuePay — Game Started",
                body: startMsg,
                tag: `start-${t.id}-${Date.now()}`,
                tableId: t.id,
                url: `/?checkoutTable=${encodeURIComponent(t.id)}`,
                requireInteraction: true,
                vibrate: [250, 100, 250, 100, 250],
              });
            }
          }
        }

        // Chime + toast + local OS alert if a new player End Game request just arrived
        const nextReqIds = new Set(json.endGameRequests.map((t) => t.id));
        for (const t of json.endGameRequests) {
          if (!prevEndReqIdsRef.current.has(t.id)) {
            const modeLabel = t.mode === "pool" ? "Pool" : "Snooker";
            const billText = formatNpr(t.activeSession?.currentAmountPaisa ?? 0);
            const alertBody = `${t.name} (${modeLabel}) requested to end game • Bill: ${billText}`;
            if (soundOnRef.current) playSubtleChime(true);
            pushToast(alertBody, "rose");
            void showLocalOsNotification({
              title: "CuePay — End Game Request",
              body: alertBody,
              tag: `end-${t.id}-${Date.now()}`,
              tableId: t.id,
              url: `/?checkoutTable=${encodeURIComponent(t.id)}`,
              requireInteraction: true,
              vibrate: [250, 100, 250, 100, 250],
            });
          }
        }
        prevEndReqIdsRef.current = nextReqIds;

        // Auto-open Payment Settlement Modal ONLY when no payment modal is already open
        if (autoOpenEndedTableId && !tvModeRef.current && !settleModalRef.current) {
          const endedTbl = json.tables.find(
            (t) => t.id === autoOpenEndedTableId && t.status === "awaiting_payment"
          );
          if (endedTbl) {
            setSelectedQrMethod(pickDefaultQrMethod(json.config));
            setSettleModal({ table: endedTbl, settledMethod: null });
          }
        }
      } catch {
        setIsOnline(false);
        if (!dataRef.current && account.clubId) {
          const cached = loadDashboardCache<DashboardSnapshot>(account.clubId);
          if (cached) {
            setData(cached);
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [account.clubId, closeAllOverlays, commitDashboardSnapshot, pickDefaultQrMethod, pushToast]
  );

  // Online / Offline detection + automatic pending-change sync to Cloud Firestore when connection returns
  useEffect(() => {
    const clubId = account.clubId;
    if (!clubId) return;

    const syncPending = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const queued = loadOfflineQueue(clubId);
      if (queued.length === 0) {
        setOfflineQueueCount(0);
        return;
      }
      setPendingSyncCount((c) => c + 1);
      try {
        const res = await flushOfflineQueue(clubId);
        setOfflineQueueCount(res.remainingCount);
        if (res.syncedCount > 0) {
          pushToast(
            `Back online — synced ${res.syncedCount} offline ${res.syncedCount === 1 ? "change" : "changes"} to Cloud Firestore.`,
            "emerald"
          );
          await loadOverview();
        }
      } finally {
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      void syncPending();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setRealtimeLive(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    if (typeof navigator === "undefined" || navigator.onLine) {
      void syncPending();
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [account.clubId, loadOverview, pushToast]);

  // Authoritative RTT-compensated server clock sync (on load + every 60s).
  useEffect(() => {
    return startClockSync();
  }, []);

  // Check current notification permission without auto-prompting + listen to SW push/focus messages
  useEffect(() => {
    let mounted = true;
    void getDevicePushStatus().then((st) => {
      if (mounted) {
        setNotifEnabled(st.permission === "granted" && st.subscribed);
      }
    });

    const handleFocusTable = (tableId: string | null) => {
      if (!tableId) return;
      const curr = dataRef.current;
      const target = curr?.tables.find((t) => t.id === tableId);
      if (target && target.status === "awaiting_payment" && target.activeSession) {
        openSettleForTable(target);
        return;
      }
      const el = document.getElementById(`table-card-${tableId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    const onSwMessage = (event: MessageEvent) => {
      const msgData = event.data as { type?: string; tableId?: string; payload?: { body?: string } } | null;
      if (!msgData?.type) return;
      if (msgData.type === "CUEPAY_PUSH_RECEIVED") {
        if (soundOnRef.current) playSubtleChime(true);
        if (msgData.payload?.body) {
          pushToastRef.current(msgData.payload.body, "rose");
        }
        void loadOverviewRef.current();
      } else if (msgData.type === "CUEPAY_FOCUS_TABLE") {
        handleFocusTable(msgData.tableId ?? null);
      }
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }

    // Handle deep link from OS notification click: /?checkoutTable=<tableId>
    const params = new URLSearchParams(window.location.search);
    const checkoutTable = params.get("checkoutTable");
    if (checkoutTable) {
      setTimeout(() => handleFocusTable(checkoutTable), 500);
    }

    return () => {
      mounted = false;
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, [openSettleForTable]);

  // Merge live Firestore session docs directly into React state (ZERO redundant /api/dashboard/overview re-reads)
  const mergeFirestoreSessions = useCallback(
    (docs: Array<Record<string, unknown>>) => {
      const current = dataRef.current;
      if (!current) return;

      const byTableOpen = new Map<string, Record<string, unknown>>();
      const todayKey = getNepalDateKey();
      const paidToday: Array<Record<string, unknown>> = [];

      for (const d of docs) {
        const st = String(d.status || "");
        const tableId = String(d.tableId || "");
        if ((st === "active" || st === "awaiting_payment") && tableId) {
          const existing = byTableOpen.get(tableId);
          const dStarted = typeof d.startedAtMs === "number" ? d.startedAtMs : Date.parse(String(d.startedAt || "")) || 0;
          const eStarted = existing
            ? typeof existing.startedAtMs === "number"
              ? existing.startedAtMs
              : Date.parse(String(existing.startedAt || "")) || 0
            : -1;
          if (!existing || dStarted >= eStarted) {
            byTableOpen.set(tableId, d);
          }
        } else if (st === "paid" && d.paidAt) {
          if (getNepalDateKey(String(d.paidAt)) === todayKey) {
            paidToday.push(d);
          }
        }
      }

      const newlyEndedTables: LiveTableCardData[] = [];
      const newlyStartedTables: LiveTableCardData[] = [];
      const tableById = new Map(current.tables.map((t) => [t.id, t]));

      const nextTables: LiveTableCardData[] = current.tables.map((t) => {
        if (inFlightTableIdsRef.current.has(t.id)) return t;

        const doc = byTableOpen.get(t.id);
        if (!doc) {
          if (t.status === "available" && t.activeSession === null) return t;
          return { ...t, status: "available" as const, activeSession: null };
        }

        const nextStatus = doc.status === "awaiting_payment" ? ("awaiting_payment" as const) : ("active" as const);
        const mode: TableMode = doc.mode === "pool" ? "pool" : t.mode === "pool" ? "pool" : "snooker";
        const billingType: TableBillingType =
          doc.billingType === "frame" || doc.billingType === "minute"
            ? doc.billingType
            : t.billingType || resolveTableBillingType(t);
        const sessionNumber = typeof doc.sessionNumber === "number" ? Math.max(1, doc.sessionNumber) : 1;
        const startedAt = String(doc.startedAt || new Date().toISOString());
        const startedAtMs =
          typeof doc.startedAtMs === "number" && Number.isFinite(doc.startedAtMs)
            ? doc.startedAtMs
            : new Date(startedAt).getTime();
        const ratePerMinutePaisa =
          typeof doc.ratePerMinutePaisa === "number" ? doc.ratePerMinutePaisa : t.effectiveRatePerMinutePaisa;
        const ratePerFramePaisa =
          typeof doc.ratePerFramePaisa === "number"
            ? doc.ratePerFramePaisa
            : t.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA;
        const framesPlayed = typeof doc.framesPlayed === "number" ? Math.max(1, doc.framesPlayed) : 1;
        const menuItems = Array.isArray(doc.menuItems)
          ? normalizeMenuItems(doc.menuItems as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>)
          : [];
        const menuSubtotalPaisa =
          typeof doc.menuSubtotalPaisa === "number"
            ? doc.menuSubtotalPaisa
            : calculateMenuSubtotalPaisa(menuItems);
        const durationSeconds =
          typeof doc.durationSeconds === "number"
            ? doc.durationSeconds
            : Math.max(0, Math.floor((getSyncedNow() - startedAtMs) / 1000));
        const computedPlayCostPaisa =
          billingType === "frame"
            ? calculatePoolFrameBill(ratePerFramePaisa, framesPlayed).totalPaisa
            : calculatePayAsYouGoBill({ ratePerMinutePaisa }, durationSeconds).totalPaisa;
        const playCostPaisa =
          typeof doc.playFeePaisa === "number" ? doc.playFeePaisa : computedPlayCostPaisa;
        const finalAmountPaisa =
          typeof doc.finalAmountPaisa === "number"
            ? doc.finalAmountPaisa
            : playCostPaisa + menuSubtotalPaisa;
        const endRequestedAt =
          doc.endRequestedAt === null || doc.endRequestedAt === undefined ? null : String(doc.endRequestedAt);
        const endedAt = doc.endedAt ? String(doc.endedAt) : null;
        const playerCount = typeof doc.playerCount === "number" ? doc.playerCount : 2;
        const id = String(doc.id || "");

        const sameMenu =
          t.activeSession &&
          t.activeSession.menuSubtotalPaisa === menuSubtotalPaisa &&
          t.activeSession.menuItems.length === menuItems.length &&
          t.activeSession.menuItems.every(
            (m, i) =>
              m.id === menuItems[i]?.id &&
              m.name === menuItems[i]?.name &&
              m.qty === menuItems[i]?.qty &&
              m.ratePaisa === menuItems[i]?.ratePaisa
          );

        if (
          t.status === nextStatus &&
          t.activeSession &&
          t.activeSession.id === id &&
          t.activeSession.status === nextStatus &&
          t.activeSession.mode === mode &&
          t.activeSession.billingType === billingType &&
          t.activeSession.framesPlayed === framesPlayed &&
          t.activeSession.playerCount === playerCount &&
          t.activeSession.startedAtMs === startedAtMs &&
          t.activeSession.endRequestedAt === endRequestedAt &&
          t.activeSession.endedAt === endedAt &&
          t.activeSession.durationSeconds === durationSeconds &&
          t.activeSession.currentAmountPaisa === finalAmountPaisa &&
          sameMenu
        ) {
          return t;
        }

        const updated: LiveTableCardData = {
          ...t,
          status: nextStatus,
          activeSession: {
            id,
            status: nextStatus,
            mode,
            billingType,
            sessionNumber,
            playerCount,
            ratePerMinutePaisa,
            ratePerFramePaisa,
            framesPlayed,
            menuItems,
            menuSubtotalPaisa,
            playCostPaisa,
            startedAt,
            startedAtMs,
            endRequestedAt,
            endedAt,
            durationSeconds,
            currentAmountPaisa: finalAmountPaisa,
            rawAmountPaisa: playCostPaisa,
          },
        };

        if (t.status !== "awaiting_payment" && nextStatus === "awaiting_payment") {
          newlyEndedTables.push(updated);
        }
        if (t.status === "available" && nextStatus === "active" && id && !seenStartedSessionIdsRef.current.has(id)) {
          newlyStartedTables.push(updated);
        }
        return updated;
      });

      let todayCashPaisa = 0;
      let todayEsewaPaisa = 0;
      let todayKhaltiPaisa = 0;
      let todayBankQrPaisa = 0;
      let todayQrPaisa = 0;
      let todayCreditPaisa = 0;

      paidToday.sort((a, b) => String(b.paidAt || "").localeCompare(String(a.paidAt || "")));

      const recentSettled: SettledBillRecord[] = paidToday.slice(0, 30).map((d) => {
        const amt = typeof d.finalAmountPaisa === "number" ? d.finalAmountPaisa : 0;
        const method = String(d.paymentMethod || "cash") as SettlementMethod;
        if (method === "cash") {
          todayCashPaisa += amt;
        } else if (method === "credit") {
          todayCreditPaisa += amt;
        } else if (method === "split") {
          const paidNow =
            typeof d.paidNowPaisa === "number" ? Math.max(0, Math.min(amt, d.paidNowPaisa)) : 0;
          const creditPart =
            typeof d.creditAmountPaisa === "number"
              ? Math.max(0, d.creditAmountPaisa)
              : Math.max(0, amt - paidNow);
          todayCreditPaisa += creditPart;
          const pnm = String(d.paidNowMethod || "cash");
          if (pnm === "cash") {
            todayCashPaisa += paidNow;
          } else {
            todayQrPaisa += paidNow;
            if (pnm === "esewa") todayEsewaPaisa += paidNow;
            else if (pnm === "khalti") todayKhaltiPaisa += paidNow;
            else todayBankQrPaisa += paidNow;
          }
        } else {
          todayQrPaisa += amt;
          if (method === "esewa") todayEsewaPaisa += amt;
          else if (method === "khalti") todayKhaltiPaisa += amt;
          else todayBankQrPaisa += amt;
        }
        const tableId = String(d.tableId || "");
        const matchedTable = tableById.get(tableId);
        const settledMenuItems = Array.isArray(d.menuItems)
          ? normalizeMenuItems(d.menuItems as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>)
          : [];
        const settledMenuSub =
          typeof d.menuSubtotalPaisa === "number"
            ? d.menuSubtotalPaisa
            : calculateMenuSubtotalPaisa(settledMenuItems);
        const settledPlayFee =
          typeof d.playFeePaisa === "number" ? d.playFeePaisa : Math.max(0, amt - settledMenuSub);
        return {
          id: String(d.id || ""),
          tableId,
          tableName: matchedTable?.name || "Table",
          tableNumber: matchedTable?.tableNumber ?? 0,
          mode: d.mode === "pool" ? "pool" : "snooker",
          billingType:
            d.billingType === "frame" || d.billingType === "minute"
              ? d.billingType
              : d.mode === "pool"
              ? "frame"
              : "minute",
          sessionNumber: typeof d.sessionNumber === "number" ? Math.max(1, d.sessionNumber) : 1,
          playerCount: typeof d.playerCount === "number" ? d.playerCount : 2,
          framesPlayed: typeof d.framesPlayed === "number" ? Math.max(1, d.framesPlayed) : 1,
          menuItems: settledMenuItems,
          menuSubtotalPaisa: settledMenuSub,
          playFeePaisa: settledPlayFee,
          startedAt: String(d.startedAt || ""),
          endedAt: String(d.endedAt || d.paidAt || ""),
          durationSeconds: typeof d.durationSeconds === "number" ? d.durationSeconds : 0,
          finalAmountPaisa: amt,
          paymentMethod: method,
          paidAt: String(d.paidAt || ""),
          settledByName: d.settledByName ? String(d.settledByName) : null,
        };
      });

      const nextSnap = recomputeSnapshotDerived(
        {
          ...current,
          stats: {
            ...current.stats,
            todayCashPaisa,
            todayQrPaisa,
            todayEsewaPaisa,
            todayKhaltiPaisa,
            todayBankQrPaisa,
            todayCreditPaisa,
            todayTotalPaisa: todayCashPaisa + todayQrPaisa,
            todaySettledCount: paidToday.length,
          },
          recentSettled,
        },
        nextTables
      );

      for (const startedTbl of newlyStartedTables) {
        const s = startedTbl.activeSession;
        if (!s) continue;
        seenStartedSessionIdsRef.current.add(s.id);
        const modeLabel = s.mode === "pool" ? "Pool" : "Snooker";
        const rateText =
          s.billingType === "frame"
            ? `NPR ${formatCompactNprAmount(s.ratePerFramePaisa)}/frame`
            : `NPR ${formatCompactNprAmount(s.ratePerMinutePaisa)}/min`;
        const startMsg = `${startedTbl.name} (${modeLabel}) started • ${rateText}`;
        if (soundOnRef.current) playSubtleChime(false);
        pushToast(startMsg, "emerald");
        void showLocalOsNotification({
          title: "CuePay — Game Started",
          body: startMsg,
          tag: `start-${startedTbl.id}-${Date.now()}`,
          tableId: startedTbl.id,
          url: `/?checkoutTable=${encodeURIComponent(startedTbl.id)}`,
          requireInteraction: true,
          vibrate: [250, 100, 250, 100, 250],
        });
      }

      const nextReqIds = new Set(nextSnap.endGameRequests.map((t) => t.id));
      for (const t of nextSnap.endGameRequests) {
        if (!prevEndReqIdsRef.current.has(t.id)) {
          const modeLabel = t.mode === "pool" ? "Pool" : "Snooker";
          const billText = formatNpr(t.activeSession?.currentAmountPaisa ?? 0);
          const alertBody = `${t.name} (${modeLabel}) requested to end game • Bill: ${billText}`;
          if (soundOnRef.current) playSubtleChime(true);
          pushToast(alertBody, "rose");
          void showLocalOsNotification({
            title: "CuePay — End Game Request",
            body: alertBody,
            tag: `end-${t.id}-${Date.now()}`,
            tableId: t.id,
            url: `/?checkoutTable=${encodeURIComponent(t.id)}`,
            requireInteraction: true,
            vibrate: [250, 100, 250, 100, 250],
          });
        }
      }
      prevEndReqIdsRef.current = nextReqIds;

      commitDashboardSnapshot(nextSnap);

      // Keep open checkout modal synced in-place if menu or frames changed externally
      if (settleModalRef.current && !settleModalRef.current.settledMethod) {
        const refreshedModalTable = nextTables.find((t) => t.id === settleModalRef.current?.table.id);
        if (refreshedModalTable?.activeSession) {
          setSettleModal((curr) =>
            curr && curr.table.id === refreshedModalTable.id && !curr.settledMethod
              ? { ...curr, table: refreshedModalTable }
              : curr
          );
        }
      }

      // NOTE: Never close an open modal here! Only open checkout if no modal is currently open.
      if (newlyEndedTables.length > 0 && !tvModeRef.current && !settleModalRef.current) {
        setSelectedQrMethod(pickDefaultQrMethod(current.config));
        setSettleModal({ table: newlyEndedTables[0], settledMethod: null });
      }
    },
    [commitDashboardSnapshot, pickDefaultQrMethod, pushToast]
  );

  // Refs for stable single-subscription effect
  const loadOverviewRef = useRef(loadOverview);
  loadOverviewRef.current = loadOverview;
  const mergeSessionsRef = useRef(mergeFirestoreSessions);
  mergeSessionsRef.current = mergeFirestoreSessions;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const closeAllOverlaysRef = useRef(closeAllOverlays);
  closeAllOverlaysRef.current = closeAllOverlays;
  const loadCreditCustomersRef = useRef(loadCreditCustomers);
  loadCreditCustomersRef.current = loadCreditCustomers;

  // Subscribes STRICTLY ONCE per clubId — never unsubscribes/resubscribes on UI state changes!
  useEffect(() => {
    const clubId = account.clubId;
    void loadOverviewRef.current();

    const firestoreActive = Boolean(clubId && isFirebaseConfigured());
    let unsubTables: (() => void) | null = null;
    let unsubSessions: (() => void) | null = null;
    let configRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    if (firestoreActive && clubId) {
      let firstTables = true;
      let firstSessions = true;

      unsubTables = subscribeClubTables(clubId, (tableDocs) => {
        setRealtimeLive(true);
        if (firstTables) {
          firstTables = false;
          return;
        }
        const curr = dataRef.current;
        if (!curr) return;
        const visibleDocs = tableDocs.filter((d) => d.isVisible !== false);
        const structureChanged =
          visibleDocs.length !== curr.tables.length ||
          visibleDocs.some((d) => {
            const existing = curr.tables.find((t) => t.id === String(d.id || ""));
            const docCustomRate =
              typeof d.customRatePerMinutePaisa === "number" ? d.customRatePerMinutePaisa : null;
            const docCustomFrameRate =
              typeof d.customRatePerFramePaisa === "number" ? d.customRatePerFramePaisa : null;
            const docMode: TableMode = d.mode === "pool" ? "pool" : "snooker";
            return (
              !existing ||
              (typeof d.name === "string" && d.name !== existing.name) ||
              docMode !== existing.mode ||
              docCustomRate !== existing.customRatePerMinutePaisa ||
              docCustomFrameRate !== existing.customRatePerFramePaisa
            );
          });
        if (structureChanged) {
          if (configRefreshTimer) clearTimeout(configRefreshTimer);
          configRefreshTimer = setTimeout(() => void loadOverviewRef.current(), 120);
        }
      });

      unsubSessions = subscribeClubSessions(clubId, (sessionDocs) => {
        setRealtimeLive(true);
        if (firstSessions) {
          firstSessions = false;
          return;
        }
        mergeSessionsRef.current(sessionDocs);
      });
    }

    const es = new EventSource("/api/dashboard/stream");
    es.addEventListener("connected", () => setRealtimeLive(true));
    es.addEventListener("account_locked", () => {
      es.close();
      closeAllOverlaysRef.current();
      onForceLockoutRef.current();
    });
    es.addEventListener("update", (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          type: string;
          tableId?: string;
          sessionId?: string;
          message?: string;
        };
        if (parsed.type === "table_started") {
          if (parsed.sessionId && seenStartedSessionIdsRef.current.has(parsed.sessionId)) {
            if (!firestoreActive) void loadOverviewRef.current();
            return;
          }
          if (parsed.sessionId) {
            seenStartedSessionIdsRef.current.add(parsed.sessionId);
          }
          if (soundOnRef.current) playSubtleChime(false);
          const startMsg = parsed.message || "A table just started!";
          pushToastRef.current(startMsg, "emerald");
          if (parsed.tableId) {
            void showLocalOsNotification({
              title: "CuePay — Game Started",
              body: startMsg,
              tag: `start-${parsed.tableId}-${Date.now()}`,
              tableId: parsed.tableId,
              url: `/?checkoutTable=${encodeURIComponent(parsed.tableId)}`,
              requireInteraction: true,
              vibrate: [250, 100, 250, 100, 250],
            });
          }
          if (!firestoreActive) void loadOverviewRef.current();
          return;
        } else if (parsed.type === "end_game_requested") {
          if (!firestoreActive) void loadOverviewRef.current();
          return;
        } else if (parsed.type === "end_game_dismissed") {
          pushToastRef.current(parsed.message || "End Game request dismissed.", "amber");
          if (!firestoreActive) void loadOverviewRef.current();
          return;
        } else if (parsed.type === "table_ended") {
          if (soundOnRef.current) playSubtleChime();
          pushToastRef.current(parsed.message || "Game ended — Ready for checkout!", "amber");
          if (!firestoreActive) void loadOverviewRef.current(parsed.tableId);
          return;
        } else if (parsed.type === "payment_settled") {
          pushToastRef.current(parsed.message || "Payment confirmed!", "emerald");
          if (!firestoreActive) void loadOverviewRef.current();
          return;
        } else if (parsed.type === "credit_updated") {
          void loadCreditCustomersRef.current();
          return;
        } else if (parsed.type === "vault_updated" || parsed.type === "table_updated") {
          void loadOverviewRef.current();
          return;
        }
      } catch {
        // ignore parse error
      }
      if (!firestoreActive) void loadOverviewRef.current();
    });
    es.onerror = () => {
      if (!firestoreActive) setRealtimeLive(false);
    };

    const fallbackPollId = firestoreActive ? null : setInterval(() => void loadOverviewRef.current(), 15_000);

    return () => {
      if (configRefreshTimer) clearTimeout(configRefreshTimer);
      if (fallbackPollId) clearInterval(fallbackPollId);
      unsubTables?.();
      unsubSessions?.();
      es.close();
    };
  }, [account.clubId]);

  /**
   * OPTIMISTIC START TABLE (~16ms instant visual response; queues locally if offline)
   */
  const handleStartFromManager = useCallback(
    async (table: LiveTableCardData) => {
      const prev = dataRef.current;
      if (!prev) return;

      const optimisticStartedAtMs = Math.round(getSyncedNow());
      const optimisticIso = new Date(optimisticStartedAtMs).toISOString();
      const tempSessionId = `opt_${table.id}_${optimisticStartedAtMs}`;
      const billingType = table.billingType || resolveTableBillingType(table);
      const isFrameBilling = billingType === "frame";
      const initialPlayCost = isFrameBilling
        ? table.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA
        : table.effectiveRatePerMinutePaisa;

      const nextTables = prev.tables.map((t) =>
        t.id === table.id
          ? {
              ...t,
              status: "active" as const,
              activeSession: {
                id: tempSessionId,
                status: "active" as const,
                mode: t.mode,
                billingType,
                sessionNumber: 1,
                playerCount: 2,
                ratePerMinutePaisa: t.effectiveRatePerMinutePaisa,
                ratePerFramePaisa: t.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA,
                framesPlayed: 1,
                menuItems: [],
                menuSubtotalPaisa: 0,
                playCostPaisa: initialPlayCost,
                startedAt: optimisticIso,
                startedAtMs: optimisticStartedAtMs,
                endRequestedAt: null,
                endedAt: null,
                durationSeconds: 0,
                currentAmountPaisa: initialPlayCost,
                rawAmountPaisa: initialPlayCost,
              },
            }
          : t
      );

      const optimisticSnap = recomputeSnapshotDerived(prev, nextTables);
      inFlightTableIdsRef.current.add(table.id);
      commitDashboardSnapshot(optimisticSnap);

      // Immediate foreground chime & toast on Start Game
      const startModeLabel = table.mode === "pool" ? "Pool" : "Snooker";
      const startRateLabel =
        billingType === "frame"
          ? `NPR ${formatCompactNprAmount(table.effectiveRatePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA)}/frame`
          : `NPR ${formatCompactNprAmount(table.effectiveRatePerMinutePaisa)}/min`;
      const startMsg = `${table.name} (${startModeLabel}) started • ${startRateLabel}`;
      if (soundOnRef.current) playSubtleChime(false);
      pushToast(startMsg, "emerald");
      void showLocalOsNotification({
        title: "CuePay — Game Started",
        body: startMsg,
        tag: `start-${table.id}-${Date.now()}`,
        tableId: table.id,
        url: `/?checkoutTable=${encodeURIComponent(table.id)}`,
        requireInteraction: true,
        vibrate: [250, 100, 250, 100, 250],
      });

      if (typeof navigator !== "undefined" && !navigator.onLine && account.clubId) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "start_session",
          tableId: table.id,
          tempSessionId,
          playerCount: 2,
        });
        setOfflineQueueCount(q.length);
        setIsOnline(false);
        inFlightTableIdsRef.current.delete(table.id);
        return;
      }

      setPendingSyncCount((c) => c + 1);

      try {
        const res = await fetch("/api/sessions/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tableId: table.id, playerCount: 2 }),
        });
        const json = await res.json();
        if (!res.ok) {
          commitDashboardSnapshot(prev);
          pushToast(json.error || "Could not start table", "rose");
          return;
        }
        if (json.session?.id) {
          seenStartedSessionIdsRef.current.add(String(json.session.id));
        }
        setData((curr) => {
          if (!curr) return curr;
          const reconciled = curr.tables.map((t) =>
            t.id === table.id && t.activeSession
              ? {
                  ...t,
                  activeSession: {
                    ...t.activeSession,
                    id: json.session.id,
                    mode:
                      json.session.mode === "pool" || json.session.mode === "snooker"
                        ? json.session.mode
                        : t.activeSession.mode,
                    billingType:
                      json.session.billingType === "frame" || json.session.billingType === "minute"
                        ? json.session.billingType
                        : t.activeSession.billingType,
                    sessionNumber:
                      typeof json.session.sessionNumber === "number"
                        ? json.session.sessionNumber
                        : t.activeSession.sessionNumber,
                    framesPlayed:
                      typeof json.session.framesPlayed === "number"
                        ? json.session.framesPlayed
                        : t.activeSession.framesPlayed,
                    ratePerMinutePaisa:
                      typeof json.session.ratePerMinutePaisa === "number"
                        ? json.session.ratePerMinutePaisa
                        : t.activeSession.ratePerMinutePaisa,
                    ratePerFramePaisa:
                      typeof json.session.ratePerFramePaisa === "number"
                        ? json.session.ratePerFramePaisa
                        : t.activeSession.ratePerFramePaisa,
                    startedAt: json.session.startedAt,
                    startedAtMs: json.session.startedAtMs ?? new Date(json.session.startedAt).getTime(),
                  },
                }
              : t
          );
          const next = recomputeSnapshotDerived(curr, reconciled);
          if (account.clubId) saveDashboardCache(account.clubId, next);
          return next;
        });
      } catch {
        // Network dropped mid-request: keep active table running offline & queue sync!
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "start_session",
            tableId: table.id,
            tempSessionId,
            playerCount: 2,
          });
          setOfflineQueueCount(q.length);
          pushToast("Offline — started locally on this device. Will sync when internet returns.", "amber");
        } else {
          commitDashboardSnapshot(prev);
          pushToast("Network error starting table", "rose");
        }
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [account.clubId, commitDashboardSnapshot, pushToast]
  );

  /**
   * OPTIMISTIC STOP TABLE / APPROVE END GAME (~16ms instant freeze & checkout modal)
   */
  const handleApproveEndGame = useCallback(
    async (table: LiveTableCardData) => {
      const prev = dataRef.current;
      if (!prev || !table.activeSession) return;

      const sessionId = table.activeSession.id;
      const nowMs = Math.round(getSyncedNow());
      const elapsedSec = Math.max(0, Math.floor((nowMs - table.activeSession.startedAtMs) / 1000));
      const isFrameBilling = table.activeSession.billingType === "frame";
      const playCostPaisa = isFrameBilling
        ? calculatePoolFrameBill(table.activeSession.ratePerFramePaisa, table.activeSession.framesPlayed)
            .totalPaisa
        : calculatePayAsYouGoBill({ ratePerMinutePaisa: table.activeSession.ratePerMinutePaisa }, elapsedSec)
            .totalPaisa;
      const menuSubtotalPaisa = calculateMenuSubtotalPaisa(table.activeSession.menuItems);
      const grandTotalPaisa = playCostPaisa + menuSubtotalPaisa;

      const updatedTable: LiveTableCardData = {
        ...table,
        status: "awaiting_payment",
        activeSession: {
          ...table.activeSession,
          status: "awaiting_payment",
          endRequestedAt: null,
          endedAt: new Date(nowMs).toISOString(),
          durationSeconds: elapsedSec,
          playCostPaisa,
          menuSubtotalPaisa,
          currentAmountPaisa: grandTotalPaisa,
          rawAmountPaisa: playCostPaisa,
        },
      };

      const nextTables = prev.tables.map((t) => (t.id === table.id ? updatedTable : t));
      inFlightTableIdsRef.current.add(table.id);
      setEndTarget(null);
      commitDashboardSnapshot(recomputeSnapshotDerived(prev, nextTables));
      if (!tvModeRef.current) {
        openSettleForTable(updatedTable);
      }

      if (
        ((typeof navigator !== "undefined" && !navigator.onLine) || sessionId.startsWith("opt_")) &&
        account.clubId
      ) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "end_session",
          tableId: table.id,
          sessionId,
        });
        setOfflineQueueCount(q.length);
        setIsOnline(false);
        inFlightTableIdsRef.current.delete(table.id);
        return;
      }

      setPendingSyncCount((c) => c + 1);

      try {
        const res = await fetch(`/api/sessions/${sessionId}/end`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "approve" }),
        });
        const json = await res.json();
        if (!res.ok) {
          commitDashboardSnapshot(prev);
          setSettleModal(null);
          pushToast(json.error || "Could not approve end game", "rose");
          return;
        }
        if (json.session) {
          const exactDuration = json.session.durationSeconds ?? elapsedSec;
          const exactPlayFee =
            typeof json.session.playFeePaisa === "number" ? json.session.playFeePaisa : playCostPaisa;
          const exactMenuSub =
            typeof json.session.menuSubtotalPaisa === "number"
              ? json.session.menuSubtotalPaisa
              : menuSubtotalPaisa;
          const exactAmount = json.session.finalAmountPaisa ?? exactPlayFee + exactMenuSub;
          setData((curr) => {
            if (!curr) return curr;
            const reconciled = curr.tables.map((t) =>
              t.id === table.id && t.activeSession
                ? {
                    ...t,
                    status: "awaiting_payment" as const,
                    activeSession: {
                      ...t.activeSession,
                      status: "awaiting_payment" as const,
                      endRequestedAt: null,
                      endedAt: json.session.endedAt,
                      durationSeconds: exactDuration,
                      playCostPaisa: exactPlayFee,
                      menuSubtotalPaisa: exactMenuSub,
                      currentAmountPaisa: exactAmount,
                    },
                  }
                : t
            );
            const next = recomputeSnapshotDerived(curr, reconciled);
            if (account.clubId) saveDashboardCache(account.clubId, next);
            return next;
          });
          // Update displayed amount in-place WITHOUT closing or flickering the modal
          setSettleModal((curr) =>
            curr && curr.table.id === table.id && curr.table.activeSession
              ? {
                  ...curr,
                  table: {
                    ...curr.table,
                    activeSession: {
                      ...curr.table.activeSession,
                      endedAt: json.session.endedAt ?? curr.table.activeSession.endedAt,
                      durationSeconds: exactDuration,
                      playCostPaisa: exactPlayFee,
                      menuSubtotalPaisa: exactMenuSub,
                      currentAmountPaisa: exactAmount,
                    },
                  },
                }
              : curr
          );
        }
      } catch {
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "end_session",
            tableId: table.id,
            sessionId,
          });
          setOfflineQueueCount(q.length);
          pushToast("Offline — checkout saved on this device until internet returns.", "amber");
        } else {
          commitDashboardSnapshot(prev);
          setSettleModal(null);
          pushToast("Network error ending game", "rose");
        }
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [account.clubId, commitDashboardSnapshot, openSettleForTable, pushToast]
  );

  /**
   * OPTIMISTIC DISMISS END-GAME REQUEST (~16ms)
   */
  const handleDismissEndRequest = useCallback(
    async (table: LiveTableCardData) => {
      const prev = dataRef.current;
      if (!prev || !table.activeSession) return;

      const sessionId = table.activeSession.id;
      const nextTables = prev.tables.map((t) =>
        t.id === table.id && t.activeSession
          ? {
              ...t,
              activeSession: {
                ...t.activeSession,
                endRequestedAt: null,
              },
            }
          : t
      );

      inFlightTableIdsRef.current.add(table.id);
      setData(recomputeSnapshotDerived(prev, nextTables));
      setPendingSyncCount((c) => c + 1);

      try {
        const res = await fetch(`/api/sessions/${sessionId}/end`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reject" }),
        });
        const json = await res.json();
        if (!res.ok) {
          setData(prev);
          pushToast(json.error || "Could not dismiss end game request", "rose");
        }
      } catch {
        setData(prev);
        pushToast("Network error dismissing request", "rose");
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [pushToast]
  );

  /**
   * OPTIMISTIC CONFIRM PAYMENT / MARK PAID (~16ms instant reset to Available;
   * modal transitions smoothly to "Payment Confirmed" and waits for manual × / Done close)
   */
  const handleSettle = useCallback(
    async (
      method: SettlementMethod,
      creditPayload?: {
        isSplit?: boolean;
        paidNowPaisa?: number;
        paidNowMethod?: PaidNowMethod;
        creditCustomerId?: string;
        newCustomerName?: string;
        newCustomerPhone?: string | null;
        creditAuthorizedBy?: string | null;
        creditNote?: string | null;
      }
    ) => {
      const prev = dataRef.current;
      const modalSnap = settleModalRef.current;
      const target = modalSnap?.table;
      if (!prev || !target?.activeSession || modalSnap?.settledMethod) return;

      const sessionId = target.activeSession.id;
      const amountPaisa = target.activeSession.currentAmountPaisa;
      const isCash = method === "cash";
      const isCredit = method === "credit";
      const isSplit = method === "split";
      const usesCreditFlow = isCredit || isSplit;
      const paidAtIso = new Date(getSyncedNow()).toISOString();

      const paidNowPaisa = isSplit
        ? Math.max(0, Math.min(amountPaisa, Math.round(creditPayload?.paidNowPaisa ?? 0)))
        : isCredit
        ? 0
        : amountPaisa;
      const paidNowMethod: PaidNowMethod | null = isSplit
        ? creditPayload?.paidNowMethod ?? "cash"
        : null;
      const creditAmountPaisa = isSplit
        ? Math.max(0, amountPaisa - paidNowPaisa)
        : isCredit
        ? amountPaisa
        : 0;

      if (usesCreditFlow) {
        setCheckoutCreditBusy(true);
        setCheckoutCreditError(null);
      }

      const nextTables = prev.tables.map((t) =>
        t.id === target.id
          ? {
              ...t,
              status: "available" as const,
              activeSession: null,
            }
          : t
      );

      const optimisticSettledRecord: SettledBillRecord = {
        id: sessionId,
        tableId: target.id,
        tableName: target.name,
        tableNumber: target.tableNumber,
        mode: target.activeSession.mode,
        billingType: target.activeSession.billingType,
        sessionNumber: target.activeSession.sessionNumber,
        playerCount: target.activeSession.playerCount,
        framesPlayed: target.activeSession.framesPlayed,
        menuItems: target.activeSession.menuItems,
        menuSubtotalPaisa: target.activeSession.menuSubtotalPaisa,
        playFeePaisa: target.activeSession.playCostPaisa,
        startedAt: target.activeSession.startedAt,
        endedAt: target.activeSession.endedAt || paidAtIso,
        durationSeconds: target.activeSession.durationSeconds,
        finalAmountPaisa: amountPaisa,
        paymentMethod: method,
        paidNowPaisa,
        paidNowMethod,
        creditAmountPaisa,
        paidAt: paidAtIso,
        settledByName: account.fullName || account.email || "Manager",
      };

      const addCashPaisa = isCash
        ? amountPaisa
        : isSplit && paidNowMethod === "cash"
        ? paidNowPaisa
        : 0;
      const addQrPaisa =
        !isCash && !isCredit && !isSplit
          ? amountPaisa
          : isSplit && paidNowMethod && paidNowMethod !== "cash"
          ? paidNowPaisa
          : 0;
      const addEsewaPaisa =
        method === "esewa" ? amountPaisa : isSplit && paidNowMethod === "esewa" ? paidNowPaisa : 0;
      const addKhaltiPaisa =
        method === "khalti" ? amountPaisa : isSplit && paidNowMethod === "khalti" ? paidNowPaisa : 0;
      const addBankQrPaisa =
        method === "bank_qr" || method === "qr"
          ? amountPaisa
          : isSplit && paidNowMethod === "bank_qr"
          ? paidNowPaisa
          : 0;

      const optimisticSnap = recomputeSnapshotDerived(prev, nextTables);
      optimisticSnap.stats = {
        ...optimisticSnap.stats,
        todayTotalPaisa: optimisticSnap.stats.todayTotalPaisa + addCashPaisa + addQrPaisa,
        todaySettledCount: optimisticSnap.stats.todaySettledCount + 1,
        todayCashPaisa: optimisticSnap.stats.todayCashPaisa + addCashPaisa,
        todayQrPaisa: optimisticSnap.stats.todayQrPaisa + addQrPaisa,
        todayEsewaPaisa: optimisticSnap.stats.todayEsewaPaisa + addEsewaPaisa,
        todayKhaltiPaisa: optimisticSnap.stats.todayKhaltiPaisa + addKhaltiPaisa,
        todayBankQrPaisa: optimisticSnap.stats.todayBankQrPaisa + addBankQrPaisa,
        todayCreditPaisa: (optimisticSnap.stats.todayCreditPaisa ?? 0) + creditAmountPaisa,
      };
      optimisticSnap.recentSettled = [optimisticSettledRecord, ...prev.recentSettled].slice(0, 30);

      inFlightTableIdsRef.current.add(target.id);
      if (!usesCreditFlow) {
        commitDashboardSnapshot(optimisticSnap);
        setSettleModal({
          table: target,
          settledMethod: method,
          settledCreditCustomer: null,
          settledSplitSummary: null,
        });
      }

      const requestBody = {
        method,
        ...(isSplit ? { paidNowPaisa, paidNowMethod: paidNowMethod ?? "cash" } : {}),
        ...(creditPayload?.creditCustomerId ? { creditCustomerId: creditPayload.creditCustomerId } : {}),
        ...(creditPayload?.newCustomerName ? { newCustomerName: creditPayload.newCustomerName } : {}),
        ...(creditPayload?.newCustomerPhone !== undefined
          ? { newCustomerPhone: creditPayload.newCustomerPhone }
          : {}),
        ...(creditPayload?.creditAuthorizedBy !== undefined
          ? { creditAuthorizedBy: creditPayload.creditAuthorizedBy }
          : {}),
        ...(creditPayload?.creditNote !== undefined ? { creditNote: creditPayload.creditNote } : {}),
      };

      if (
        ((typeof navigator !== "undefined" && !navigator.onLine) || sessionId.startsWith("opt_")) &&
        account.clubId
      ) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "settle_session",
          tableId: target.id,
          sessionId,
          ...requestBody,
        });
        setOfflineQueueCount(q.length);
        setIsOnline(false);
        if (usesCreditFlow) {
          commitDashboardSnapshot(optimisticSnap);
          setCheckoutTab("full");
          setCheckoutCreditBusy(false);
          setSettleModal({
            table: target,
            settledMethod: method,
            settledCreditCustomer: {
              id: creditPayload?.creditCustomerId || "",
              name: creditPayload?.newCustomerName || "Customer",
            },
            settledSplitSummary: isSplit
              ? {
                  totalBillPaisa: amountPaisa,
                  paidNowPaisa,
                  paidNowMethod: paidNowMethod ?? "cash",
                  creditAmountPaisa,
                }
              : null,
          });
        }
        inFlightTableIdsRef.current.delete(target.id);
        return;
      }

      setPendingSyncCount((c) => c + 1);

      try {
        const res = await fetch(`/api/sessions/${sessionId}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });
        const json = await res.json();
        if (!res.ok) {
          if (usesCreditFlow) {
            setCheckoutCreditError(json.error || "Could not save to Credit / Khata");
          } else {
            commitDashboardSnapshot(prev);
            setSettleModal({
              table: target,
              settledMethod: null,
              settledCreditCustomer: null,
              settledSplitSummary: null,
            });
          }
          pushToast(json.error || "Could not confirm payment", "rose");
          return;
        }
        if (usesCreditFlow) {
          const savedCustomer = json.creditCustomer as CreditCustomer | undefined;
          commitDashboardSnapshot(optimisticSnap);
          setCheckoutTab("full");
          setSettleModal({
            table: target,
            settledMethod: method,
            settledCreditCustomer: savedCustomer
              ? { id: savedCustomer.id, name: savedCustomer.name }
              : null,
            settledSplitSummary: isSplit
              ? {
                  totalBillPaisa: amountPaisa,
                  paidNowPaisa,
                  paidNowMethod: paidNowMethod ?? "cash",
                  creditAmountPaisa,
                }
              : null,
          });
          void loadCreditCustomers();
        }
        if (!isFirebaseConfigured()) {
          void loadOverview();
        }
      } catch {
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "settle_session",
            tableId: target.id,
            sessionId,
            ...requestBody,
          });
          setOfflineQueueCount(q.length);
          if (usesCreditFlow) {
            commitDashboardSnapshot(optimisticSnap);
            setCheckoutTab("full");
            setSettleModal({
              table: target,
              settledMethod: method,
              settledCreditCustomer: {
                id: creditPayload?.creditCustomerId || "",
                name: creditPayload?.newCustomerName || "Customer",
              },
              settledSplitSummary: isSplit
                ? {
                    totalBillPaisa: amountPaisa,
                    paidNowPaisa,
                    paidNowMethod: paidNowMethod ?? "cash",
                    creditAmountPaisa,
                  }
                : null,
            });
          }
          pushToast("Offline — payment saved on this device until internet returns.", "amber");
        } else {
          if (usesCreditFlow) {
            setCheckoutCreditError("Network error saving to Credit / Khata");
          } else {
            commitDashboardSnapshot(prev);
            setSettleModal({
              table: target,
              settledMethod: null,
              settledCreditCustomer: null,
              settledSplitSummary: null,
            });
          }
          pushToast("Network error settling payment", "rose");
        }
      } finally {
        if (usesCreditFlow) setCheckoutCreditBusy(false);
        inFlightTableIdsRef.current.delete(target.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [
      account.clubId,
      account.email,
      account.fullName,
      commitDashboardSnapshot,
      loadCreditCustomers,
      loadOverview,
      pushToast,
    ]
  );

  /**
   * OPTIMISTIC PLAYER COUNT ADJUSTMENT (~16ms)
   */
  const handleAdjustPlayers = useCallback(
    async (table: LiveTableCardData, delta: number) => {
      const prev = dataRef.current;
      if (!prev || !table.activeSession) return;
      const next = Math.min(20, Math.max(1, table.activeSession.playerCount + delta));
      if (next === table.activeSession.playerCount) return;

      const sessionId = table.activeSession.id;
      const nextTables = prev.tables.map((t) =>
        t.id === table.id && t.activeSession
          ? { ...t, activeSession: { ...t.activeSession, playerCount: next } }
          : t
      );
      inFlightTableIdsRef.current.add(table.id);
      commitDashboardSnapshot(recomputeSnapshotDerived(prev, nextTables));

      if (
        ((typeof navigator !== "undefined" && !navigator.onLine) || sessionId.startsWith("opt_")) &&
        account.clubId
      ) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "update_players",
          tableId: table.id,
          sessionId,
          playerCount: next,
        });
        setOfflineQueueCount(q.length);
        inFlightTableIdsRef.current.delete(table.id);
        return;
      }

      try {
        const res = await fetch(`/api/sessions/${sessionId}/players`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ playerCount: next }),
        });
        if (!res.ok) {
          commitDashboardSnapshot(prev);
          pushToast("Could not update player count", "rose");
        }
      } catch {
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "update_players",
            tableId: table.id,
            sessionId,
            playerCount: next,
          });
          setOfflineQueueCount(q.length);
        } else {
          commitDashboardSnapshot(prev);
          pushToast("Network error updating players", "rose");
        }
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
      }
    },
    [account.clubId, commitDashboardSnapshot, pushToast]
  );

  /**
   * OPTIMISTIC POOL FRAME COUNTER ADJUSTMENT (+1 Frame / -1 on card & checkout screen)
   */
  const handleAdjustFrames = useCallback(
    async (table: LiveTableCardData, delta: number) => {
      const prev = dataRef.current;
      if (!prev || !table.activeSession) return;
      const nextFrames = Math.min(999, Math.max(1, table.activeSession.framesPlayed + delta));
      if (nextFrames === table.activeSession.framesPlayed) return;

      const sessionId = table.activeSession.id;
      const playCostPaisa = calculatePoolFrameBill(
        table.activeSession.ratePerFramePaisa,
        nextFrames
      ).totalPaisa;
      const menuSubtotalPaisa = table.activeSession.menuSubtotalPaisa;
      const grandTotalPaisa = playCostPaisa + menuSubtotalPaisa;

      const patchSession = (sess: NonNullable<LiveTableCardData["activeSession"]>) => ({
        ...sess,
        framesPlayed: nextFrames,
        playCostPaisa,
        currentAmountPaisa: grandTotalPaisa,
        rawAmountPaisa: playCostPaisa,
      });

      const nextTables = prev.tables.map((t) =>
        t.id === table.id && t.activeSession
          ? { ...t, activeSession: patchSession(t.activeSession) }
          : t
      );

      inFlightTableIdsRef.current.add(table.id);
      commitDashboardSnapshot(recomputeSnapshotDerived(prev, nextTables));
      setSettleModal((curr) =>
        curr && curr.table.id === table.id && curr.table.activeSession && !curr.settledMethod
          ? {
              ...curr,
              table: {
                ...curr.table,
                activeSession: patchSession(curr.table.activeSession),
              },
            }
          : curr
      );

      if (
        ((typeof navigator !== "undefined" && !navigator.onLine) || sessionId.startsWith("opt_")) &&
        account.clubId
      ) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "update_frames",
          tableId: table.id,
          sessionId,
          framesPlayed: nextFrames,
        });
        setOfflineQueueCount(q.length);
        setIsOnline(false);
        inFlightTableIdsRef.current.delete(table.id);
        return;
      }

      setPendingSyncCount((c) => c + 1);
      try {
        const res = await fetch(`/api/sessions/${sessionId}/frames`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ framesPlayed: nextFrames }),
        });
        if (!res.ok) {
          commitDashboardSnapshot(prev);
          pushToast("Could not update Pool frames", "rose");
        }
      } catch {
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "update_frames",
            tableId: table.id,
            sessionId,
            framesPlayed: nextFrames,
          });
          setOfflineQueueCount(q.length);
        } else {
          commitDashboardSnapshot(prev);
          pushToast("Network error updating frames", "rose");
        }
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [account.clubId, commitDashboardSnapshot, pushToast]
  );

  /**
   * OPTIMISTIC MENU BILLING UPDATE (Food, Drinks & Snacks saved immediately to session + Firestore/Offline Queue)
   */
  const handleSaveMenuItems = useCallback(
    async (table: LiveTableCardData, nextItems: MenuBillItem[]) => {
      const prev = dataRef.current;
      if (!prev || !table.activeSession) return;

      const sessionId = table.activeSession.id;
      const menuSubtotalPaisa = calculateMenuSubtotalPaisa(nextItems);

      const patchSession = (sess: NonNullable<LiveTableCardData["activeSession"]>) => {
        const elapsedSec =
          sess.status === "awaiting_payment"
            ? sess.durationSeconds
            : Math.max(0, Math.floor((getSyncedNow() - sess.startedAtMs) / 1000));
        const playCostPaisa =
          sess.status === "awaiting_payment"
            ? sess.playCostPaisa
            : sess.billingType === "frame"
            ? calculatePoolFrameBill(sess.ratePerFramePaisa, sess.framesPlayed).totalPaisa
            : calculatePayAsYouGoBill({ ratePerMinutePaisa: sess.ratePerMinutePaisa }, elapsedSec)
                .totalPaisa;
        return {
          ...sess,
          menuItems: nextItems,
          menuSubtotalPaisa,
          playCostPaisa,
          currentAmountPaisa: playCostPaisa + menuSubtotalPaisa,
        };
      };

      const nextTables = prev.tables.map((t) =>
        t.id === table.id && t.activeSession
          ? { ...t, activeSession: patchSession(t.activeSession) }
          : t
      );

      inFlightTableIdsRef.current.add(table.id);
      commitDashboardSnapshot(recomputeSnapshotDerived(prev, nextTables));
      setSettleModal((curr) =>
        curr && curr.table.id === table.id && curr.table.activeSession && !curr.settledMethod
          ? {
              ...curr,
              table: {
                ...curr.table,
                activeSession: patchSession(curr.table.activeSession),
              },
            }
          : curr
      );

      if (
        ((typeof navigator !== "undefined" && !navigator.onLine) || sessionId.startsWith("opt_")) &&
        account.clubId
      ) {
        const q = enqueueOfflineMutation(account.clubId, {
          type: "update_menu",
          tableId: table.id,
          sessionId,
          items: nextItems,
        });
        setOfflineQueueCount(q.length);
        setIsOnline(false);
        inFlightTableIdsRef.current.delete(table.id);
        return;
      }

      setPendingSyncCount((c) => c + 1);
      try {
        const res = await fetch(`/api/sessions/${sessionId}/menu`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: nextItems.map((item) => ({
              id: item.id,
              name: item.name,
              qty: item.qty,
              ratePaisa: item.ratePaisa,
            })),
          }),
        });
        if (!res.ok) {
          commitDashboardSnapshot(prev);
          pushToast("Could not save menu items", "rose");
        }
      } catch {
        setIsOnline(false);
        if (account.clubId) {
          const q = enqueueOfflineMutation(account.clubId, {
            type: "update_menu",
            tableId: table.id,
            sessionId,
            items: nextItems,
          });
          setOfflineQueueCount(q.length);
        } else {
          commitDashboardSnapshot(prev);
          pushToast("Network error saving menu items", "rose");
        }
      } finally {
        inFlightTableIdsRef.current.delete(table.id);
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [account.clubId, commitDashboardSnapshot, pushToast]
  );

  const handleOpenMenuModal = useCallback((table: LiveTableCardData) => {
    setMenuModalTableId(table.id);
  }, []);

  const showTableQr = useCallback(async (table: LiveTableCardData) => {
    if (table.customQrImage) {
      setQrModalTable({ table, imgUrl: table.customQrImage });
      return;
    }
    const dataUrl = await QRCode.toDataURL(table.qrFullUrl, { width: 360, margin: 2 });
    setQrModalTable({ table, imgUrl: dataUrl });
  }, []);

  const handleOpenEndModal = useCallback((table: LiveTableCardData) => {
    setEndTarget(table);
  }, []);

  const handleOpenPaymentSetup = useCallback(() => {
    setQuickQrMethod(null);
    setSettleModal(null);
    setMobileSidebarOpen(true);
    if (typeof window !== "undefined" && window.innerWidth >= 1024) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  const handleOpenCustomerKhata = useCallback((customerId: string) => {
    setMobileSidebarOpen(false);
    setCreditDrawerCustomerId(customerId);
    setCreditDrawerOpen(true);
  }, []);

  const handleOpenAllKhata = useCallback(() => {
    setMobileSidebarOpen(false);
    setCreditDrawerCustomerId(null);
    setCreditDrawerOpen(true);
  }, []);

  // Apply confirmed House Setup saves immediately to ManagerBoard state (zero refresh latency)
  const handleConfigSnapshot = useCallback(
    (nextConfig: HouseConfig, nextTables: LiveTableCardData[]) => {
      setData((curr) => {
        if (!curr) return curr;
        const next = recomputeSnapshotDerived(
          {
            ...curr,
            config: nextConfig,
          },
          nextTables
        );
        if (account.clubId) saveDashboardCache(account.clubId, next);
        return next;
      });
    },
    [account.clubId]
  );

  // Immediately patch uploaded/removed Payment QR in ManagerBoard state (~16ms, zero re-fetch)
  const handleQrPatch = useCallback(
    (slotKey: "esewaQrImage" | "khaltiQrImage" | "bankQrImage", value: string | null) => {
      setData((curr) =>
        curr
          ? {
              ...curr,
              config: {
                ...curr.config,
                [slotKey]: value,
              },
            }
          : curr
      );
    },
    []
  );

  // Direct On-Card Table Config Save (Name, Snooker/Pool mode, Rate/min or Rate/frame including 0)
  const handleUpdateTableConfig = useCallback(
    async (patch: TableCardConfigPatch) => {
      setPendingSyncCount((c) => c + 1);
      try {
        const res = await fetch("/api/vault/table", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const json = await res.json();
        if (!res.ok) {
          pushToast(json.error || "Could not update table settings.", "rose");
          return;
        }
        if (json.config && json.tables) {
          handleConfigSnapshot(json.config, json.tables);
        }
        pushToast("Table settings saved!", "emerald");
      } catch {
        pushToast("Network error saving table settings.", "rose");
      } finally {
        setPendingSyncCount((c) => Math.max(0, c - 1));
      }
    },
    [handleConfigSnapshot, pushToast]
  );

  const handleEnableHeaderNotifications = useCallback(async () => {
    setNotifBusy(true);
    try {
      const res = await enableDevicePushNotifications();
      setNotifEnabled(res.permission === "granted" && res.subscribed);
      pushToast(res.message, res.ok ? "emerald" : "amber");
    } finally {
      setNotifBusy(false);
    }
  }, [pushToast]);

  const handleTestNotification = useCallback(async () => {
    setTestingPush(true);
    try {
      const res = await triggerTestNotificationAndSound();
      pushToast(res.message, res.ok ? "emerald" : "amber");
    } finally {
      setTestingPush(false);
    }
  }, [pushToast]);

  const handleSignOut = useCallback(async () => {
    clearVerifiedAccountCache(account.clubId);
    await fetch("/api/accounts/logout", { method: "POST" }).catch(() => undefined);
    onLockedRef.current();
  }, [account.clubId]);

  const selectedModeMeta = useMemo(
    () => PAYMENT_QR_MODES.find((m) => m.method === selectedQrMethod) || PAYMENT_QR_MODES[0],
    [selectedQrMethod]
  );

  const menuModalTable = useMemo(
    () => (menuModalTableId && data ? data.tables.find((t) => t.id === menuModalTableId) ?? null : null),
    [data, menuModalTableId]
  );

  if (loading || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-10 w-10 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  const selectedQrHasImage = Boolean(data.config[selectedModeMeta.configKey]);
  const snookerCount = data.tables.filter((t) => t.mode !== "pool").length;
  const poolCount = data.tables.filter((t) => t.mode === "pool").length;
  const visibleTables =
    modeFilter === "all"
      ? data.tables
      : data.tables.filter((t) => (modeFilter === "pool" ? t.mode === "pool" : t.mode !== "pool"));

  const trialStatusText =
    account.subscriptionTier === "trial"
      ? `Free Trial — ${account.daysRemaining} ${account.daysRemaining === 1 ? "day" : "days"} left`
      : account.subscriptionExpiresAt
      ? `Paid Plan — ${account.daysRemaining} ${account.daysRemaining === 1 ? "day" : "days"} left`
      : null;

  return (
    <div className="min-h-screen flex flex-col overflow-x-hidden">
      {/* Real-time Notification Toast Stack */}
      <div className="fixed top-20 right-3 left-3 sm:left-auto sm:right-4 z-50 flex flex-col gap-2 sm:max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-semibold shadow-lg ${
              t.tone === "emerald"
                ? "border-emerald-500/50 bg-slate-900 text-emerald-300"
                : t.tone === "amber"
                ? "border-amber-500/50 bg-slate-900 text-amber-300"
                : "border-rose-500/50 bg-slate-900 text-rose-300"
            }`}
          >
            <Bell className="h-4 w-4 shrink-0" />
            <span>{t.text}</span>
          </div>
        ))}
      </div>

      {/* Top Navigation Bar (Clean, Compact, Plain-Language) */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/95">
        <div className="mx-auto flex min-h-16 max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 sm:px-6 lg:px-8 py-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Mobile collapsible Left Panel toggle */}
            {!tvMode && (
              <Button
                size="icon"
                variant="secondary"
                className="lg:hidden h-9 w-9 shrink-0"
                onClick={() => setMobileSidebarOpen(true)}
                title="Open House Setup, Payment QRs & Credit Summary"
                aria-label="Open House Setup panel"
              >
                <PanelLeft className="h-4 w-4 text-emerald-400" />
              </Button>
            )}

            <BrandLogo href="/" subtitle={data.config.clubName || "Snooker & Pool House"} />

            {!isOnline ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200"
                title="Offline — unsynced bills stay only on this device until internet returns"
              >
                <WifiOff className="h-3 w-3 shrink-0" />
                <span>Offline</span>
              </span>
            ) : (
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  pendingSyncCount > 0 || offlineQueueCount > 0
                    ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                    : realtimeLive
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-slate-800 text-slate-400 border border-slate-700"
                }`}
              >
                <Radio className={`h-3 w-3 ${realtimeLive || pendingSyncCount > 0 ? "animate-pulse" : ""}`} />
                {pendingSyncCount > 0 || offlineQueueCount > 0
                  ? "Syncing..."
                  : realtimeLive
                  ? "Live Sync"
                  : "Connected"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Install CuePay PWA button (shown when browser supports installation) */}
            <InstallCuePayButton />

            {/* Credit / Khata Button with Due Count Badge */}
            {!tvMode && (
              <Button
                size="sm"
                variant="secondary"
                className="border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                onClick={handleOpenAllKhata}
                title="Open Customer Credit / Khata Directory"
              >
                <BookOpen className="h-4 w-4 text-amber-300" />
                <span>Credit / Khata</span>
                {creditSummary.customersWithDueCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 tabular-nums">
                    {creditSummary.customersWithDueCount} due
                  </span>
                )}
              </Button>
            )}

            {/* Expense Tracker & P&L Button */}
            {!tvMode && (
              <Button
                size="sm"
                variant="secondary"
                className="border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                onClick={() => setExpenseDrawerOpen(true)}
                title="Open Expense Tracker & Profit/Loss Manager"
              >
                <Calculator className="h-4 w-4 text-emerald-400" />
                <span className="hidden sm:inline">Expense Tracker &amp; P&amp;L</span>
                <span className="sm:hidden">P&amp;L</span>
              </Button>
            )}

            {/* Alerts Button (Push Notifications & Sound) */}
            {!tvMode && (
              <Button
                size="sm"
                variant={notifEnabled ? "ghost" : "secondary"}
                onClick={() => setAlertsModalOpen(true)}
                className={
                  notifEnabled
                    ? "text-emerald-300"
                    : "border-sky-500/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                }
                title="Push Notifications, Alerts & Sound"
              >
                {notifEnabled ? (
                  <BellRing className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Bell className="h-4 w-4 text-sky-300" />
                )}
                <span>Alerts</span>
              </Button>
            )}

            {/* Password / Account Button */}
            {tvMode ? (
              <Button size="sm" variant="default" onClick={() => setTvMode(false)}>
                <Monitor className="h-4 w-4" /> Exit TV
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setAccountModalOpen(true)}
                title="Change Password, Theme, Settled History & Sign Out"
              >
                <KeyRound className="h-4 w-4 text-slate-300" />
                <span className="hidden sm:inline">Password / Account</span>
                <span className="sm:hidden">Account</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Collapsible Left Sidebar Drawer */}
      {mobileSidebarOpen && !tvMode && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-slate-950/75"
          role="dialog"
          aria-modal="true"
        >
          <aside className="relative z-10 flex h-full w-full max-w-sm flex-col border-r border-slate-800 bg-slate-900 p-4 overflow-y-auto shadow-xl">
            <ClubSidebarPanel
              config={data.config}
              creditCustomers={creditCustomers}
              onConfigSnapshot={handleConfigSnapshot}
              onQrPatch={handleQrPatch}
              onShowQuickQr={(m) => {
                setMobileSidebarOpen(false);
                setQuickQrMethod(m);
              }}
              onOpenCustomerKhata={handleOpenCustomerKhata}
              onOpenAllKhata={handleOpenAllKhata}
              onNotify={pushToast}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* Main Two-Column Content: Left Panel (Desktop) + Main Table Board */}
      <div className="flex-1 mx-auto w-full max-w-[1440px] px-3 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col lg:flex-row gap-6 items-start">
        {/* Desktop Always-Visible Left Sidebar Panel */}
        {!tvMode && (
          <aside className="hidden lg:block w-80 xl:w-[340px] shrink-0 sticky top-20">
            <ClubSidebarPanel
              config={data.config}
              creditCustomers={creditCustomers}
              onConfigSnapshot={handleConfigSnapshot}
              onQrPatch={handleQrPatch}
              onShowQuickQr={(m) => setQuickQrMethod(m)}
              onOpenCustomerKhata={handleOpenCustomerKhata}
              onOpenAllKhata={handleOpenAllKhata}
              onNotify={pushToast}
            />
          </aside>
        )}

        {/* Right / Main Table Grid Column */}
        <main className="flex-1 min-w-0 w-full space-y-5">
          {/* Offline Mode Notice */}
          {(!isOnline || offlineQueueCount > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  <strong>Offline — saved on this device.</strong> Timers, Pool frame counters, and Menu Billing keep working smoothly. Unsynced bills stay only on this device until internet returns
                  {offlineQueueCount > 0 ? ` (${offlineQueueCount} pending)` : ""}.
                </span>
              </div>
            </div>
          )}

          {/* Subtle Club Status & Quick Payment QR Triggers Strip */}
          {!tvMode && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-semibold text-emerald-300 capitalize">
                  {account.role}
                </span>
                <span className="text-slate-200 font-semibold">{data.config.clubName}</span>
                {account.email && <span className="text-slate-500 hidden sm:inline">• {account.email}</span>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {PAYMENT_QR_MODES.map((m) => {
                    const Icon = m.icon;
                    const uploaded = Boolean(data.config[m.configKey]);
                    return (
                      <button
                        key={m.method}
                        type="button"
                        onClick={() => setQuickQrMethod(m.method)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          quickQrMethod === m.method
                            ? m.activeClass
                            : uploaded
                            ? m.idleClass
                            : "border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                        }`}
                        title={`Display ${m.label}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {m.shortLabel}
                      </button>
                    );
                  })}
                </div>

                {trialStatusText && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold ${
                      account.subscriptionTier === "trial"
                        ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    }`}
                  >
                    <Clock className="h-3 w-3" />
                    {trialStatusText}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Compact Summary Strip */}
          {!tvMode && (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-slate-400">Live Tables</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-white tabular-nums">{data.stats.activeTables}</span>
                  <span className="text-xs text-slate-400">
                    active • {data.stats.availableTables} free / {data.stats.totalTables} total
                  </span>
                </div>
              </Card>

              <Card className={`p-4 ${data.stats.queuedTables > 0 ? "border-amber-500/50 bg-amber-500/5" : ""}`}>
                <div className="text-xs text-slate-400">Awaiting Payment</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-amber-300 tabular-nums">
                    {formatNpr(data.stats.queuedTotalPaisa)}
                  </span>
                  <span className="text-xs text-amber-200/80">
                    {data.stats.queuedTables} {data.stats.queuedTables === 1 ? "table" : "tables"}
                  </span>
                </div>
              </Card>

              <Card className="p-4">
                <div className="text-xs text-slate-400">Today&apos;s Collected</div>
                <div className="mt-1 text-2xl font-bold text-emerald-400 tabular-nums">
                  {formatNpr(data.stats.todayTotalPaisa)}
                </div>
                <div className="text-xs text-slate-500">
                  Cash {formatNpr(data.stats.todayCashPaisa)} • QR {formatNpr(data.stats.todayQrPaisa)}
                </div>
              </Card>

              <Card className="p-4">
                <div className="text-xs text-slate-400">Club Tables</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xl font-bold text-white tabular-nums">
                    {snookerCount} Snooker
                  </span>
                  <span className="text-xs text-sky-300 font-semibold">• {poolCount} Pool</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Edit type &amp; rates directly on each card
                </div>
              </Card>
            </div>
          )}

          {/* Prominent Anti-Fraud End-Game Approval Banner */}
          {data.endGameRequests && data.endGameRequests.length > 0 && (
            <div className="rounded-2xl border-2 border-rose-500/70 bg-rose-500/15 p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-rose-200">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                End Game Requests ({data.endGameRequests.length}) — Timer stays running until Manager or Waiter confirms
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {data.endGameRequests.map((t) => (
                  <EndGameRequestRow
                    key={t.id}
                    table={t}
                    onApprove={handleApproveEndGame}
                    onDismiss={handleDismissEndRequest}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Persistent Awaiting Payment Queue Banner */}
          {data.queuedBills.length > 0 && (
            <div className="rounded-2xl border border-amber-500/45 bg-amber-500/10 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                  <Clock className="h-4 w-4" />
                  Payment Queue ({data.queuedBills.length}) — Settle via Cash, QR, Credit / Khata, or Split
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {data.queuedBills.map((t) => (
                  <PaymentQueueRow key={t.id} table={t} onAcceptPay={openSettleForTable} />
                ))}
              </div>
            </div>
          )}

          {/* Mode Filter Strip & Settled History shortcut */}
          {!tvMode && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {snookerCount > 0 && poolCount > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant={modeFilter === "all" ? "default" : "secondary"}
                      onClick={() => setModeFilter("all")}
                    >
                      All Tables ({data.tables.length})
                    </Button>
                    <Button
                      size="sm"
                      variant={modeFilter === "snooker" ? "default" : "secondary"}
                      onClick={() => setModeFilter("snooker")}
                    >
                      Snooker ({snookerCount})
                    </Button>
                    <Button
                      size="sm"
                      variant={modeFilter === "pool" ? "default" : "secondary"}
                      onClick={() => setModeFilter("pool")}
                    >
                      Pool ({poolCount})
                    </Button>
                  </>
                )}
              </div>

              <Button
                size="sm"
                variant="ghost"
                onClick={() => setHistoryOpen(true)}
                className="text-xs text-slate-300"
              >
                <History className="h-3.5 w-3.5" /> Settled Today ({data.stats.todaySettledCount})
              </Button>
            </div>
          )}

          {/* Clean Responsive Live Table Grid with On-Card Mode, Rate & QR Controls */}
          <div
            className={`grid gap-4 sm:gap-5 ${
              tvMode
                ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
                : "grid-cols-1 md:grid-cols-2 2xl:grid-cols-3"
            }`}
          >
            {visibleTables.map((t) => (
              <TableCard
                key={t.id}
                table={t}
                tvMode={tvMode}
                onStart={handleStartFromManager}
                onApproveEndGame={handleApproveEndGame}
                onDismissEndRequest={handleDismissEndRequest}
                onOpenEndModal={handleOpenEndModal}
                onOpenSettleModal={openSettleForTable}
                onOpenMenuModal={handleOpenMenuModal}
                onShowQr={showTableQr}
                onAdjustPlayers={handleAdjustPlayers}
                onAdjustFrames={handleAdjustFrames}
                onUpdateTableConfig={handleUpdateTableConfig}
              />
            ))}
          </div>
        </main>
      </div>

      {/* Menu Billing Pop-Up (Manual Close Only via × or Done) */}
      <MenuBillingModal
        open={Boolean(menuModalTable)}
        table={menuModalTable}
        onClose={() => setMenuModalTableId(null)}
        onSaveMenuItems={handleSaveMenuItems}
      />

      {/* Customer Credit / Khata Slide-Over Drawer */}
      <CreditKhataDrawer
        open={creditDrawerOpen}
        clubName={data.config.clubName}
        initialCustomerId={creditDrawerCustomerId}
        onClose={() => {
          setCreditDrawerOpen(false);
          setCreditDrawerCustomerId(null);
          void loadCreditCustomers();
        }}
        onSummaryChange={setCreditSummary}
      />

      {/* Expense Tracker & P&L Slide-Over Drawer */}
      <ExpensePnlDrawer
        open={expenseDrawerOpen}
        onClose={() => setExpenseDrawerOpen(false)}
        onOpenCustomerKhata={handleOpenCustomerKhata}
      />

      {/* Alerts & Push Notifications Modal */}
      <Modal
        open={alertsModalOpen}
        onClose={() => setAlertsModalOpen(false)}
        title="Alerts & Sound Notifications"
        description="Get instant high-priority alerts with sound when players start or request to end a game."
        className="max-w-md"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-white">Device Push Notifications</div>
              <div className="text-xs text-slate-400">
                {notifEnabled
                  ? "Enabled and subscribed on this device."
                  : "Not enabled yet on this device."}
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                notifEnabled
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
                  : "bg-amber-500/15 text-amber-300 border border-amber-500/35"
              }`}
            >
              {notifEnabled ? "Active" : "Off"}
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              disabled={notifBusy}
              onClick={() => void handleEnableHeaderNotifications()}
            >
              <BellRing className="h-4 w-4" />
              {notifBusy ? "Enabling..." : notifEnabled ? "Re-subscribe Alerts" : "Enable Alerts"}
            </Button>

            <Button
              variant="secondary"
              disabled={testingPush}
              onClick={() => void handleTestNotification()}
            >
              <Volume2 className="h-4 w-4 text-emerald-400" />
              {testingPush ? "Testing..." : "Test Sound & Alert"}
            </Button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
            <div className="text-xs font-semibold text-slate-200">In-App Notification Chime</div>
            <Button size="sm" variant="secondary" onClick={() => setSoundOn((v) => !v)}>
              {soundOn ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-emerald-400" /> Sound On
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5 text-slate-400" /> Muted
                </>
              )}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Password & Account Modal */}
      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="Password & Account"
        description={`Signed in as ${account.email || account.fullName} (${data.config.clubName})`}
        className="max-w-md"
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/75 p-3">
            <span className="text-xs font-semibold text-slate-300">Appearance Theme</span>
            <ThemeSwitcher compact />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setAccountModalOpen(false);
                setTvMode((v) => !v);
              }}
            >
              <Monitor className="h-4 w-4" /> {tvMode ? "Exit TV Mode" : "Large TV View"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setAccountModalOpen(false);
                setHistoryOpen(true);
              }}
            >
              <History className="h-4 w-4" /> Settled Bills
            </Button>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
              Change Password
            </div>
            <ChangePasswordForm />
          </div>

          <div className="border-t border-slate-800 pt-4">
            <Button variant="destructive" className="w-full" onClick={handleSignOut}>
              <LogOut className="h-4 w-4" /> Sign Out
            </Button>
          </div>
        </div>
      </Modal>

      {/* Standalone Quick Payment QR Pop-Up Modal (Manual Close Only via ×) */}
      <Modal
        open={Boolean(quickQrMethod)}
        onClose={() => setQuickQrMethod(null)}
        title="Club Payment QR"
        description="Select a payment mode below to display your club's QR code. Stays open until you click ×."
      >
        {quickQrMethod && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {PAYMENT_QR_MODES.map((m) => {
                const Icon = m.icon;
                const active = quickQrMethod === m.method;
                return (
                  <button
                    key={m.method}
                    type="button"
                    onClick={() => setQuickQrMethod(m.method)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active ? m.activeClass : m.idleClass
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{m.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <PaymentQrViewer
              method={quickQrMethod}
              config={data.config}
              onOpenPaymentSetup={handleOpenPaymentSetup}
            />
          </div>
        )}
      </Modal>

      {/* Shared Manager & Waiter Payment Acceptance Modal (Paid in Full / Full Credit / Split Payment) */}
      <Modal
        open={Boolean(settleModal)}
        onClose={() => setSettleModal(null)}
        title={settleModal ? `Checkout & Payment — ${settleModal.table.name}` : "Checkout & Payment"}
        description="Choose Paid in Full, Full Credit (Khata), or Split Payment (Pay Now + Credit). Closes only via ×."
        className="max-w-xl"
      >
        {settleModal?.table.activeSession && (
          <div className="space-y-5">
            {settleModal.settledMethod ? (
              <div className="rounded-2xl border border-emerald-500/45 bg-emerald-500/15 p-6 text-center space-y-3">
                <CheckCircle2 className="h-12 w-12 text-emerald-400 mx-auto" />
                <div className="space-y-1.5">
                  <h3 className="text-lg font-bold text-white">
                    {settleModal.settledMethod === "split"
                      ? "Split Payment Recorded!"
                      : settleModal.settledMethod === "credit"
                      ? "Saved to Credit / Khata!"
                      : "Payment Confirmed!"}
                  </h3>
                  <p className="text-xs text-emerald-200 leading-relaxed">
                    {settleModal.settledMethod === "split" && settleModal.settledSplitSummary ? (
                      <>
                        {settleModal.table.name} total bill{" "}
                        <strong>{formatNpr(settleModal.settledSplitSummary.totalBillPaisa)}</strong>: collected{" "}
                        <strong>
                          {formatNpr(settleModal.settledSplitSummary.paidNowPaisa)} (
                          {formatPaymentMethodLabel(settleModal.settledSplitSummary.paidNowMethod)})
                        </strong>{" "}
                        and added{" "}
                        <strong>{formatNpr(settleModal.settledSplitSummary.creditAmountPaisa)}</strong> to{" "}
                        <strong>
                          {settleModal.settledCreditCustomer?.name || "customer"}&apos;s Credit / Khata
                        </strong>
                        .
                      </>
                    ) : settleModal.settledMethod === "credit" ? (
                      <>
                        {settleModal.table.name} itemized bill of{" "}
                        <strong>{formatNpr(settleModal.table.activeSession.currentAmountPaisa)}</strong>{" "}
                        was added to{" "}
                        <strong>
                          {settleModal.settledCreditCustomer?.name || "customer"}&apos;s Credit / Khata
                        </strong>{" "}
                        and reset to Available.
                      </>
                    ) : (
                      <>
                        {settleModal.table.name} settled{" "}
                        <strong>{formatNpr(settleModal.table.activeSession.currentAmountPaisa)}</strong> via{" "}
                        <strong>{formatPaymentMethodLabel(settleModal.settledMethod)}</strong> and reset to
                        Available.
                      </>
                    )}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  {(settleModal.settledMethod === "credit" || settleModal.settledMethod === "split") &&
                    settleModal.settledCreditCustomer?.id && (
                      <Button
                        variant="secondary"
                        className="flex-1 border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                        onClick={() => {
                          const cid = settleModal.settledCreditCustomer?.id || null;
                          setSettleModal(null);
                          setCreditDrawerCustomerId(cid);
                          setCreditDrawerOpen(true);
                        }}
                      >
                        <BookOpen className="h-4 w-4" /> View in Credit / Khata
                      </Button>
                    )}
                  <Button className="flex-1" onClick={() => setSettleModal(null)}>
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <CheckoutReceipt
                  clubName={data.config.clubName}
                  tableName={settleModal.table.name}
                  mode={settleModal.table.activeSession.mode}
                  billingType={settleModal.table.activeSession.billingType}
                  sessionNumber={settleModal.table.activeSession.sessionNumber}
                  dateTimeIso={
                    settleModal.table.activeSession.endedAt || settleModal.table.activeSession.startedAt
                  }
                  durationSeconds={settleModal.table.activeSession.durationSeconds}
                  ratePerMinutePaisa={settleModal.table.activeSession.ratePerMinutePaisa}
                  framesPlayed={settleModal.table.activeSession.framesPlayed}
                  ratePerFramePaisa={settleModal.table.activeSession.ratePerFramePaisa}
                  menuItems={settleModal.table.activeSession.menuItems}
                  menuSubtotalPaisa={settleModal.table.activeSession.menuSubtotalPaisa}
                  playCostPaisa={settleModal.table.activeSession.playCostPaisa}
                  grandTotalPaisa={settleModal.table.activeSession.currentAmountPaisa}
                  onAdjustFrames={
                    settleModal.table.activeSession.billingType === "frame"
                      ? (delta) => void handleAdjustFrames(settleModal.table, delta)
                      : undefined
                  }
                  onEditMenu={() => setMenuModalTableId(settleModal.table.id)}
                />

                {/* 3 Clear Checkout Modes: Paid in Full | Full Credit (Khata) | Split Payment */}
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutTab("full");
                      setCheckoutCreditError(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                      checkoutTab === "full"
                        ? "bg-emerald-500 text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    <Banknote className="h-3.5 w-3.5 shrink-0" />
                    <span>Paid in Full</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutTab("credit");
                      setCheckoutCreditError(null);
                      void loadCreditCustomers();
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                      checkoutTab === "credit"
                        ? "bg-amber-500 text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" />
                    <span>Full Credit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutTab("split");
                      setCheckoutCreditError(null);
                      void loadCreditCustomers();
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                      checkoutTab === "split"
                        ? "bg-sky-400 text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    <SplitSquareHorizontal className="h-3.5 w-3.5 shrink-0" />
                    <span>Split Payment</span>
                  </button>
                </div>

                {checkoutTab === "full" ? (
                  <>
                    {/* Payment QR Mode Selector */}
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                        {PAYMENT_QR_MODES.map((m) => {
                          const Icon = m.icon;
                          const active = selectedQrMethod === m.method;
                          return (
                            <button
                              key={m.method}
                              type="button"
                              onClick={() => setSelectedQrMethod(m.method)}
                              className={`flex items-center justify-center gap-1 sm:gap-1.5 rounded-xl border px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors ${
                                active ? m.activeClass : m.idleClass
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0 hidden sm:inline" />
                              <span>{m.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>

                      <PaymentQrViewer
                        method={selectedQrMethod}
                        config={data.config}
                        onOpenPaymentSetup={handleOpenPaymentSetup}
                      />
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {selectedQrHasImage && (
                        <Button
                          size="lg"
                          variant="secondary"
                          className={`h-12 ${selectedModeMeta.confirmClass}`}
                          onClick={() => handleSettle(selectedQrMethod)}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Paid ({selectedModeMeta.shortLabel})
                        </Button>
                      )}

                      <Button
                        size="lg"
                        className={`h-12 ${!selectedQrHasImage ? "sm:col-span-2" : ""}`}
                        onClick={() => handleSettle("cash")}
                      >
                        <Banknote className="h-4 w-4" /> Paid via Cash
                      </Button>
                    </div>
                  </>
                ) : (
                  <CreditCheckoutPanel
                    key={checkoutTab}
                    splitMode={checkoutTab === "split"}
                    grandTotalPaisa={settleModal.table.activeSession.currentAmountPaisa}
                    customers={creditCustomers}
                    defaultAuthorizedBy={account.fullName || data.config.clubName || "Manager"}
                    loadingCustomers={creditCustomersLoading}
                    submitting={checkoutCreditBusy}
                    error={checkoutCreditError}
                    onCancel={() => {
                      setCheckoutTab("full");
                      setCheckoutCreditError(null);
                    }}
                    onConfirmCredit={(payload) =>
                      void handleSettle(payload.isSplit ? "split" : "credit", payload)
                    }
                  />
                )}

                <div className="text-center text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Confirming clears the queue &amp; resets {settleModal.table.name} to Available on all devices.
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Staff Direct End Game Confirmation Modal (Manual Close Only via ×) */}
      <Modal
        open={Boolean(endTarget)}
        onClose={() => setEndTarget(null)}
        title={endTarget ? `End Game on ${endTarget.name}?` : "End Game"}
        description="Freezes the timer, calculates the final bill, and opens Checkout on Manager, Waiter, and Player screens."
      >
        <div className="flex gap-2.5 pt-2">
          <Button variant="secondary" className="flex-1" onClick={() => setEndTarget(null)}>
            Keep Ticking
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            onClick={() => endTarget && handleApproveEndGame(endTarget)}
          >
            Approve End Game
          </Button>
        </div>
      </Modal>

      {/* Scannable Digital Table QR Modal (Manual Close Only via ×) */}
      <Modal
        open={Boolean(qrModalTable)}
        onClose={() => setQrModalTable(null)}
        title={qrModalTable ? `${qrModalTable.table.name} — Scannable QR` : "Table QR"}
        description="Players scan this QR to start or sync with the live table timer and checkout screen."
      >
        {qrModalTable && (
          <div className="space-y-4 text-center">
            <div className="inline-flex flex-col items-center rounded-2xl bg-white p-5">
              <span className="text-sm font-extrabold text-slate-900 mb-0.5">
                {qrModalTable.table.name}
              </span>
              <span className="text-[11px] font-bold text-emerald-700 mb-1.5">
                {formatTableModeRateLabel({
                  mode: qrModalTable.table.mode,
                  billingType:
                    qrModalTable.table.billingType || resolveTableBillingType(qrModalTable.table),
                  ratePerMinutePaisa: qrModalTable.table.effectiveRatePerMinutePaisa,
                  ratePerFramePaisa: qrModalTable.table.effectiveRatePerFramePaisa,
                })}
              </span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrModalTable.imgUrl}
                alt={`QR for ${qrModalTable.table.name}`}
                className="h-60 w-60 object-contain"
              />
              <span className="text-[11px] font-semibold text-emerald-700 mt-1">SCAN TO START • CuePay</span>
            </div>
            <div className="font-mono text-xs text-emerald-400 break-all">{qrModalTable.table.qrFullUrl}</div>
            <div className="grid grid-cols-2 gap-2">
              <a
                href={qrModalTable.imgUrl}
                download={`cuepay-${qrModalTable.table.tableCode}-qr.png`}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-4 w-4" /> Download PNG
              </a>
              <a
                href={qrModalTable.table.qrFullUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/25"
              >
                <ExternalLink className="h-4 w-4" /> Open Screen
              </a>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 text-left text-[11px] space-y-1">
              {data.baseUrl && (
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-slate-400">Active Base URL:</span>
                  <a
                    href={data.baseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-emerald-300 underline underline-offset-2 hover:text-emerald-200 break-all"
                  >
                    {data.baseUrl}
                  </a>
                </div>
              )}
              <p className="text-slate-400 leading-relaxed">
                Table QRs read dynamically from <code className="text-emerald-300">NEXT_PUBLIC_BASE_URL</code>.
              </p>
            </div>
          </div>
        )}
      </Modal>

      {/* Recent Settled Bills Modal (Manual Close Only via ×) */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Recent Settled Bills"
        description={`Today: ${formatNpr(data.stats.todayTotalPaisa)} (Cash ${formatNpr(data.stats.todayCashPaisa)} • eSewa ${formatNpr(data.stats.todayEsewaPaisa)} • Khalti ${formatNpr(data.stats.todayKhaltiPaisa)} • Bank QR ${formatNpr(data.stats.todayBankQrPaisa)})`}
      >
        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
          {data.recentSettled.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">No settled bills yet today.</p>
          ) : (
            data.recentSettled.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-sm"
              >
                <div>
                  <div className="font-semibold text-white">
                    {b.tableName} • Session #{Math.max(1, b.sessionNumber || 1)}
                  </div>
                  <div className="text-xs text-slate-400">
                    {b.billingType === "frame"
                      ? `${b.framesPlayed} ${b.framesPlayed === 1 ? "frame" : "frames"}`
                      : formatDurationReadable(b.durationSeconds)}
                    {b.menuSubtotalPaisa > 0 ? ` • Menu ${formatNpr(b.menuSubtotalPaisa)}` : ""} •{" "}
                    {b.playerCount} players • {formatNepalTime(b.paidAt)}
                  </div>
                  {b.settledByName && (
                    <div className="text-[11px] text-slate-500">Confirmed by: {b.settledByName}</div>
                  )}
                </div>
                <div className="text-right">
                  <div className="font-bold text-emerald-400 tabular-nums">{formatNpr(b.finalAmountPaisa)}</div>
                  <div className="text-[11px] uppercase font-semibold text-slate-400">
                    {formatPaymentMethodLabel(b.paymentMethod)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
