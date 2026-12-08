import { AGENTS, caveats, PipelineEvent, runAgent, runPipeline } from "../../src/shared/orchestrator";
import { allowedOrigin, cache, clientId, enforceRateLimit, Env, getModels, getPools, json, runOptions } from "../../src/server/state";
type Result = { warnings: string[]; incomplete?: boolean; answer: string; steps: { agent: string; result: { tokens: { input: number; output: number } } }[] };
const total = (r: Result) => r.steps.reduce((n, s) => n + s.result.tokens.input + s.result.tokens.output, 0);
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!allowedOrigin(request)) return json({ error: "This origin is not allowed" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Send the request as application/json" }, 415);
  const client = clientId(request);
  if (await enforceRateLimit(client, env)) return json({ error: "Too many requests. Try again shortly.", code: "rate_limited" }, 429);
  if (Number(request.headers.get("content-length") ?? 0) > 32_768) return json({ error: "Request body is too large" }, 413);
  const body = (await request.json().catch(() => null)) as { task?: unknown; agent?: unknown; stream?: unknown } | null;
  const task = typeof body?.task === "string" ? body.task.trim() : "";
  if (!task || task.length > 8000) return json({ error: "Enter a task up to 8,000 characters" }, 400);
  const agentId = typeof body?.agent === "string" ? body.agent : "pipeline";
  if (agentId !== "pipeline" && !AGENTS.some((a) => a.id === agentId)) return json({ error: "Unknown agent" }, 400);
  const stream = body?.stream === true;
  const key = `${client}|${agentId}|${task}`; const hit = cache.get(key);
  if (hit) {
    const cached = { answer: hit.answer, steps: hit.steps, warnings: hit.warnings, cached: true, savedTokens: hit.tokens };
    return stream ? sse(async (send) => send({ type: "done", ...cached })) : json(cached);
  }
  const pools = getPools(env);
  if (Object.keys(pools).length === 0) return json({ error: "No OpenRouter key is configured. Add OPENROUTER_API_KEYS as an encrypted Cloudflare Pages secret, then redeploy.", code: "no_keys" }, 503);

  const execute = async (onEvent?: (e: PipelineEvent) => void, signal?: AbortSignal) => {
    const models = getModels(env); const opts = { ...runOptions(env), signal }; let out: Result;
    if (agentId === "pipeline") out = await runPipeline(task, pools, undefined, models, { ...opts, onEvent });
    else {
      onEvent?.({ type: "stage", agent: agentId, status: "start" });
      const r = await runAgent(AGENTS.find((a) => a.id === agentId)!, [{ role: "user", content: task }], pools, undefined, models, {
        ...opts,
        ...(onEvent ? { onDelta: (text: string) => onEvent({ type: "delta", text }), onReset: () => onEvent({ type: "reset" }) } : {}),
      });
      onEvent?.({ type: "stage", agent: agentId, status: "done" });
      out = { answer: r.text, steps: [{ agent: agentId, result: r }], warnings: caveats(agentId, r) };
    }
    // A partial result is not cached, so running the task again retries the failed stage.
    if (!out.incomplete) cache.set(key, { answer: out.answer, steps: out.steps, warnings: out.warnings, tokens: total(out) });
    return { ...out, cached: false };
  };
  const failure = (e: unknown) => {
    const msg = (e as Error).message; console.error(JSON.stringify({ evt: "agent_failure", msg }));
    return { error: "The agents couldn't complete that request.", detail: msg.slice(0, 700) };
  };

  if (stream) return sse(async (send, signal) => {
    try { send({ type: "done", ...(await execute(send, signal)) }); }
    catch (e) { if (!signal.aborted) send({ type: "error", ...failure(e) }); }
  });
  try { return json(await execute()); }
  catch (e) { return json(failure(e), 502); }
};

/** A Server-Sent Events response. Closing the connection aborts the upstream model calls. */
function sse(run: (send: (event: object) => void, signal: AbortSignal) => Promise<void>): Response {
  const abort = new AbortController();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: object) => { if (!abort.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); };
      void run(send, abort.signal).catch(() => undefined).then(() => { if (!abort.signal.aborted) controller.close(); });
    },
    cancel() { abort.abort(); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}
