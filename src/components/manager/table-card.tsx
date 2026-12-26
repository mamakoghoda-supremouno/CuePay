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
  XCircle,
} from "lucide-react";
import { LiveTableTimer } from "@/components/live-table-timer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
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
  onShowQr: (table: LiveTableCardData) => void;
  onAdjustPlayers: (table: LiveTableCardData, delta: number) => void;
}

/**
 * Memoized Snooker Table Card.
 * Live ticking happens strictly inside <LiveTableTimer />, keeping card chrome & buttons completely static.
 */
export const TableCard = React.memo(function TableCard({
  table: t,
  tvMode,
  onStart,
  onApproveEndGame,
  onDismissEndRequest,
  onOpenEndModal,
  onOpenSettleModal,
  onShowQr,
  onAdjustPlayers,
}: TableCardProps) {
  const sess = t.activeSession;
  const hasEndRequest = Boolean(t.status === "active" && sess?.endRequestedAt);
  const startMs = sess
    ? typeof sess.startedAtMs === "number" && Number.isFinite(sess.startedAtMs)
      ? sess.startedAtMs
      : new Date(sess.startedAt).getTime()
    : 0;

  return (
    <Card
      className={`overflow-hidden transition-colors duration-150 ${
        hasEndRequest
          ? "border-2 border-rose-500 bg-rose-950/20 ring-2 ring-rose-500/30"
          : t.status === "active"
          ? "border-sky-500/50 bg-slate-900/95"
          : t.status === "awaiting_payment"
          ? "border-amber-500/60 bg-amber-950/20"
          : "border-slate-800/90 hover:border-slate-700"
      }`}
    >
      <CardContent className={tvMode ? "p-6 space-y-5" : "p-5 space-y-4"}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-800 font-mono text-sm font-bold text-emerald-400">
                {t.tableNumber}
              </span>
              <h3 className={tvMode ? "text-2xl font-bold text-white" : "text-lg font-bold text-white"}>
                {t.name}
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-1.5">
              <span>
                {formatNpr(t.effectiveRatePerMinutePaisa)}/min • {formatNpr(t.effectiveHourlyRatePaisa)}/hr
              </span>
              {t.customRatePerMinutePaisa !== null && (
                <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-amber-300">
                  Custom
                </span>
              )}
            </p>
          </div>
          {hasEndRequest ? (
            <StatusBadge status="suspended" label="End Requested!" />
          ) : (
            <StatusBadge status={t.status} />
          )}
        </div>

        {hasEndRequest && (
          <div className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>Player tapped End Game — timer still running until you confirm.</span>
          </div>
        )}

        {sess ? (
          <div
            className={`rounded-2xl border p-4 space-y-3 ${
              t.status === "awaiting_payment"
                ? "border-amber-500/40 bg-amber-500/10"
                : hasEndRequest
                ? "border-rose-500/45 bg-slate-950/90"
                : "border-slate-800 bg-slate-950/85"
            }`}
          >
            <LiveTableTimer
              startedAtMs={startMs}
              ratePerMinutePaisa={sess.ratePerMinutePaisa}
              isActive={sess.status === "active"}
              frozenDurationSeconds={sess.durationSeconds}
              frozenAmountPaisa={sess.currentAmountPaisa}
              tvMode={tvMode}
            />

            <div className="flex items-center justify-between text-xs text-slate-400 pt-1 border-t border-slate-800/70">
              <span>Started {formatNepalTime(sess.startedAt)}</span>
              <div className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                {!tvMode && (
                  <button
                    type="button"
                    onClick={() => onAdjustPlayers(t, -1)}
                    aria-label="Decrease players"
                    className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700"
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
                    className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700"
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
              <div className="font-mono text-2xl font-bold text-slate-600 tabular-nums">00:00:00</div>
              <div className="text-xs text-slate-500 mt-0.5">Ready for QR scan or counter start</div>
            </div>
            <span className="text-lg font-semibold text-slate-500 tabular-nums">Rs. 0</span>
          </div>
        )}

        {!tvMode && (
          <div className="flex flex-wrap gap-2 pt-1">
            {t.status === "available" && (
              <>
                <Button size="sm" className="flex-1" onClick={() => onStart(t)}>
                  <Play className="h-3.5 w-3.5 fill-current" /> Start Game
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onShowQr(t)} title="Show scannable Table QR">
                  <QrCode className="h-4 w-4 text-emerald-400" /> QR
                </Button>
              </>
            )}

            {t.status === "active" && hasEndRequest && (
              <>
                <Button
                  size="sm"
                  variant="default"
                  className="flex-1 font-bold"
                  onClick={() => onApproveEndGame(t)}
                >
                  <CheckCircle2 className="h-4 w-4" /> Approve End Game
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onDismissEndRequest(t)}>
                  <XCircle className="h-4 w-4" /> Dismiss
                </Button>
              </>
            )}

            {t.status === "active" && !hasEndRequest && (
              <>
                <Button
                  size="sm"
                  variant="destructive"
                  className="flex-1"
                  onClick={() => onOpenEndModal(t)}
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> End Game
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onShowQr(t)} title="Table QR">
                  <QrCode className="h-4 w-4 text-emerald-400" /> QR
                </Button>
              </>
            )}

            {t.status === "awaiting_payment" && (
              <Button
                size="sm"
                variant="warning"
                className="flex-1 font-bold"
                onClick={() => onOpenSettleModal(t)}
              >
                <Banknote className="h-4 w-4" /> Accept Payment
              </Button>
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
      <div className="flex items-center justify-between">
        <div>
          <div className="font-bold text-white">{t.name}</div>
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
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-slate-950/85 p-3.5">
      <div>
        <div className="font-bold text-white">{t.name}</div>
        <div className="text-xs text-slate-400">
          {formatDurationReadable(t.activeSession?.durationSeconds ?? 0)} •{" "}
          {t.activeSession?.playerCount ?? 2} players
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-lg font-bold text-amber-300 tabular-nums">
          {formatNpr(t.activeSession?.currentAmountPaisa ?? 0)}
        </span>
        <Button size="sm" variant="warning" onClick={() => onAcceptPay(t)}>
          Accept Pay
        </Button>
      </div>
    </div>
  );
});
