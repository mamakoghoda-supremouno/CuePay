"use client";

import React from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Minus,
  Play,
  Plus,
  QrCode,
  Square,
  Users,
  UtensilsCrossed,
  XCircle,
} from "lucide-react";
import { LiveTableTimer } from "@/components/live-table-timer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { calculatePoolFrameBill, formatTableModeRateLabel, resolveTableBillingType } from "@/lib/billing";
import { formatDurationReadable, formatNepalTime, formatNpr } from "@/lib/money";
import type { LiveTableCardData } from "@/lib/types";

export interface TableCardProps {
  table: LiveTableCardData;
  tvMode: boolean;
  onStart: (table: LiveTableCardData) => void;
  onApproveEndGame: (table: LiveTableCardData) => void;
  onDismissEndRequest: (table: LiveTableCardData) => void;
  onOpenEndModal: (table: LiveTableCardData) => void;
  onOpenSettleModal: (table: LiveTableCardData) => void;
  onOpenMenuModal: (table: LiveTableCardData) => void;
  onShowQr: (table: LiveTableCardData) => void;
  onAdjustPlayers: (table: LiveTableCardData, delta: number) => void;
  onAdjustFrames: (table: LiveTableCardData, delta: number) => void;
}

/**
 * Memoized Snooker & Pool Table Card.
 * - Snooker mode: live millisecond-synced timer inside <LiveTableTimer />.
 * - Pool mode: frame counter starting at 1 with large +1 Frame & -1 buttons.
 * - Both modes include a Menu button on active / awaiting_payment tables.
 */
