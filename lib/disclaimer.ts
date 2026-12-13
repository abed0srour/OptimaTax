import { useSyncExternalStore } from "react";

/** Bump the version suffix to ask everyone to agree again after a wording change. */
export const DISCLAIMER_KEY = "optima_tax_disclaimer_v1";

const listeners = new Set<() => void>();
/** Used when localStorage is blocked, so "Agree" still holds for this visit. */
let memoryAck = false;

function readAck(): boolean {
  try {
    if (window.localStorage.getItem(DISCLAIMER_KEY) === "1") return true;
  } catch {
    // Storage is blocked (private mode, strict settings) — fall back to memory.
  }
  return memoryAck;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function acknowledge() {
  memoryAck = true;
  try {
    window.localStorage.setItem(DISCLAIMER_KEY, "1");
  } catch {
    // Keep the in-memory flag only.
  }
  listeners.forEach((notify) => notify());
}

/**
 * Whether the visitor has agreed. The server snapshot is `true` so the modal
 * never flashes into the prerendered HTML; the client corrects it on hydration.
 */
export function useDisclaimerAck() {
  const acknowledged = useSyncExternalStore(subscribe, readAck, () => true);
  return { acknowledged, acknowledge };
}
