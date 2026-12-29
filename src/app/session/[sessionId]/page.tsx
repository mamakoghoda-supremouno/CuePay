"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Download,
  QrCode,
  RefreshCw,
  Square,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { CheckoutReceipt } from "@/components/checkout-receipt";
import { LiveSessionHero, LiveSessionSummaryRow } from "@/components/live-table-timer";
import { SnookerScoreboard } from "@/components/snooker-scoreboard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  calculateMenuSubtotalPaisa,
  calculatePoolFrameBill,
  DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  normalizeMenuItems,
} from "@/lib/billing";
import { getSyncedNow, startClockSync } from "@/lib/clock-sync";
import { isFirebaseConfigured, subscribeClubSession } from "@/lib/firebase";
import { formatDurationReadable, formatNepalTime, formatNpr } from "@/lib/money";
import type { MenuBillItem, TableBillingType, TableMode } from "@/lib/types";

interface PlayerSessionData {
  serverTime: string;
  clubId: string;
  clubName: string;
  clubSlug: string;
  canEnd: boolean;
  paymentQrs: {
    esewaQrImage: string | null;
    khaltiQrImage: string | null;
    bankQrImage: string | null;
  };
  table: {
    id: string;
    tableCode: string;
    tableNumber: number;
    name: string;
    mode?: TableMode;
    billingType?: TableBillingType;
    status: string;
  };
  session: {
    id: string;
    status: "active" | "awaiting_payment" | "paid";
    mode?: TableMode;
    billingType?: TableBillingType;
    sessionNumber?: number;
    playerCount: number;
    ratePerMinutePaisa: number;
    ratePerFramePaisa?: number;
    framesPlayed?: number;
    menuItems?: MenuBillItem[];
    menuSubtotalPaisa?: number;
    playFeePaisa?: number | null;
    startedAt: string;
    startedAtMs: number;
    endRequestedAt: string | null;
    endedAt: string | null;
    durationSeconds: number | null;
    finalAmountPaisa: number | null;
    paymentMethod: "khalti" | "esewa" | "bank_qr" | "qr" | "cash" | "credit" | "split" | null;
    paidAt: string | null;
  };
  elapsedSeconds: number;
  bill: {
    totalPaisa: number;
    rawChargePaisa: number;
    playCostPaisa?: number;
    menuSubtotalPaisa?: number;
    breakdownText: string;
  };
}

