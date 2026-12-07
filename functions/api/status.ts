import { ALL_PROVIDERS } from "../../src/shared/keypool";
import { authenticate, Env, getPools, json } from "../../src/server/state";

/** Key counts and availability only. Key values never leave the server. State is per Worker instance. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authenticate(request, env))) return json({ error: "Sign in required" }, 401);
  const pools = getPools(env);
  return json({ providers: ALL_PROVIDERS.map((p) => ({ provider: p, configured: Boolean(pools[p]), ...(pools[p]?.status() ?? { size: 0, available: 0 }) })) });
};
