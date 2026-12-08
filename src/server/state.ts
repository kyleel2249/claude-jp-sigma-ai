import { KeyPool, modelOverridesFromEnv, poolsFromEnv } from "../shared/keypool";
import { ProviderId } from "../shared/types";
import { ResponseCache } from "../shared/tokens";
interface KVNamespace { get(key: string): Promise<string | null>; put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> }
export interface Env { RATE_LIMIT_KV?: KVNamespace; [k: string]: any }
let pools: Partial<Record<ProviderId, KeyPool>> | undefined;
const hits = new Map<string, { n: number; t: number }>();
export const cache = new ResponseCache<{ answer: string; steps: unknown[]; warnings: string[]; tokens: number }>();
export const getPools = (env: Env) => (pools ??= poolsFromEnv(env as Record<string, string | undefined>));
/** Set OPENROUTER_FREE_FALLBACK=off to keep prompts away from free-model hosts. */
export const runOptions = (env: Env) => ({ freeFallback: String(env.OPENROUTER_FREE_FALLBACK ?? "").trim().toLowerCase() !== "off" });
export const getModels = (env: Env) => modelOverridesFromEnv(env as Record<string, string | undefined>);
export const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
/** Origins of the Android app's webview. */
export const NATIVE_ORIGINS = ["https://localhost", "capacitor://localhost"];
/** There is no sign-in, so this only stops other websites using a visitor's browser to call the API. It is not access control. */
export function allowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin || NATIVE_ORIGINS.includes(origin);
}
/** Rate-limit bucket. Cloudflare sets this header itself, so a caller cannot choose it. */
export const clientId = (request: Request) => request.headers.get("cf-connecting-ip") ?? "local";
export function rateLimited(uid: string, limit = 20, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t >= 60_000) hits.delete(k);
  const h = hits.get(uid);
  if (h && now - h.t < 60_000) return ++h.n > limit;
  hits.set(uid, { n: 1, t: now }); return false;
}
/** KV-backed fixed-window throttle across instances. KV is eventually consistent; use a Durable Object for strict atomic quotas at high scale. */
export async function enforceRateLimit(uid: string, env: Env, limit = 20, now = Date.now()): Promise<boolean> {
  if (env.RATE_LIMIT_KV) {
    const window = Math.floor(now / 60_000);
    const key = `rate:${uid}:${window}`;
    try {
      const count = Number(await env.RATE_LIMIT_KV.get(key) ?? "0");
      if (!Number.isFinite(count) || count >= limit) return true;
      await env.RATE_LIMIT_KV.put(key, String(count + 1), { expirationTtl: 120 });
      return false;
    } catch { return true; }
  }
  return rateLimited(uid, limit, now);
}
