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

const ENV_NAMES: Record<ProviderId, string> = {
  claude: "ANTHROPIC_API_KEYS", openai: "OPENAI_API_KEYS", gemini: "GEMINI_API_KEYS",
  grok: "XAI_API_KEYS", perplexity: "PERPLEXITY_API_KEYS", openrouter: "OPENROUTER_API_KEYS",
};
export const ALL_PROVIDERS = Object.keys(ENV_NAMES) as ProviderId[];
export const parseKeys = (raw?: string) => (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
export function poolsFromEnv(env: Record<string, string | undefined>): Partial<Record<ProviderId, KeyPool>> {
  const out: Partial<Record<ProviderId, KeyPool>> = {};
  for (const [p, name] of Object.entries(ENV_NAMES) as [ProviderId, string][]) {
    const keys = parseKeys(env[name]);
    if (keys.length) out[p] = new KeyPool(keys);
  }
  return out;
}

/** Optional per-provider model override, so a retired or renamed model can be swapped without a code change. */
export type ModelOverrides = Partial<Record<ProviderId, string>>;
const MODEL_ENV: Record<ProviderId, string> = {
  claude: "MODEL_CLAUDE", openai: "MODEL_OPENAI", gemini: "MODEL_GEMINI",
  grok: "MODEL_GROK", perplexity: "MODEL_PERPLEXITY", openrouter: "MODEL_OPENROUTER",
};
export function modelOverridesFromEnv(env: Record<string, string | undefined>): ModelOverrides {
  const out: ModelOverrides = {};
  for (const [p, name] of Object.entries(MODEL_ENV) as [ProviderId, string][]) {
    const v = env[name]?.trim();
    if (v) out[p] = v;
  }
  return out;
}
