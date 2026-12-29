"use client";

import React, { useEffect, useState } from "react";
import { Minus, Plus, RotateCcw, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";

interface SnookerScoreState {
  p1Name: string;
  p2Name: string;
  p1Score: number;
  p2Score: number;
}

const DEFAULT_STATE: SnookerScoreState = {
  p1Name: "Player 1",
  p2Name: "Player 2",
  p1Score: 0,
  p2Score: 0,
};

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(147, Math.round(v)));
}

/**
 * Live Snooker Scoreboard (Player 1 vs Player 2):
 * - Editable player names
 * - Bidirectional 0–147 range sliders (slide right to add, left to subtract fouls)
 * - Compact - / + thumb buttons
 * - Reset Frame Scores button (sets both to 0 without ending billing)
 * - Persists to localStorage so refreshes preserve live frame scores
 */
export const SnookerScoreboard = React.memo(function SnookerScoreboard({
  storageKey,
}: {
  storageKey: string;
}) {
  const fullKey = `cuepay_snooker_scores_v1_${storageKey}`;
  const [state, setState] = useState<SnookerScoreState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(fullKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SnookerScoreState>;
        setState({
          p1Name: typeof parsed.p1Name === "string" && parsed.p1Name.trim() ? parsed.p1Name : "Player 1",
          p2Name: typeof parsed.p2Name === "string" && parsed.p2Name.trim() ? parsed.p2Name : "Player 2",
          p1Score: clampScore(Number(parsed.p1Score ?? 0)),
          p2Score: clampScore(Number(parsed.p2Score ?? 0)),
        });
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, [fullKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(fullKey, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [fullKey, hydrated, state]);

  const diff = state.p1Score - state.p2Score;

  return (
    <div className="rounded-2xl border border-emerald-500/35 bg-slate-950/85 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
          <Trophy className="h-4 w-4 text-emerald-400" />
          Live Snooker Scoreboard
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-7 px-2.5 text-[11px]"
          onClick={() =>
            setState((prev) => ({
              ...prev,
              p1Score: 0,
              p2Score: 0,
            }))
          }
        >
          <RotateCcw className="h-3 w-3" /> Reset Frame Scores
        </Button>
      </div>

      {/* Player 1 */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <input
            type="text"
            value={state.p1Name}
            onChange={(e) => setState((prev) => ({ ...prev, p1Name: e.target.value }))}
            aria-label="Player 1 name"
            maxLength={32}
            placeholder="Player 1"
            className="h-8 min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 text-xs font-bold text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <div className="font-mono text-2xl font-extrabold text-emerald-400 tabular-nums min-w-[3rem] text-right">
            {state.p1Score}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setState((prev) => ({ ...prev, p1Score: clampScore(prev.p1Score - 1) }))
            }
            aria-label="Decrease Player 1 score"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-white hover:bg-slate-700 active:scale-95 transition"
          >
            <Minus className="h-4 w-4" />
          </button>

          <input
            type="range"
            min={0}
            max={147}
            step={1}
            value={state.p1Score}
            onChange={(e) =>
              setState((prev) => ({ ...prev, p1Score: clampScore(Number(e.target.value)) }))
            }
            aria-label="Player 1 score slider (0 to 147)"
            className="h-2.5 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-emerald-400"
          />

          <button
            type="button"
            onClick={() =>
              setState((prev) => ({ ...prev, p1Score: clampScore(prev.p1Score + 1) }))
            }
            aria-label="Increase Player 1 score"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 active:scale-95 transition"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Player 2 */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <input
            type="text"
            value={state.p2Name}
            onChange={(e) => setState((prev) => ({ ...prev, p2Name: e.target.value }))}
            aria-label="Player 2 name"
            maxLength={32}
            placeholder="Player 2"
            className="h-8 min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 text-xs font-bold text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <div className="font-mono text-2xl font-extrabold text-sky-400 tabular-nums min-w-[3rem] text-right">
            {state.p2Score}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setState((prev) => ({ ...prev, p2Score: clampScore(prev.p2Score - 1) }))
            }
            aria-label="Decrease Player 2 score"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-white hover:bg-slate-700 active:scale-95 transition"
          >
            <Minus className="h-4 w-4" />
          </button>

          <input
            type="range"
            min={0}
            max={147}
            step={1}
            value={state.p2Score}
            onChange={(e) =>
              setState((prev) => ({ ...prev, p2Score: clampScore(Number(e.target.value)) }))
            }
            aria-label="Player 2 score slider (0 to 147)"
            className="h-2.5 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-sky-400"
          />

          <button
            type="button"
            onClick={() =>
              setState((prev) => ({ ...prev, p2Score: clampScore(prev.p2Score + 1) }))
            }
            aria-label="Increase Player 2 score"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30 active:scale-95 transition"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Live Lead Indicator */}
      <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
        <span>Slide right to add points • left for fouls (0–147)</span>
        <span className="font-semibold text-slate-200">
          {diff === 0
            ? "Scores Level"
            : diff > 0
            ? `${state.p1Name || "Player 1"} +${diff}`
            : `${state.p2Name || "Player 2"} +${Math.abs(diff)}`}
        </span>
      </div>
    </div>
  );
});
