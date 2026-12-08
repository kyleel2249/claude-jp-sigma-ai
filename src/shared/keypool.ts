import { ProviderId } from "./types";

export class KeyPool {
  private cursor = 0;
  private coolUntil: number[];
  constructor(public readonly keys: string[], private now: () => number = Date.now) {
    this.coolUntil = keys.map(() => 0);
  }
  get size() { return this.keys.length; }
  available() { return this.keys.filter((_, i) => this.coolUntil[i] <= this.now()).length; }
  next(): { key: string; index: number } | null {
    for (let n = 0; n < this.keys.length; n++) {
      const i = (this.cursor + n) % this.keys.length;
      if (this.coolUntil[i] <= this.now()) { this.cursor = (i + 1) % this.keys.length; return { key: this.keys[i], index: i }; }
    }
    return null;
  }
  status() { return { size: this.size, available: this.available() }; }
  cooldown(index: number, ms: number) { this.coolUntil[index] = this.now() + ms; }
}

export const ALL_PROVIDERS: ProviderId[] = ["openrouter"];
export const parseKeys = (raw?: string) => (raw ?? "").split(/[,\n]/).map((s) => s.trim().replace(/^["']|["']$/g, "").trim()).filter(Boolean);
/** The singular spelling is accepted too, so a key saved as OPENROUTER_API_KEY is not silently ignored. */
export function poolsFromEnv(env: Record<string, string | undefined>): Partial<Record<ProviderId, KeyPool>> {
  const keys = [...new Set(["OPENROUTER_API_KEYS", "OPENROUTER_API_KEY"].flatMap((n) => parseKeys(env[n])))];
  return keys.length ? { openrouter: new KeyPool(keys) } : {};
}

/**
 * Optional model overrides, so a retired or renamed model can be swapped without a code change.
 * MODEL_OPENROUTER applies to every agent; MODEL_PLANNER, MODEL_RESEARCHER, MODEL_CODER and MODEL_REVIEWER win over it.
 */
export type ModelOverrides = Partial<Record<"all" | "planner" | "researcher" | "coder" | "reviewer", string>>;
const MODEL_ENV: Record<keyof ModelOverrides, string> = {
  all: "MODEL_OPENROUTER", planner: "MODEL_PLANNER", researcher: "MODEL_RESEARCHER", coder: "MODEL_CODER", reviewer: "MODEL_REVIEWER",
};
export function modelOverridesFromEnv(env: Record<string, string | undefined>): ModelOverrides {
  const out: ModelOverrides = {};
  for (const [id, name] of Object.entries(MODEL_ENV) as [keyof ModelOverrides, string][]) {
    const v = env[name]?.trim();
    if (v) out[id] = v;
  }
  return out;
}
