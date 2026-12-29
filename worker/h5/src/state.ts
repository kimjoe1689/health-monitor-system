import type { Me } from "./api";

export type Context = { me: Me; patientId: number; reload: () => void; signedOut: (error: string) => void; stale: () => boolean };
export type Page = (ctx: Context) => Promise<Node>;

// Only these two preferences are kept on the phone. Health data stays in memory.
function read(name: string): string {
  try {
    return localStorage.getItem(name) ?? "";
  } catch {
    return "";
  }
}

export function keep(name: "h5_locale" | "h5_text", value: string): void {
  try {
    localStorage.setItem(name, value);
  } catch {
    // Private browsing can refuse storage. The choice then lasts until the page closes.
  }
}

export const state = {
  me: null as Me | null,
  patientId: 0,
  leave: null as (() => void) | null,
  locale: read("h5_locale") || "en",
  text: read("h5_text") === "large" ? "large" : "normal",
};

export function applySettings(): void {
  document.documentElement.dataset.text = state.text;
}

/** Runs while the page is visible. Stops when the person leaves the page. */
export function every(ms: number, job: () => void): void {
  const timer = setInterval(() => {
    if (!document.hidden && navigator.onLine) job();
  }, ms);
  const wake = () => {
    if (!document.hidden) job();
  };
  document.addEventListener("visibilitychange", wake);
  state.leave = () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", wake);
  };
}
