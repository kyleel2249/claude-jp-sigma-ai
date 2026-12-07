import { Env } from "../../src/server/state";

const NATIVE_ORIGINS = ["https://localhost", "capacitor://localhost"];

/** CORS for the Android app (Capacitor webview origin). The web app is same-origin and needs none. */
export const onRequest: PagesFunction<Env> = async ({ request, next }) => {
  const origin = request.headers.get("origin") ?? "";
  const allowed = NATIVE_ORIGINS.includes(origin);
  const cors: Record<string, string> = allowed
    ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", vary: "origin" }
    : {};
  if (request.method === "OPTIONS") return new Response(null, { status: allowed ? 204 : 403, headers: cors });
  const res = await next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
};
