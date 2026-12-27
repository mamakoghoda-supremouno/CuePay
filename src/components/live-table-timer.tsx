"use client";

import React, { useEffect, useState } from "react";
import { calculatePayAsYouGoBill } from "@/lib/billing";
import { getSyncedNow } from "@/lib/clock-sync";
import { formatDurationHMS, formatNpr } from "@/lib/money";

/**
 * Shared single-rAF clock subscriber:
 * Even with 20+ active tables, only ONE requestAnimationFrame loop runs,
 * and each isolated timer leaf re-renders ONLY when its integer second flips.
 */
type ClockListener = (nowMs: number) => void;
const clockListeners = new Set<ClockListener>();
let sharedRafId = 0;
let lastBroadcastTick = -1;

function runSharedClockLoop() {
  if (clockListeners.size === 0) {
    sharedRafId = 0;
    return;
  }
  const now = getSyncedNow();
  // Check at ~100ms cadence so second boundaries align within ~100ms across desktop & mobile
  const tick = Math.floor(now / 100);
  if (tick !== lastBroadcastTick) {
    lastBroadcastTick = tick;
    clockListeners.forEach((fn) => fn(now));
  }
  sharedRafId = requestAnimationFrame(runSharedClockLoop);
}

function subscribeSyncedClock(listener: ClockListener): () => void {
  clockListeners.add(listener);
  if (!sharedRafId && typeof window !== "undefined") {
    sharedRafId = requestAnimationFrame(runSharedClockLoop);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && sharedRafId) {
      cancelAnimationFrame(sharedRafId);
      sharedRafId = 0;
      lastBroadcastTick = -1;
    }
  };
}

function useLiveElapsedSeconds(startedAtMs: number, active: boolean, frozenSeconds?: number): number {
  const compute = () =>
    active
      ? Math.floor(Math.max(0, getSyncedNow() - startedAtMs) / 1000)
      : frozenSeconds ?? 0;

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(compute);

  useEffect(() => {
    setElapsedSeconds(compute());
    if (!active) return;

    return subscribeSyncedClock((nowMs) => {
      const nextSec = Math.floor(Math.max(0, nowMs - startedAtMs) / 1000);
      setElapsedSeconds((prev) => (prev === nextSec ? prev : nextSec));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAtMs, active, frozenSeconds]);

  return elapsedSeconds;
}

export interface LiveTableTimerProps {
  startedAtMs: number;
  ratePerMinutePaisa: number;
  menuSubtotalPaisa?: number;
  menuItemCount?: number;
  isActive: boolean;
  frozenDurationSeconds?: number;
  frozenAmountPaisa?: number;
  tvMode?: boolean;
}

/**
 * Isolated memoized live timer + NPR bill row for Manager table cards.
 * Only these digits re-render once per second; surrounding cards, buttons, and modals never re-render.
 */
export const LiveTableTimer = React.memo(function LiveTableTimer({
  startedAtMs,
  ratePerMinutePaisa,
  menuSubtotalPaisa = 0,
  menuItemCount = 0,
  isActive,
  frozenDurationSeconds = 0,
  frozenAmountPaisa = 0,
  tvMode = false,
}: LiveTableTimerProps) {
  const elapsedSec = useLiveElapsedSeconds(startedAtMs, isActive, frozenDurationSeconds);

  const playAmountPaisa = isActive
    ? calculatePayAsYouGoBill({ ratePerMinutePaisa }, elapsedSec).totalPaisa
    : Math.max(0, frozenAmountPaisa - menuSubtotalPaisa);

  const totalAmountPaisa = isActive ? playAmountPaisa + menuSubtotalPaisa : frozenAmountPaisa;

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={`font-mono font-bold tracking-tight text-white tabular-nums ${
            tvMode ? "text-4xl" : "text-2xl sm:text-3xl"
          }`}
        >
          {formatDurationHMS(elapsedSec)}
        </span>
        <span
          className={`font-bold tabular-nums ${
            isActive ? "text-emerald-400" : "text-amber-300"
          } ${tvMode ? "text-3xl" : "text-xl sm:text-2xl"}`}
        >
          {formatNpr(totalAmountPaisa)}
        </span>
      </div>
      {menuSubtotalPaisa > 0 && (
        <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
          <span>Play: {formatNpr(playAmountPaisa)}</span>
          <span className="text-amber-300 font-medium">
            + Menu: {formatNpr(menuSubtotalPaisa)} ({menuItemCount})
          </span>
        </div>
      )}
    </div>
  );
});

export interface LiveSessionHeroProps {
  startedAtMs: number;
  ratePerMinutePaisa: number;
  menuSubtotalPaisa?: number;
}

/**
 * Isolated memoized live timer + live bill badge for the Player active session screen.
 */
export const LiveSessionHero = React.memo(function LiveSessionHero({
  startedAtMs,
  ratePerMinutePaisa,
  menuSubtotalPaisa = 0,
}: LiveSessionHeroProps) {
  const elapsedSec = useLiveElapsedSeconds(startedAtMs, true);
  const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa }, elapsedSec);
  const grandTotal = bill.totalPaisa + menuSubtotalPaisa;

  return (
    <>
      <div>
        <div className="text-xs uppercase tracking-widest text-slate-400">Elapsed Time</div>
        <div className="mt-1 font-mono text-5xl sm:text-6xl font-bold tracking-tight text-white tabular-nums">
          {formatDurationHMS(elapsedSec)}
        </div>
      </div>

      <div className="inline-flex flex-col items-center rounded-2xl border border-emerald-500/35 bg-slate-950/85 px-7 py-3.5">
        <span className="text-[11px] uppercase tracking-wider text-slate-400">Live Bill</span>
        <span className="text-4xl font-bold text-emerald-400 tabular-nums mt-0.5">
          {formatNpr(grandTotal)}
        </span>
        <span className="text-[11px] text-slate-400 mt-0.5">
          {bill.breakdownText}
          {menuSubtotalPaisa > 0 ? ` • Menu ${formatNpr(menuSubtotalPaisa)}` : ""}
        </span>
      </div>
    </>
  );
});

/**
 * Isolated memoized summary row inside the Player's "Request End Game?" modal.
 */
export const LiveSessionSummaryRow = React.memo(function LiveSessionSummaryRow({
  startedAtMs,
  ratePerMinutePaisa,
  menuSubtotalPaisa = 0,
}: LiveSessionHeroProps) {
  const elapsedSec = useLiveElapsedSeconds(startedAtMs, true);
  const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa }, elapsedSec);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 flex items-center justify-between">
      <div>
        <div className="text-xs text-slate-400">Elapsed Time</div>
        <div className="font-mono text-lg font-bold text-white tabular-nums">
          {formatDurationHMS(elapsedSec)}
        </div>
      </div>
      <div className="text-right">
        <div className="text-xs text-slate-400">Current Total</div>
        <div className="text-xl font-bold text-emerald-400 tabular-nums">
          {formatNpr(bill.totalPaisa + menuSubtotalPaisa)}
        </div>
      </div>
    </div>
  );
});
