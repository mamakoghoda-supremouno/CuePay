"use client";

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedAudioCtx: AudioContext | null = null;
let unlockListenerInstalled = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedAudioCtx) return sharedAudioCtx;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    sharedAudioCtx = new AudioCtx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function getChimeAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio("/sounds/chime.wav");
    sharedAudioEl.preload = "auto";
  }
  return sharedAudioEl;
}

/**
 * Unlocks browser audio playback (Chrome / Safari / Android WebView) on the first user click/tap
 * so subsequent Start Game / End Game chimes play reliably without autoplay blocks.
 */
export function unlockCuePayAudio(): void {
  if (typeof window === "undefined") return;
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const el = getChimeAudioElement();
    if (el) {
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
        }).catch(() => {
          el.muted = false;
        });
      } else {
        el.pause();
        el.currentTime = 0;
        el.muted = false;
      }
    }
  } catch {
    // ignore browser restrictions
  }
}

export function installAudioUnlockListener(): () => void {
  if (typeof window === "undefined" || unlockListenerInstalled) {
    return () => {};
  }
  unlockListenerInstalled = true;
  const onFirstGesture = () => {
    unlockCuePayAudio();
  };
  window.addEventListener("pointerdown", onFirstGesture, { once: true, passive: true });
  window.addEventListener("touchstart", onFirstGesture, { once: true, passive: true });
  window.addEventListener("click", onFirstGesture, { once: true, passive: true });
  window.addEventListener("keydown", onFirstGesture, { once: true, passive: true });
  return () => {
    window.removeEventListener("pointerdown", onFirstGesture);
    window.removeEventListener("touchstart", onFirstGesture);
    window.removeEventListener("click", onFirstGesture);
    window.removeEventListener("keydown", onFirstGesture);
    unlockListenerInstalled = false;
  };
}

function playWebAudioChime(urgent = false) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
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
    const el = getChimeAudioElement();
    if (!el) {
      playWebAudioChime(urgent);
      return;
    }
    el.muted = false;
    el.currentTime = 0;
    el.volume = urgent ? 0.9 : 0.72;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        playWebAudioChime(urgent);
      });
    }
  } catch {
    playWebAudioChime(urgent);
  }
}
