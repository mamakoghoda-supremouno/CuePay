"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCircle2,
  Minus,
  Pencil,
  Play,
  Plus,
  QrCode,
  Square,
  Users,
  UtensilsCrossed,
  X,
  XCircle,
} from "lucide-react";
import { LiveTableTimer } from "@/components/live-table-timer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { calculatePoolFrameBill, formatTableModeRateLabel, resolveTableBillingType } from "@/lib/billing";
import { formatDurationReadable, formatNepalTime, formatNpr, paisaToRupees } from "@/lib/money";
import type { LiveTableCardData, TableBillingType, TableMode } from "@/lib/types";

export interface TableCardConfigPatch {
  tableId: string;
  name?: string;
  mode?: TableMode;
  ratePerMin?: number | null;
  ratePerFrame?: number | null;
}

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
  onUpdateTableConfig?: (patch: TableCardConfigPatch) => Promise<void> | void;
}

function formatRateStr(paisa: number): string {
  const rs = paisaToRupees(paisa);
  if (!Number.isFinite(rs) || rs < 0) return "0";
  return Number.isInteger(rs) ? String(rs) : String(Math.round(rs * 100) / 100);
}

/**
 * Memoized Snooker & Pool Table Card with direct On-Card Controls:
 * - Inline editable Table Name + Show QR button
 * - Snooker / Pool dropdown right on the card
 * - Mutually exclusive Rate/min (NPR) or Rate/frame (NPR) input allowing 0, decimals, empty editing, Backspace & Ctrl+A
 * - Instant save to Cloud Firestore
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
  onUpdateTableConfig,
}: TableCardProps) {
  const sess = t.activeSession;
  const activeMode = sess ? sess.mode : t.mode;
  const isPool = activeMode === "pool";
  const resolvedBilling: TableBillingType = sess
    ? sess.billingType
    : t.billingType || resolveTableBillingType(t);
  const isFrameBilling = resolvedBilling === "frame";
  const hasEndRequest = Boolean(t.status === "active" && sess?.endRequestedAt);
  const startMs = sess
    ? typeof sess.startedAtMs === "number" && Number.isFinite(sess.startedAtMs)
      ? sess.startedAtMs
      : new Date(sess.startedAt).getTime()
    : 0;

  // Inline table name editing
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(t.name);

  // Local on-card billing rate field (supports "minute" or "frame", allows 0, decimals, empty while editing)
  const [rateFieldType, setRateFieldType] = useState<TableBillingType>(resolvedBilling);
  const [rateDraft, setRateDraft] = useState<string>(() =>
    resolvedBilling === "frame"
      ? formatRateStr(t.effectiveRatePerFramePaisa)
      : formatRateStr(t.effectiveRatePerMinutePaisa)
  );
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    setNameDraft(t.name);
  }, [t.name]);

  useEffect(() => {
    const nextType = t.billingType || resolveTableBillingType(t);
    setRateFieldType(nextType);
    setRateDraft(
      nextType === "frame"
        ? formatRateStr(t.effectiveRatePerFramePaisa)
        : formatRateStr(t.effectiveRatePerMinutePaisa)
    );
  }, [t.billingType, t.mode, t.customRatePerMinutePaisa, t.customRatePerFramePaisa, t.effectiveRatePerMinutePaisa, t.effectiveRatePerFramePaisa]);

  async function saveNameInline() {
    const trimmed = nameDraft.trim();
    setEditingName(false);
    if (!trimmed || trimmed === t.name || !onUpdateTableConfig) {
      setNameDraft(t.name);
      return;
    }
    setSavingConfig(true);
    try {
      await onUpdateTableConfig({ tableId: t.id, name: trimmed });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleModeChange(nextMode: TableMode) {
    if (!onUpdateTableConfig || nextMode === t.mode) return;
    const nextType: TableBillingType = nextMode === "pool" ? "frame" : "minute";
    const nextRatePaisa =
      nextType === "frame" ? t.effectiveRatePerFramePaisa : t.effectiveRatePerMinutePaisa;
    const nextRateRupees = paisaToRupees(nextRatePaisa);
    setRateFieldType(nextType);
    setRateDraft(formatRateStr(nextRatePaisa));
    setSavingConfig(true);
    try {
      await onUpdateTableConfig({
        tableId: t.id,
        mode: nextMode,
        ratePerMin: nextType === "minute" ? nextRateRupees : null,
        ratePerFrame: nextType === "frame" ? nextRateRupees : null,
      });
    } finally {
      setSavingConfig(false);
    }
  }

  async function commitRateDraft(targetType: TableBillingType = rateFieldType) {
    if (!onUpdateTableConfig) return;
    const trimmed = rateDraft.trim();
    if (trimmed === "") {
      // Restore current value if left empty on blur
      setRateDraft(
        targetType === "frame"
          ? formatRateStr(t.effectiveRatePerFramePaisa)
          : formatRateStr(t.effectiveRatePerMinutePaisa)
      );
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    const cleanVal = Math.round(parsed * 100) / 100;
    const currentVal =
      targetType === "frame"
        ? paisaToRupees(t.effectiveRatePerFramePaisa)
        : paisaToRupees(t.effectiveRatePerMinutePaisa);
    const alreadySameBilling = resolvedBilling === targetType;
    const alreadyHasExplicitZero =
      targetType === "frame"
        ? t.customRatePerFramePaisa !== null
        : t.customRatePerMinutePaisa !== null;

    if (alreadySameBilling && alreadyHasExplicitZero && Math.abs(cleanVal - currentVal) < 0.001) {
      return;
    }

    setSavingConfig(true);
    try {
      await onUpdateTableConfig({
        tableId: t.id,
        mode: t.mode,
        ratePerMin: targetType === "minute" ? cleanVal : null,
        ratePerFrame: targetType === "frame" ? cleanVal : null,
      });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleSwitchRateBasis() {
    if (!onUpdateTableConfig) return;
    const nextType: TableBillingType = rateFieldType === "frame" ? "minute" : "frame";
    const nextRatePaisa =
      nextType === "frame" ? t.effectiveRatePerFramePaisa : t.effectiveRatePerMinutePaisa;
    const nextVal = paisaToRupees(nextRatePaisa);
    setRateFieldType(nextType);
    setRateDraft(formatRateStr(nextRatePaisa));
    setSavingConfig(true);
    try {
      await onUpdateTableConfig({
        tableId: t.id,
        mode: t.mode,
        ratePerMin: nextType === "minute" ? nextVal : null,
        ratePerFrame: nextType === "frame" ? nextVal : null,
      });
    } finally {
      setSavingConfig(false);
    }
  }

  const menuItemCount = sess?.menuItems?.length ?? 0;
  const menuSubtotalPaisa = sess?.menuSubtotalPaisa ?? 0;
  const framePlayFeePaisa =
    sess && isFrameBilling
      ? calculatePoolFrameBill(sess.ratePerFramePaisa, sess.framesPlayed).totalPaisa
      : 0;
  const frameTotalPaisa = framePlayFeePaisa + menuSubtotalPaisa;

  const modeRateSummary = formatTableModeRateLabel({
    mode: activeMode,
    billingType: resolvedBilling,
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
      <CardContent className={tvMode ? "p-6 space-y-5" : "p-4 sm:p-5 space-y-3.5"}>
        {/* Top Row: Table # + Editable Name + Status Badge */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-800 font-mono text-sm font-bold text-emerald-400">
                {t.tableNumber}
              </span>

              {editingName && !tvMode ? (
                <div className="flex items-center gap-1 min-w-0 flex-1">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveNameInline();
                      if (e.key === "Escape") {
                        setNameDraft(t.name);
                        setEditingName(false);
                      }
                    }}
                    autoFocus
                    maxLength={60}
                    aria-label={`Edit name for table ${t.tableNumber}`}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-emerald-500 bg-slate-950 px-2 text-sm font-bold text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void saveNameInline()}
                    aria-label="Save table name"
                    className="rounded-lg bg-emerald-500 p-1.5 text-slate-950 hover:bg-emerald-400"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(t.name);
                      setEditingName(false);
                    }}
                    aria-label="Cancel edit name"
                    className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3
                    className={
                      tvMode
                        ? "text-2xl font-bold text-white truncate"
                        : "text-base sm:text-lg font-bold text-white truncate"
                    }
                  >
                    {t.name}
                  </h3>
                  {!tvMode && onUpdateTableConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(t.name);
                        setEditingName(true);
                      }}
                      title="Rename table"
                      aria-label={`Rename ${t.name}`}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-1.5">
              <span>{modeRateSummary}</span>
              {savingConfig && <span className="text-emerald-400 font-semibold">• Saving...</span>}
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

        {/* Direct On-Card Mode & Rate Controls (Always easy to edit without leaving the grid) */}
        {!tvMode && onUpdateTableConfig && (
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-2.5 space-y-2">
            <div className="grid grid-cols-12 gap-2 items-end">
              <div className="col-span-5">
                <label
                  htmlFor={`card-mode-${t.id}`}
                  className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1"
                >
                  Game Type
                </label>
                <select
                  id={`card-mode-${t.id}`}
                  value={t.mode}
                  disabled={savingConfig || Boolean(sess)}
                  onChange={(e) => void handleModeChange(e.target.value as TableMode)}
                  className="h-8 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none disabled:opacity-60"
                >
                  <option value="snooker">Snooker</option>
                  <option value="pool">Pool</option>
                </select>
              </div>

              <div className="col-span-7">
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor={`card-rate-${t.id}`}
                    className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    {rateFieldType === "frame" ? "Rate/frame (NPR)" : "Rate/min (NPR)"}
                  </label>
                  {!sess && (
                    <button
                      type="button"
                      onClick={() => void handleSwitchRateBasis()}
                      className="text-[10px] font-semibold text-sky-400 hover:underline"
                      title="Switch between per-minute timer and per-frame billing"
                    >
                      {rateFieldType === "frame" ? "Use /min" : "Use /frame"}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <input
                    id={`card-rate-${t.id}`}
                    type="text"
                    inputMode="decimal"
                    disabled={savingConfig || Boolean(sess)}
                    value={rateDraft}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9.]/g, "");
                      const dotParts = raw.split(".");
                      const cleaned =
                        dotParts.length > 2
                          ? `${dotParts[0]}.${dotParts.slice(1).join("")}`
                          : raw;
                      setRateDraft(cleaned);
                    }}
                    onBlur={() => void commitRateDraft()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="0"
                    className="h-8 min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60 tabular-nums"
                  />
                  {!sess && (
                    <button
                      type="button"
                      disabled={savingConfig}
                      onClick={() => void commitRateDraft()}
                      title="Save rate"
                      aria-label={`Save rate for ${t.name}`}
                      className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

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
          <div className="rounded-2xl border border-slate-800/70 bg-slate-950/50 p-3.5 flex items-center justify-between">
            <div>
              <div className="font-mono text-xl font-bold text-slate-500 tabular-nums">
                {isFrameBilling ? "0 Frames" : "00:00:00"}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {isFrameBilling
                  ? `Starts at 1 frame (${formatNpr(t.effectiveRatePerFramePaisa)}/frame)`
                  : `Timer mode (${formatNpr(t.effectiveRatePerMinutePaisa)}/min)`}
              </div>
            </div>
            <span className="text-base font-semibold text-slate-500 tabular-nums">Rs. 0</span>
          </div>
        )}

        {!tvMode && (
          <div className="flex flex-wrap gap-2 pt-0.5">
            {t.status === "available" && (
              <>
                <Button size="sm" className="flex-1 h-10" onClick={() => onStart(t)}>
                  <Play className="h-3.5 w-3.5 fill-current" /> Start Game
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-10"
                  onClick={() => onShowQr(t)}
                  title="Show & download scannable Table QR"
                >
                  <QrCode className="h-4 w-4 text-emerald-400" /> Show QR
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
                <Button size="sm" variant="secondary" className="h-10" onClick={() => onShowQr(t)} title="Show Table QR">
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
