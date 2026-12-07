import { AGENTS, runAgent, runPipeline } from "../../src/shared/orchestrator";
import { authenticate, cache, Env, getPools, json, rateLimited } from "../../src/server/state";

type Result = { answer: string; steps: { agent: string; result: { tokens: { input: number; output: number } } }[] };
const total = (r: Result) => r.steps.reduce((n, s) => n + s.result.tokens.input + s.result.tokens.output, 0);

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const uid = await authenticate(request, env);
  if (!uid) return json({ error: "Sign in required" }, 401);
  if (rateLimited(uid)) return json({ error: "Too many requests. Try again shortly." }, 429);

  const body = (await request.json().catch(() => null)) as { task?: string; agent?: string } | null;
  const task = body?.task?.trim();
  if (!task || task.length > 8000) return json({ error: "Enter a task up to 8,000 characters" }, 400);
  const agentId = body?.agent ?? "pipeline";
  if (agentId !== "pipeline" && !AGENTS.some((a) => a.id === agentId)) return json({ error: "Unknown agent" }, 400);

  const key = `${uid}|${agentId}|${task}`;
  const hit = cache.get(key);
  if (hit) return json({ answer: hit.answer, steps: hit.steps, cached: true, savedTokens: hit.tokens });

  try {
    const pools = getPools(env);
    let out: Result;
    if (agentId === "pipeline") out = await runPipeline(task, pools);
    else {
      const r = await runAgent(AGENTS.find((a) => a.id === agentId)!, [{ role: "user", content: task }], pools);
      out = { answer: r.text, steps: [{ agent: agentId, result: r }] };
    }
    cache.set(key, { answer: out.answer, steps: out.steps, tokens: total(out) });
    return json({ ...out, cached: false });
  } catch (e) {
    console.error(JSON.stringify({ evt: "agent_failure", uid, msg: (e as Error).message }));
    return json({ error: "The agents couldn't complete that request. Try again." }, 502);
  }
};