export const TableCard = React.memo(function TableCard({
  table: t,
  tvMode,
  onStart,
  onApproveEndGame,
  onDismissEndRequest,
  onOpenEndModal,
  onOpenSettleModal,
  onOpenMenuModal,
  onShowQr,
  onAdjustPlayers,
  onAdjustFrames,
}: TableCardProps) {
  const sess = t.activeSession;
  const activeMode = sess ? sess.mode : t.mode;
  const isPool = activeMode === "pool";
  const activeBillingType = sess
    ? sess.billingType
    : t.billingType || resolveTableBillingType(t);
  const isFrameBilling = activeBillingType === "frame";
  const hasEndRequest = Boolean(t.status === "active" && sess?.endRequestedAt);
  const startMs = sess
    ? typeof sess.startedAtMs === "number" && Number.isFinite(sess.startedAtMs)
      ? sess.startedAtMs
      : new Date(sess.startedAt).getTime()
    : 0;

  const menuItemCount = sess?.menuItems?.length ?? 0;
  const menuSubtotalPaisa = sess?.menuSubtotalPaisa ?? 0;
  const framePlayFeePaisa =
    sess && isFrameBilling
      ? calculatePoolFrameBill(sess.ratePerFramePaisa, sess.framesPlayed).totalPaisa
      : 0;
  const frameTotalPaisa = framePlayFeePaisa + menuSubtotalPaisa;

  const modeRateSummary = formatTableModeRateLabel({
    mode: activeMode,
    billingType: activeBillingType,
    ratePerMinutePaisa: sess ? sess.ratePerMinutePaisa : t.effectiveRatePerMinutePaisa,
    ratePerFramePaisa: sess ? sess.ratePerFramePaisa : t.effectiveRatePerFramePaisa,
  });

  return (
    <Card
      id={`table-card-${t.id}`}
      className={`overflow-hidden transition-colors duration-150 ${
        hasEndRequest
          ? "border-2 border-rose-500 bg-rose-950/20 ring-2 ring-rose-500/30"
          : t.status === "active"
          ? isFrameBilling
            ? "border-sky-400/60 bg-slate-900/95"
            : "border-emerald-500/50 bg-slate-900/95"
          : t.status === "awaiting_payment"
          ? "border-amber-500/60 bg-amber-950/20"
          : "border-slate-800/90 hover:border-slate-700"
      }`}
    >
      <CardContent className={tvMode ? "p-6 space-y-5" : "p-4 sm:p-5 space-y-4"}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-800 font-mono text-sm font-bold text-emerald-400">
                {t.tableNumber}
              </span>
              <h3 className={tvMode ? "text-2xl font-bold text-white truncate" : "text-base sm:text-lg font-bold text-white truncate"}>
                {t.name}
              </h3>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  isPool
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {isPool ? "Pool" : "Snooker"}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-1.5">
              <span>{modeRateSummary}</span>
            </p>
          </div>
          <div className="shrink-0">
            {hasEndRequest ? (
              <StatusBadge status="suspended" label="End Requested!" />
            ) : (
              <StatusBadge status={t.status} />
            )}
          </div>
        </div>

        {hasEndRequest && (
          <div className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>Player tapped End Game — waiting until you confirm.</span>
          </div>
        )}

        {sess ? (
          <div
            className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 ${
              t.status === "awaiting_payment"
                ? "border-amber-500/40 bg-amber-500/10"
                : hasEndRequest
                ? "border-rose-500/45 bg-slate-950/90"
                : "border-slate-800 bg-slate-950/85"
            }`}
          >
            {isFrameBilling ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      Frames Played
                    </div>
                    <div
                      className={`font-mono font-extrabold text-white tabular-nums ${
                        tvMode ? "text-4xl" : "text-3xl"
                      }`}
                    >
                      {sess.framesPlayed}{" "}
                      <span className="text-sm font-semibold text-slate-400">
                        {sess.framesPlayed === 1 ? "frame" : "frames"}
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      Current Bill
                    </div>
                    <div
                      className={`font-bold tabular-nums ${
                        sess.status === "active" ? "text-sky-300" : "text-amber-300"
                      } ${tvMode ? "text-3xl" : "text-2xl"}`}
                    >
                      {formatNpr(frameTotalPaisa)}
                    </div>
                  </div>
                </div>

                {menuSubtotalPaisa > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>Frames: {formatNpr(framePlayFeePaisa)}</span>
                    <span className="text-amber-300 font-medium">
                      + Menu: {formatNpr(menuSubtotalPaisa)} ({menuItemCount})
                    </span>
                  </div>
                )}

                {!tvMode && (
                  <div className="grid grid-cols-3 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-11 text-sm font-bold"
                      disabled={sess.framesPlayed <= 1}
                      onClick={() => onAdjustFrames(t, -1)}
                      aria-label={`Decrease frames on ${t.name}`}
                    >
                      <Minus className="h-4 w-4" /> -1
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="col-span-2 h-11 text-sm font-bold bg-sky-500 text-slate-950 hover:bg-sky-400"
                      onClick={() => onAdjustFrames(t, 1)}
                      aria-label={`Add 1 frame on ${t.name}`}
                    >
                      <Plus className="h-4 w-4" /> +1 Frame
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <LiveTableTimer
                startedAtMs={startMs}
                ratePerMinutePaisa={sess.ratePerMinutePaisa}
                menuSubtotalPaisa={menuSubtotalPaisa}
                menuItemCount={menuItemCount}
                isActive={sess.status === "active"}
                frozenDurationSeconds={sess.durationSeconds}
                frozenAmountPaisa={sess.currentAmountPaisa}
                tvMode={tvMode}
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-1.5 border-t border-slate-800/70">
              <span>Started {formatNepalTime(sess.startedAt)}</span>
              <div className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                {!tvMode && (
                  <button
                    type="button"
                    onClick={() => onAdjustPlayers(t, -1)}
                    aria-label="Decrease players"
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                )}
                <span className="min-w-[3.5rem] text-center font-semibold text-white">
                  {sess.playerCount} {sess.playerCount === 1 ? "player" : "players"}
                </span>
                {!tvMode && (
                  <button
                    type="button"
                    onClick={() => onAdjustPlayers(t, 1)}
                    aria-label="Increase players"
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800/70 bg-slate-950/50 p-4 flex items-center justify-between">
            <div>
              <div className="font-mono text-2xl font-bold text-slate-600 tabular-nums">
                {isFrameBilling ? "0 Frames" : "00:00:00"}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {isFrameBilling
                  ? `Starts at 1 frame (${formatNpr(t.effectiveRatePerFramePaisa)}/frame)`
                  : `Timer mode (${formatNpr(t.effectiveRatePerMinutePaisa)}/min)`}
              </div>
            </div>
            <span className="text-lg font-semibold text-slate-500 tabular-nums">Rs. 0</span>
          </div>
        )}

        {!tvMode && (
          <div className="flex flex-wrap gap-2 pt-1">
            {t.status === "available" && (
              <>
                <Button size="sm" className="flex-1 h-10" onClick={() => onStart(t)}>
                  <Play className="h-3.5 w-3.5 fill-current" /> Start Game
                </Button>
                <Button size="sm" variant="secondary" className="h-10" onClick={() => onShowQr(t)} title="Show scannable Table QR">
                  <QrCode className="h-4 w-4 text-emerald-400" /> QR
                </Button>
              </>
            )}

            {t.status === "active" && hasEndRequest && (
              <>
                <Button
                  size="sm"
                  variant="default"
                  className="flex-1 h-10 font-bold"
                  onClick={() => onApproveEndGame(t)}
                >
                  <CheckCircle2 className="h-4 w-4" /> Approve End
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10"
                  onClick={() => onOpenMenuModal(t)}
                  title="Open Menu Billing"
                >
                  <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                  Menu{menuItemCount > 0 ? ` (${menuItemCount})` : ""}
                </Button>
                <Button size="sm" variant="secondary" className="h-10" onClick={() => onDismissEndRequest(t)}>
                  <XCircle className="h-4 w-4" /> Dismiss
                </Button>
              </>
            )}

            {t.status === "active" && !hasEndRequest && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10 border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                  onClick={() => onOpenMenuModal(t)}
                  title="Add Food, Drinks & Snacks"
                >
                  <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                  Menu{menuItemCount > 0 ? ` (${menuItemCount})` : ""}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="flex-1 h-10"
                  onClick={() => onOpenEndModal(t)}
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> End Game
                </Button>
                <Button size="sm" variant="secondary" className="h-10" onClick={() => onShowQr(t)} title="Table QR">
                  <QrCode className="h-4 w-4 text-emerald-400" />
                </Button>
              </>
            )}

            {t.status === "awaiting_payment" && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10 border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                  onClick={() => onOpenMenuModal(t)}
                  title="Edit Menu Items"
                >
                  <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                  Menu{menuItemCount > 0 ? ` (${menuItemCount})` : ""}
                </Button>
                <Button
                  size="sm"
                  variant="warning"
                  className="flex-1 h-10 font-bold"
                  onClick={() => onOpenSettleModal(t)}
                >
                  <Banknote className="h-4 w-4" /> Accept Payment
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
});

export const EndGameRequestRow = React.memo(function EndGameRequestRow({
  table: t,
  onApprove,
  onDismiss,
}: {
  table: LiveTableCardData;
  onApprove: (table: LiveTableCardData) => void;
  onDismiss: (table: LiveTableCardData) => void;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 rounded-xl border border-rose-500/45 bg-slate-950/90 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold text-white truncate">{t.name}</div>
          <div className="text-xs text-rose-300">
            Requested at {formatNepalTime(t.activeSession?.endRequestedAt)}
          </div>
        </div>
        <StatusBadge status="suspended" label="Confirm End?" />
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="default" className="flex-1" onClick={() => onApprove(t)}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Approve End Game
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onDismiss(t)}>
          <XCircle className="h-3.5 w-3.5" /> Dismiss
        </Button>
      </div>
    </div>
  );
});

export const PaymentQueueRow = React.memo(function PaymentQueueRow({
  table: t,
  onAcceptPay,
}: {
  table: LiveTableCardData;
  onAcceptPay: (table: LiveTableCardData) => void;
}) {
  const sess = t.activeSession;
  const isFrameBilling = sess?.billingType === "frame";
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-slate-950/85 p-3.5">
      <div className="min-w-0">
        <div className="font-bold text-white truncate">{t.name}</div>
        <div className="text-xs text-slate-400">
          {isFrameBilling
            ? `${sess?.framesPlayed ?? 1} ${(sess?.framesPlayed ?? 1) === 1 ? "frame" : "frames"}`
            : formatDurationReadable(sess?.durationSeconds ?? 0)}{" "}
          {(sess?.menuSubtotalPaisa ?? 0) > 0 && `• Menu ${formatNpr(sess?.menuSubtotalPaisa ?? 0)}`}
        </div>
      </div>
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="text-base sm:text-lg font-bold text-amber-300 tabular-nums">
          {formatNpr(sess?.currentAmountPaisa ?? 0)}
        </span>
        <Button size="sm" variant="warning" onClick={() => onAcceptPay(t)}>
          Accept Pay
        </Button>
      </div>
    </div>
  );
});
