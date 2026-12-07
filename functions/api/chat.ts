import { createRemoteJWKSet, jwtVerify } from "jose";
import { AGENTS, runAgent, runPipeline } from "../../src/shared/orchestrator";
import { poolsFromEnv } from "../../src/shared/keypool";

interface Env { FIREBASE_PROJECT_ID: string; [k: string]: string | undefined }
const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const hits = new Map<string, { n: number; t: number }>();
const pools = new Map<string, ReturnType<typeof poolsFromEnv>>();
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return json({ error: "Sign in required" }, 401);
  let uid: string;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`, audience: env.FIREBASE_PROJECT_ID });
    uid = String(payload.sub);
  } catch { return json({ error: "Invalid session" }, 401); }

  const now = Date.now();
  const h = hits.get(uid);
  if (h && now - h.t < 60_000) { if (++h.n > 20) return json({ error: "Too many requests. Try again shortly." }, 429); }
  else hits.set(uid, { n: 1, t: now });

  const body = (await request.json().catch(() => null)) as { task?: string; agent?: string } | null;
  const task = body?.task?.trim();
  if (!task || task.length > 8000) return json({ error: "Enter a task up to 8,000 characters" }, 400);
  if (!pools.has("env")) pools.set("env", poolsFromEnv(env as Record<string, string | undefined>));
  const p = pools.get("env")!;
  try {
    if (body?.agent && body.agent !== "pipeline") {
      const agent = AGENTS.find((a) => a.id === body.agent);
      if (!agent) return json({ error: "Unknown agent" }, 400);
      const r = await runAgent(agent, [{ role: "user", content: task }], p);
      return json({ answer: r.text, steps: [{ agent: agent.id, result: r }] });
    }
    return json(await runPipeline(task, p));
  } catch (e) {
    console.error(JSON.stringify({ evt: "agent_failure", uid, msg: (e as Error).message }));
    return json({ error: "The agents couldn't complete that request. Try again." }, 502);
  }
};
