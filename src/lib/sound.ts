"use client";

let sharedAudioEl: HTMLAudioElement | null = null;

function playWebAudioChime(urgent = false) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = urgent ? [1046.5, 1318.5, 1567.98] : [880, 1174.66];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.12;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(urgent ? 0.16 : 0.11, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.46);
    });
  } catch {
    // ignore autoplay restriction
  }
}

/**
 * Plays a crisp, pleasant notification chime for foreground CuePay alerts
 * (uses public/sounds/chime.wav with automatic Web Audio harmonic bell fallback).
 */
export function playCuePayChime(urgent = false): void {
  if (typeof window === "undefined") return;
  try {
    if (!sharedAudioEl) {
      sharedAudioEl = new Audio("/sounds/chime.wav");
      sharedAudioEl.preload = "auto";
    }
    sharedAudioEl.currentTime = 0;
    sharedAudioEl.volume = urgent ? 0.9 : 0.7;
    const playPromise = sharedAudioEl.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        playWebAudioChime(urgent);
      });
    }
  } catch {
    playWebAudioChime(urgent);
  }
}
