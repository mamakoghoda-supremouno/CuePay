"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Clock, Minus, Play, Plus, Users } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { SnookerScoreboard } from "@/components/snooker-scoreboard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatNpr } from "@/lib/money";

interface PlayLandingData {
  serverTime: string;
  clubName: string;
  clubSlug: string;
  table: {
    id: string;
    tableCode: string;
    tableNumber: number;
    name: string;
    mode?: "snooker" | "pool";
    billingType?: "minute" | "frame";
    status: "available" | "active" | "awaiting_payment";
    ratePerMinutePaisa: number;
    hourlyRatePaisa: number;
    ratePerFramePaisa?: number;
  };
  resumableSessionId: string | null;
  isSessionOwner: boolean;
}

export default function PlayerQrLandingPage() {
  const params = useParams<{ clubSlug: string; tableId: string }>();
  const router = useRouter();

  const [data, setData] = useState<PlayLandingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playerCount, setPlayerCount] = useState(2);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch(`/api/public/play/${params.clubSlug}/${params.tableId}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Table not found");
      } else {
        setData(json);
        setError(null);
      }
    } catch {
      setError("Network error. Please reload.");
    } finally {
      setLoading(false);
    }
  }, [params.clubSlug, params.tableId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleStartGame() {
    if (!data || starting) return;
    setStartError(null);
    setStarting(true);
    try {
      const res = await fetch("/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableId: data.table.id,
          clubSlug: data.clubSlug,
          playerCount,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStartError(json.error || "Could not start game");
        loadData();
        return;
      }
      try {
        localStorage.setItem(`cuepay_token_${json.session.id}`, json.sessionToken);
      } catch {
        // ignore storage errors
      }
      router.push(`/session/${json.session.id}`);
    } catch {
      setStartError("Network error starting game. Please retry.");
    } finally {
      setStarting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="h-10 w-10 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-400">Loading table...</p>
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
              <AlertTriangle className="h-5 w-5" /> Table Not Found
            </CardTitle>
            <CardDescription>{error || "Please scan a valid table QR code."}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const isAvailable = data.table.status === "available";
  const tableMode = data.table.mode === "pool" ? "pool" : "snooker";
  const isFrameBilling =
    data.table.billingType ? data.table.billingType === "frame" : tableMode === "pool";

  return (
    <div className="min-h-screen flex flex-col items-center justify-between p-4 py-8">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-center">
          <BrandLogo href={`/play/${data.clubSlug}/${data.table.tableCode}`} subtitle={data.clubName} />
        </div>

        <Card className="overflow-hidden border-slate-700/80 shadow-2xl">
          <div className="bg-gradient-to-br from-emerald-500/15 via-slate-900 to-slate-900 p-6 border-b border-slate-800">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">{data.clubName}</p>
                <div className="flex items-center gap-2 flex-wrap mt-1">
                  <h1 className="text-3xl font-bold text-white">{data.table.name}</h1>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                      tableMode === "pool"
                        ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    {tableMode === "pool" ? "Pool" : "Snooker"}
                  </span>
                </div>
              </div>
              <StatusBadge status={data.table.status} />
            </div>
          </div>

          <CardContent className="p-6 space-y-5">
            {/* Sync with Active / Awaiting Payment Session (whether started by player OR by club manager!) */}
            {data.resumableSessionId && (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <Clock className="h-4 w-4 animate-pulse" />
                  {data.table.status === "awaiting_payment"
                    ? "Game ended — View bill & Payment QR"
                    : isFrameBilling
                    ? "Frame game is currently live on this table"
                    : "Game is currently live on this table"}
                </div>
                <Button
                  className="w-full h-11"
                  onClick={() => router.push(`/session/${data.resumableSessionId}`)}
                >
                  {data.table.status === "awaiting_payment"
                    ? "Open Checkout & Payment QR"
                    : isFrameBilling
                    ? "Open Live Frame Arena"
                    : "Open Live Synced Timer"}{" "}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            )}

            {/* Mode-Aware Rate Box (Rate / min timer arena OR Rate / frame counter arena) */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/75 p-5 space-y-3">
              {isFrameBilling ? (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                      {tableMode === "pool" ? "Pool Frame Rate" : "Frame Rate"}
                    </span>
                    <div className="text-right">
                      <span className="text-3xl font-bold text-sky-400 tabular-nums">
                        {formatNpr(data.table.ratePerFramePaisa ?? 5000)}
                      </span>
                      <span className="text-xs text-slate-400"> / frame</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs text-slate-300">
                    <span>Billed per frame played (no timer)</span>
                    <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                      Frame Arena
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                      {tableMode === "pool" ? "Pool Timer Rate" : "Pay-As-You-Go Rate"}
                    </span>
                    <div className="text-right">
                      <span className="text-3xl font-bold text-emerald-400 tabular-nums">
                        {formatNpr(data.table.ratePerMinutePaisa)}
                      </span>
                      <span className="text-xs text-slate-400"> / min</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs text-slate-300">
                    <span>{formatNpr(data.table.hourlyRatePaisa)} / hour</span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                      Live Timer Arena
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Live Snooker Scoreboard (Player 1 vs Player 2, 0–147 sliders) */}
            {tableMode === "snooker" && (
              <SnookerScoreboard storageKey={`table_${data.table.id}`} />
            )}

            {startError && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-sm text-rose-300">
                {startError}
              </div>
            )}

            {isAvailable ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
                  <div className="flex items-center gap-2 text-sm text-slate-300">
                    <Users className="h-4 w-4 text-emerald-400" />
                    <span>Players</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setPlayerCount((c) => Math.max(1, c - 1))}
                      aria-label="Decrease players"
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-white hover:bg-slate-700"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-6 text-center font-bold text-white tabular-nums">{playerCount}</span>
                    <button
                      type="button"
                      onClick={() => setPlayerCount((c) => Math.min(20, c + 1))}
                      aria-label="Increase players"
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-white hover:bg-slate-700"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <Button
                  size="lg"
                  className="w-full h-14 text-lg font-bold shadow-xl shadow-emerald-500/20"
                  disabled={starting}
                  onClick={handleStartGame}
                >
                  <Play className="h-5 w-5 fill-current" />
                  {starting ? "Starting..." : "Start Game"}
                </Button>
              </div>
            ) : !data.resumableSessionId ? (
              <div className="rounded-2xl border border-slate-700 bg-slate-950/80 p-5 text-center space-y-2.5">
                <p className="text-sm font-semibold text-white">
                  {data.table.status === "awaiting_payment"
                    ? `${data.table.name} is awaiting payment confirmation.`
                    : `${data.table.name} is currently in use.`}
                </p>
                <Button variant="secondary" size="sm" onClick={loadData}>
                  Refresh Status
                </Button>
              </div>
            ) : null}

            <div className="text-center text-[11px] text-slate-500 pt-1">
              No login required • Synced live with counter • Easy QR or Cash checkout
            </div>
          </CardContent>
        </Card>
      </div>

      <footer className="mt-8 text-center text-xs text-slate-500">
        CuePay • All-purpose app for snooker and pool houses
      </footer>
    </div>
  );
}
