import { AGENTS, runAgent, runPipeline } from "../../src/shared/orchestrator";
import { authenticate, cache, enforceRateLimit, Env, getModels, getPools, json } from "../../src/server/state";
type Result = { answer: string; steps: { agent: string; result: { tokens: { input: number; output: number } } }[] };
const total = (r: Result) => r.steps.reduce((n, s) => n + s.result.tokens.input + s.result.tokens.output, 0);
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const uid = await authenticate(request, env);
  if (!uid) return json({ error: "Sign in required" }, 401);
  if (await enforceRateLimit(uid, env)) return json({ error: "Too many requests. Try again shortly.", code: "rate_limited" }, 429);
  if (Number(request.headers.get("content-length") ?? 0) > 32_768) return json({ error: "Request body is too large" }, 413);
  const body = (await request.json().catch(() => null)) as { task?: unknown; agent?: unknown } | null;
  const task = typeof body?.task === "string" ? body.task.trim() : "";
  if (!task || task.length > 8000) return json({ error: "Enter a task up to 8,000 characters" }, 400);
  const agentId = typeof body?.agent === "string" ? body.agent : "pipeline";
  if (agentId !== "pipeline" && !AGENTS.some((a) => a.id === agentId)) return json({ error: "Unknown agent" }, 400);
  const key = `${uid}|${agentId}|${task}`; const hit = cache.get(key);
  if (hit) return json({ answer: hit.answer, steps: hit.steps, cached: true, savedTokens: hit.tokens });
  const pools = getPools(env);
  if (Object.keys(pools).length === 0) return json({ error: "No AI provider keys are configured. Add a *_API_KEYS variable as an encrypted Cloudflare Pages secret, then redeploy.", code: "no_keys" }, 503);
  try {
    const models = getModels(env); let out: Result;
    if (agentId === "pipeline") out = await runPipeline(task, pools, undefined, models);
    else { const r = await runAgent(AGENTS.find((a) => a.id === agentId)!, [{ role: "user", content: task }], pools, undefined, models); out = { answer: r.text, steps: [{ agent: agentId, result: r }] }; }
    cache.set(key, { answer: out.answer, steps: out.steps, tokens: total(out) });
    return json({ ...out, cached: false });
  } catch (e) {
    const msg = (e as Error).message; console.error(JSON.stringify({ evt: "agent_failure", uid, msg }));
    return json({ error: "The agents couldn't complete that request.", detail: msg.slice(0, 300) }, 502);
  }
};
