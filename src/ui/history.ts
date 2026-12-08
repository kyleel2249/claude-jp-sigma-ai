/** Usage history, kept in this browser or app only. */
export interface Run { agent: string; input: number; output: number; cached: number; saved: number; at: number }
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "sigma.runs";
export const MAX_RUNS = 50;
const NUMBERS = ["input", "output", "cached", "saved", "at"] as const;
const isRun = (r: any): r is Run => typeof r?.agent === "string" && NUMBERS.every((k) => Number.isFinite(r[k]));
// Reading the global can itself throw when site data is blocked.
const browserStore = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadRuns(store = browserStore()): Run[] {
  try {
    const data = JSON.parse(store?.getItem(KEY) ?? "[]");
    return Array.isArray(data) ? data.filter(isRun).slice(0, MAX_RUNS) : [];
  } catch { return []; }
}
/** Newest first. Returns the new list even when it could not be saved. */
export function addRun(runs: Run[], run: Run, store = browserStore()): Run[] {
  const next = [run, ...runs].slice(0, MAX_RUNS);
  try { store?.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  return next;
}
export function clearRuns(store = browserStore()): Run[] {
  try { store?.removeItem(KEY); } catch { /* blocked */ }
  return [];
}
