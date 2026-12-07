import { ALL_PROVIDERS } from "../../src/shared/keypool";
import { Env, getPools } from "../../src/server/state";

/** Public readiness probe. Reports only whether things are configured, never any value. */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const pools = getPools(env);
  const body = {
    ok: true,
    authProjectConfigured: Boolean(env.FIREBASE_PROJECT_ID?.trim()),
    providersConfigured: ALL_PROVIDERS.filter((p) => pools[p]).length,
    providersTotal: ALL_PROVIDERS.length,
  };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
};
