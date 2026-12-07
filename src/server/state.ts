import { createRemoteJWKSet, jwtVerify } from "jose";
import { KeyPool, modelOverridesFromEnv, poolsFromEnv } from "../shared/keypool";
import { ProviderId } from "../shared/types";
import { ResponseCache } from "../shared/tokens";

export interface Env { FIREBASE_PROJECT_ID: string; [k: string]: string | undefined }

/** Public Firebase project id (also committed in .env.production). Used when the FIREBASE_PROJECT_ID variable is missing, which would otherwise reject every sign-in with a 401. */
const DEFAULT_PROJECT_ID = "jp-sigma-ai";
export const projectId = (env: Env) => env.FIREBASE_PROJECT_ID?.trim() || DEFAULT_PROJECT_ID;

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
let pools: Partial<Record<ProviderId, KeyPool>> | undefined;
const hits = new Map<string, { n: number; t: number }>();

export const cache = new ResponseCache<{ answer: string; steps: unknown[]; tokens: number }>();
export const getPools = (env: Env) => (pools ??= poolsFromEnv(env as Record<string, string | undefined>));
export const getModels = (env: Env) => modelOverridesFromEnv(env as Record<string, string | undefined>);
export const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

export async function authenticate(request: Request, env: Env): Promise<string | null> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  const id = projectId(env);
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${id}`, audience: id });
    return String(payload.sub);
  } catch { return null; }
}

export function rateLimited(uid: string, limit = 20, now = Date.now()) {
  // Drop expired windows so the map can't grow without bound on a long-lived instance.
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t >= 60_000) hits.delete(k);
  const h = hits.get(uid);
  if (h && now - h.t < 60_000) return ++h.n > limit;
  hits.set(uid, { n: 1, t: now });
  return false;
}
