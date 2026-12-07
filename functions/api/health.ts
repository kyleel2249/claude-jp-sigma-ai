import { ALL_PROVIDERS } from "../../src/shared/keypool";
import { Env, getPools } from "../../src/server/state";
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const pools = getPools(env);
  return new Response(JSON.stringify({ ok: true, authProjectConfigured: Boolean(env.FIREBASE_PROJECT_ID?.trim()), providersConfigured: ALL_PROVIDERS.filter((p) => pools[p]).length, providersTotal: ALL_PROVIDERS.length, rateLimiterConfigured: Boolean(env.RATE_LIMIT_KV), rateLimitMode: env.RATE_LIMIT_KV ? "cloudflare-kv-fixed-window-best-effort" : "instance-local-fallback" }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
};
