"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Contrast, Moon, Sun } from "lucide-react";
import type { ThemeMode } from "@/lib/types";

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (next: ThemeMode, persistToServer?: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => {},
});

const STORAGE_KEY = "cuepay_theme_mode";
const LEGACY_STORAGE_KEY = "qpay_theme_mode";

function applyThemeClass(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.classList.remove("theme-dark", "theme-gray", "theme-light", "dark");
  el.classList.add(`theme-${mode}`);
  if (mode !== "light") {
    el.classList.add("dark");
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("dark");

  useEffect(() => {
    let initial: ThemeMode = "dark";
    try {
      const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      if (saved === "dark" || saved === "gray" || saved === "light") {
        initial = saved;
      }
    } catch {
      // ignore storage errors
    }
    setThemeState(initial);
    applyThemeClass(initial);

    // Sync server-persisted theme if available
    fetch("/api/accounts/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.theme === "dark" || j?.theme === "gray" || j?.theme === "light") {
          const localSaved = (() => {
            try {
              return localStorage.getItem(STORAGE_KEY);
            } catch {
              return null;
            }
          })();
          if (!localSaved) {
            setThemeState(j.theme);
            applyThemeClass(j.theme);
          }
        }
      })
      .catch(() => {});
  }, []);

  const setTheme = useCallback((next: ThemeMode, persistToServer = true) => {
    setThemeState(next);
    applyThemeClass(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (persistToServer) {
      fetch("/api/theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      }).catch(() => {});
    }
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "dark", label: "Dark", icon: Moon },
  { id: "gray", label: "Gray", icon: Contrast },
  { id: "light", label: "Light", icon: Sun },
];

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      className="inline-flex items-center rounded-xl border border-slate-700/80 bg-slate-950/70 p-0.5"
      role="group"
      aria-label="Theme mode"
    >
      {THEME_OPTIONS.map(({ id, label, icon: Icon }) => {
        const active = theme === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setTheme(id)}
            title={`${label} Mode`}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
              active
                ? "bg-emerald-500 text-slate-950 shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {!compact && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
