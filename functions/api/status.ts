import { ALL_PROVIDERS } from "../../src/shared/keypool";
import { Env, getPools, json } from "../../src/server/state";
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const pools = getPools(env);
  return json({ providers: ALL_PROVIDERS.map((p) => ({ provider: p, configured: Boolean(pools[p]), ...(pools[p]?.status() ?? { size: 0, available: 0 }) })), rateLimiterConfigured: Boolean(env.RATE_LIMIT_KV) });
};