export default function PlayerLiveSessionPage() {
  const params = useParams<{ sessionId: string }>();

  const [data, setData] = useState<PlayerSessionData | null>(null);
  const dataRef = useRef<PlayerSessionData | null>(null);
  dataRef.current = data;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);

  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const [selectedQrKey, setSelectedQrKey] = useState<"esewa" | "khalti" | "bank_qr" | null>(null);
  const [qrImgFailed, setQrImgFailed] = useState(false);

  const getStoredToken = useCallback(() => {
    try {
      return (
        localStorage.getItem(`cuepay_token_${params.sessionId}`) ||
        localStorage.getItem(`qpay_token_${params.sessionId}`) ||
        ""
      );
    } catch {
      return "";
    }
  }, [params.sessionId]);

  const syncWithServer = useCallback(async () => {
    try {
      const token = getStoredToken();
      const res = await fetch(`/api/sessions/${params.sessionId}`, {
        headers: token ? { "x-session-token": token } : {},
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Unable to load session");
        return;
      }
      setData(json);
      setError(null);
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      setLoading(false);
    }
  }, [params.sessionId, getStoredToken]);

  // Authoritative RTT-compensated server clock sync (on load + every 60s).
  // Live ticking runs strictly inside isolated <LiveSessionHero /> & <LiveSessionSummaryRow /> components.
  useEffect(() => {
    return startClockSync();
  }, []);

  useEffect(() => {
    syncWithServer();

    const firestoreActive = isFirebaseConfigured();
    // Only use fallback polling if Firestore is not configured
    const resync = firestoreActive ? null : setInterval(syncWithServer, 10_000);

    const es = new EventSource(`/api/sessions/${params.sessionId}/stream`);
    es.addEventListener("update", () => {
      if (!firestoreActive) void syncWithServer();
    });

    const onOnline = () => {
      setOnline(true);
      void syncWithServer();
    };
    const onOffline = () => setOnline(false);
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncWithServer();
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (resync) clearInterval(resync);
      es.close();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [params.sessionId, syncWithServer]);

  // Real-time Cloud Firestore `onSnapshot` directly merges session status updates into UI instantaneously!
  useEffect(() => {
    const clubId = data?.clubId;
    if (!clubId || !isFirebaseConfigured()) return;
    let first = true;
    const unsub = subscribeClubSession(clubId, params.sessionId, (doc) => {
      if (first) {
        first = false;
        return;
      }
      if (!doc) return;
      setData((prev) => {
        if (!prev) return prev;
        const nextStatus = (doc.status as PlayerSessionData["session"]["status"]) || prev.session.status;
        const nextDuration =
          typeof doc.durationSeconds === "number" ? doc.durationSeconds : prev.session.durationSeconds;
        const nextFinal =
          typeof doc.finalAmountPaisa === "number" ? doc.finalAmountPaisa : prev.session.finalAmountPaisa;
        const nextStartedAt = doc.startedAt ? String(doc.startedAt) : prev.session.startedAt;
        const nextStartedAtMs =
          typeof doc.startedAtMs === "number" && Number.isFinite(doc.startedAtMs)
            ? doc.startedAtMs
            : new Date(nextStartedAt).getTime();
        const nextFrames =
          typeof doc.framesPlayed === "number" ? Math.max(1, doc.framesPlayed) : prev.session.framesPlayed ?? 1;
        const nextMenuItems = Array.isArray(doc.menuItems)
          ? normalizeMenuItems(doc.menuItems as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>)
          : prev.session.menuItems ?? [];
        const nextMenuSub =
          typeof doc.menuSubtotalPaisa === "number"
            ? doc.menuSubtotalPaisa
            : calculateMenuSubtotalPaisa(nextMenuItems);
        const nextPlayFee =
          typeof doc.playFeePaisa === "number" ? doc.playFeePaisa : prev.session.playFeePaisa ?? null;

        return {
          ...prev,
          session: {
            ...prev.session,
            status: nextStatus,
            framesPlayed: nextFrames,
            menuItems: nextMenuItems,
            menuSubtotalPaisa: nextMenuSub,
            playFeePaisa: nextPlayFee,
            playerCount: typeof doc.playerCount === "number" ? doc.playerCount : prev.session.playerCount,
            startedAt: nextStartedAt,
            startedAtMs: nextStartedAtMs,
            endRequestedAt:
              doc.endRequestedAt === null
                ? null
                : doc.endRequestedAt
                ? String(doc.endRequestedAt)
                : prev.session.endRequestedAt,
            endedAt: doc.endedAt ? String(doc.endedAt) : prev.session.endedAt,
            durationSeconds: nextDuration,
            finalAmountPaisa: nextFinal,
            paymentMethod:
              (doc.paymentMethod as PlayerSessionData["session"]["paymentMethod"]) ?? prev.session.paymentMethod,
            paidAt: doc.paidAt ? String(doc.paidAt) : prev.session.paidAt,
          },
          bill: {
            ...prev.bill,
            menuSubtotalPaisa: nextMenuSub,
            playCostPaisa: nextPlayFee ?? prev.bill.playCostPaisa,
            totalPaisa: nextFinal !== null ? nextFinal : prev.bill.totalPaisa,
          },
        };
      });
    });
    return () => {
      unsub?.();
    };
  }, [data?.clubId, params.sessionId]);

  // Build ONLY uploaded payment QRs (ZERO default/placeholder QRs)
  const uploadedQrs = useMemo(() => {
    if (!data?.paymentQrs) return [];
    const list: Array<{
      key: "esewa" | "khalti" | "bank_qr";
      label: string;
      image: string;
    }> = [];
    if (data.paymentQrs.esewaQrImage) {
      list.push({ key: "esewa", label: "eSewa QR", image: data.paymentQrs.esewaQrImage });
    }
    if (data.paymentQrs.khaltiQrImage) {
      list.push({ key: "khalti", label: "Khalti QR", image: data.paymentQrs.khaltiQrImage });
    }
    if (data.paymentQrs.bankQrImage) {
      list.push({ key: "bank_qr", label: "Bank / Business QR", image: data.paymentQrs.bankQrImage });
    }
    return list;
  }, [data?.paymentQrs]);

  useEffect(() => {
    setQrImgFailed(false);
    if (uploadedQrs.length === 0) {
      setSelectedQrKey(null);
    } else if (!selectedQrKey || !uploadedQrs.some((q) => q.key === selectedQrKey)) {
      setSelectedQrKey(uploadedQrs[0].key);
    }
  }, [uploadedQrs, selectedQrKey]);

  /**
   * OPTIMISTIC PLAYER END-GAME REQUEST (~16ms; rolls back only on server error)
   */
  const handleRequestEndGame = useCallback(async () => {
    const prev = dataRef.current;
    if (!prev) return;
    setEndError(null);

    const optimisticReqIso = new Date(getSyncedNow()).toISOString();
    setConfirmEndOpen(false);
    setData({
      ...prev,
      session: {
        ...prev.session,
        endRequestedAt: optimisticReqIso,
      },
    });

    try {
      const token = getStoredToken();
      const res = await fetch(`/api/sessions/${params.sessionId}/end`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "x-session-token": token } : {}),
        },
        body: JSON.stringify({ action: "request", sessionToken: token || undefined }),
      });
      const json = await res.json();
      if (!res.ok) {
        setData(prev);
        setEndError(json.error || "Could not send End Game request");
        setConfirmEndOpen(true);
      }
    } catch {
      setData(prev);
      setEndError("Network error. Your timer is safe on our server — please try again.");
      setConfirmEndOpen(true);
    }
  }, [getStoredToken, params.sessionId]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="h-10 w-10 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-400">Syncing live timer...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-rose-500/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-rose-300">
              <AlertTriangle className="h-5 w-5" /> Session Unavailable
            </CardTitle>
            <CardDescription>{error || "Could not load session."}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="secondary" className="w-full" onClick={syncWithServer}>
              <RefreshCw className="h-4 w-4" /> Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const startMs =
    typeof data.session.startedAtMs === "number" && Number.isFinite(data.session.startedAtMs)
      ? data.session.startedAtMs
      : new Date(data.session.startedAt).getTime();

  const finalSeconds = data.session.durationSeconds ?? data.elapsedSeconds;
  const sessionMode: TableMode =
    data.session.mode === "pool" || data.table.mode === "pool" ? "pool" : "snooker";
  const billingType: TableBillingType =
    data.session.billingType === "frame" || data.session.billingType === "minute"
      ? data.session.billingType
      : data.table.billingType === "frame" || data.table.billingType === "minute"
      ? data.table.billingType
      : sessionMode === "pool"
      ? "frame"
      : "minute";
  const isFrameBilling = billingType === "frame";
  const framesPlayed = Math.max(1, data.session.framesPlayed ?? 1);
  const ratePerFramePaisa = data.session.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA;
  const menuItems = data.session.menuItems ?? [];
  const menuSubtotalPaisa = data.session.menuSubtotalPaisa ?? calculateMenuSubtotalPaisa(menuItems);
  const playCostPaisa =
    data.session.playFeePaisa ??
    (isFrameBilling
      ? calculatePoolFrameBill(ratePerFramePaisa, framesPlayed).totalPaisa
      : data.bill.playCostPaisa ?? data.bill.rawChargePaisa);
  const finalTotalPaisa = data.session.finalAmountPaisa ?? playCostPaisa + menuSubtotalPaisa;

  const endRequested = Boolean(data.session.status === "active" && data.session.endRequestedAt);
  const activeQr = uploadedQrs.find((q) => q.key === selectedQrKey) || uploadedQrs[0] || null;

  return (
    <div className="min-h-screen flex flex-col items-center justify-between p-4 py-8">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <BrandLogo href={`/play/${data.clubSlug}/${data.table.tableCode}`} subtitle={data.clubName} />
          {online ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <Wifi className="h-3 w-3" /> Synced
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-300">
              <WifiOff className="h-3 w-3" /> Offline
            </span>
          )}
        </div>

        {/* STATE 1: ACTIVE TICKING GAME (Stays ticking even after player requests End Game until Manager/Waiter approves!) */}
        {data.session.status === "active" && (
          <Card
            className={`overflow-hidden shadow-md ${
              endRequested ? "border-amber-500/60" : "border-emerald-500/35"
            }`}
          >
            <div className="bg-gradient-to-b from-emerald-500/15 to-slate-900 p-6 text-center border-b border-slate-800 space-y-4">
              <div className="flex justify-center">
                {endRequested ? (
                  <StatusBadge status="awaiting_payment" label="Waiting for Staff Confirmation" />
                ) : (
                  <StatusBadge status="active" />
                )}
              </div>

              <div>
                <p className="text-xs uppercase tracking-wider text-slate-400">{data.clubName}</p>
                <div className="flex items-center justify-center gap-2 flex-wrap mt-0.5">
                  <h1 className="text-2xl font-bold text-white">{data.table.name}</h1>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                      sessionMode === "pool"
                        ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    {sessionMode === "pool" ? "Pool" : "Snooker"}
                  </span>
                </div>
              </div>

              {isFrameBilling ? (
                <>
                  <div>
                    <div className="text-xs uppercase tracking-widest text-slate-400">Frames Played</div>
                    <div className="mt-1 font-mono text-5xl sm:text-6xl font-bold tracking-tight text-white tabular-nums">
                      {framesPlayed}
                    </div>
                  </div>
                  <div className="inline-flex flex-col items-center rounded-2xl border border-sky-500/35 bg-slate-950/85 px-7 py-3.5">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400">Running Bill</span>
                    <span className="text-4xl font-bold text-sky-300 tabular-nums mt-0.5">
                      {formatNpr(playCostPaisa + menuSubtotalPaisa)}
                    </span>
                    <span className="text-[11px] text-slate-400 mt-0.5">
                      {framesPlayed} {framesPlayed === 1 ? "frame" : "frames"} × {formatNpr(ratePerFramePaisa)}/frame
                      {menuSubtotalPaisa > 0 ? ` • Menu ${formatNpr(menuSubtotalPaisa)}` : ""}
                    </span>
                  </div>
                </>
              ) : (
                <LiveSessionHero
                  startedAtMs={startMs}
                  ratePerMinutePaisa={data.session.ratePerMinutePaisa}
                  menuSubtotalPaisa={menuSubtotalPaisa}
                />
              )}
            </div>

            <CardContent className="p-6 space-y-4">
              {/* Live Snooker Scoreboard (Player 1 vs Player 2, 0–147 sliders) */}
              {sessionMode === "snooker" && (
                <SnookerScoreboard storageKey={`table_${data.table.id}`} />
              )}

              {menuItems.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between font-semibold text-amber-200">
                    <span>Menu Items ({menuItems.length})</span>
                    <span className="font-mono tabular-nums">{formatNpr(menuSubtotalPaisa)}</span>
                  </div>
                  <div className="space-y-1 text-slate-300">
                    {menuItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {item.name} × {item.qty}
                        </span>
                        <span className="font-mono tabular-nums text-white">{formatNpr(item.amountPaisa)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs">
                <div>
                  <span className="text-slate-500 block">Started (NPT)</span>
                  <span className="text-slate-200 font-semibold">{formatNepalTime(data.session.startedAt)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Players</span>
                  <span className="text-slate-200 font-semibold inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-emerald-400" /> {data.session.playerCount}
                  </span>
                </div>
              </div>

              {endRequested ? (
                <div className="rounded-2xl border border-amber-500/50 bg-amber-500/15 p-4 text-center space-y-2">
                  <div className="inline-flex items-center justify-center gap-2 text-sm font-bold text-amber-300">
                    <Clock className="h-4 w-4 animate-spin" />
                    End Game requested — waiting for Manager / Waiter confirmation.
                  </div>
                  <p className="text-xs text-amber-100/80 leading-relaxed">
                    The timer remains running until the counter or waiter approves your request. Your checkout screen will open automatically once confirmed.
                  </p>
                </div>
              ) : (
                <Button
                  variant="destructive"
                  size="lg"
                  className="w-full h-14 text-lg font-bold"
                  onClick={() => {
                    setEndError(null);
                    setConfirmEndOpen(true);
                  }}
                >
                  <Square className="h-5 w-5 fill-current" />
                  End Game
                </Button>
              )}

              <p className="text-center text-[11px] text-slate-500">
                Timer runs on the server clock — locking your phone will not lose time.
              </p>
            </CardContent>
          </Card>
        )}

        {/* STATE 2: APPROVED & ENDED — CHECKOUT WITH ONLY UPLOADED CLUB PAYMENT QRS + CASH */}
        {data.session.status === "awaiting_payment" && (
          <Card className="overflow-hidden border-amber-500/45 shadow-md">
            <div className="bg-gradient-to-b from-amber-500/15 to-slate-900 p-6 text-center border-b border-slate-800 space-y-3">
              <div className="flex justify-center">
                <StatusBadge status="awaiting_payment" label="Game Ended • Ready to Pay" />
              </div>
              <h1 className="text-2xl font-bold text-white">{data.table.name}</h1>

              <div className="pt-2">
                <div className="text-xs uppercase tracking-wider text-amber-200/80">Final Bill</div>
                <div className="text-5xl font-bold text-amber-300 tabular-nums mt-1">
                  {formatNpr(finalTotalPaisa)}
                </div>
              </div>

              <div className="inline-flex items-center gap-2 rounded-full bg-slate-950/80 border border-slate-800 px-4 py-1.5 text-xs text-slate-300">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                Total Time: <strong className="text-white">{formatDurationReadable(finalSeconds)}</strong>
              </div>
            </div>

            <CardContent className="p-5 sm:p-6 space-y-5">
              <CheckoutReceipt
                clubName={data.clubName}
                tableName={data.table.name}
                mode={sessionMode}
                billingType={billingType}
                sessionNumber={data.session.sessionNumber ?? 1}
                dateTimeIso={data.session.endedAt || data.session.startedAt}
                durationSeconds={finalSeconds}
                ratePerMinutePaisa={data.session.ratePerMinutePaisa}
                framesPlayed={framesPlayed}
                ratePerFramePaisa={ratePerFramePaisa}
                menuItems={menuItems}
                menuSubtotalPaisa={menuSubtotalPaisa}
                playCostPaisa={playCostPaisa}
                grandTotalPaisa={finalTotalPaisa}
              />

              {/* Show ONLY payment QR(s) actually uploaded by the manager (ZERO defaults/placeholders) */}
              {uploadedQrs.length > 0 && activeQr ? (
                <div className="space-y-3">
                  {uploadedQrs.length > 1 && (
                    <div className="flex flex-wrap gap-1.5 justify-center">
                      {uploadedQrs.map((q) => (
                        <button
                          key={q.key}
                          type="button"
                          onClick={() => setSelectedQrKey(q.key)}
                          className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${
                            activeQr.key === q.key
                              ? "border-emerald-500 bg-emerald-500 text-slate-950"
                              : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                          }`}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="rounded-2xl border border-emerald-500/35 bg-white p-5 text-center space-y-3">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
                      <QrCode className="h-4 w-4" /> Scan &amp; Pay ({activeQr.label})
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {qrImgFailed ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                        {activeQr.label} image could not be rendered. Please pay at the counter.
                      </div>
                    ) : (
                      <img
                        key={`${activeQr.key}-${activeQr.image.length}`}
                        src={activeQr.image}
                        alt={`${data.clubName} ${activeQr.label}`}
                        onError={() => setQrImgFailed(true)}
                        className="mx-auto max-h-60 w-auto max-w-[260px] object-contain rounded-lg"
                      />
                    )}
                    <div className="text-xs font-bold text-slate-900">{activeQr.label}</div>
                    <a
                      href={activeQr.image}
                      download={`cuepay-${data.clubSlug}-${activeQr.key}-qr.png`}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" /> Save QR to Phone
                    </a>
                    <p className="text-[11px] text-slate-600">
                      Scan or import this QR to pay, then show confirmation to the Manager or Waiter.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-center space-y-1.5">
                <Banknote className="h-7 w-7 text-amber-300 mx-auto" />
                <h2 className="text-base font-bold text-white">
                  {uploadedQrs.length > 0
                    ? "Or pay Cash at the Counter / Waiter"
                    : "Please pay Cash at the Counter / Waiter."}
                </h2>
                <p className="text-xs text-amber-100/80 leading-relaxed">
                  Your bill for <strong>{data.table.name}</strong> is queued on the counter screen. This screen updates automatically once confirmed.
                </p>
              </div>

              <div className="space-y-2 text-xs text-slate-400 rounded-xl bg-slate-950/60 p-4 border border-slate-800">
                <div className="flex justify-between">
                  <span>Start Time</span>
                  <span className="text-slate-200">{formatNepalTime(data.session.startedAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span>End Time</span>
                  <span className="text-slate-200">{formatNepalTime(data.session.endedAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Billing Breakdown</span>
                  <span className="text-slate-200">{data.bill.breakdownText}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* STATE 3: PAID & CONFIRMED */}
        {data.session.status === "paid" && (
          <Card className="overflow-hidden border-emerald-500/45 shadow-md">
            <div className="bg-emerald-500/15 p-7 text-center border-b border-slate-800 space-y-3">
              <CheckCircle2 className="h-14 w-14 text-emerald-400 mx-auto" />
              <h1 className="text-2xl font-bold text-white">Payment Confirmed</h1>
              <p className="text-sm text-emerald-200">
                Thank you for playing at {data.clubName}!
              </p>
              <div className="text-4xl font-bold text-emerald-400 tabular-nums pt-1">
                {formatNpr(finalTotalPaisa)}
              </div>
            </div>
            <CardContent className="p-6 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Table</span>
                <span className="text-white font-semibold">{data.table.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total Time</span>
                <span className="text-white font-semibold">
                  {formatDurationReadable(data.session.durationSeconds ?? 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Settled Via</span>
                <span className="text-emerald-300 font-semibold uppercase">
                  {data.session.paymentMethod === "cash"
                    ? "Cash at Counter"
                    : data.session.paymentMethod === "credit"
                    ? "Credit / Khata"
                    : data.session.paymentMethod === "split"
                    ? "Split (Pay Now + Credit)"
                    : data.session.paymentMethod === "khalti"
                    ? "Khalti"
                    : data.session.paymentMethod === "esewa"
                    ? "eSewa"
                    : "Bank / Business QR"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Paid At (NPT)</span>
                <span className="text-slate-200">{formatNepalTime(data.session.paidAt)}</span>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <footer className="mt-6 text-center text-xs text-slate-500">
        CuePay • All-purpose app for snooker and pool houses
      </footer>

      {/* Anti-Fraud End Game Request Confirmation Modal */}
      <Modal
        open={confirmEndOpen}
        onClose={() => setConfirmEndOpen(false)}
        title="Request End Game?"
        description="Sends a live confirmation alert to the Manager / Waiter. Your session stays active until staff approves."
      >
        <div className="space-y-4">
          {endError && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-sm text-rose-300">
              {endError}
            </div>
          )}
          {isFrameBilling ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-400">Frames Played</div>
                <div className="font-mono text-lg font-bold text-white tabular-nums">
                  {framesPlayed} {framesPlayed === 1 ? "frame" : "frames"}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-400">Current Total</div>
                <div className="text-xl font-bold text-sky-300 tabular-nums">
                  {formatNpr(playCostPaisa + menuSubtotalPaisa)}
                </div>
              </div>
            </div>
          ) : (
            <LiveSessionSummaryRow
              startedAtMs={startMs}
              ratePerMinutePaisa={data.session.ratePerMinutePaisa}
              menuSubtotalPaisa={menuSubtotalPaisa}
            />
          )}
          <div className="flex gap-2.5">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => setConfirmEndOpen(false)}
            >
              Keep Playing
            </Button>
            <Button variant="destructive" className="flex-1" onClick={handleRequestEndGame}>
              Request End Game
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
