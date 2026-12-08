import { callOpenRouter, Fetcher } from "./providers";
import type { KeyPool, ModelOverrides } from "./keypool";
import { trimHistory } from "./tokens";
import { AgentDef, ChatMessage, ChatResult, ProviderError, ProviderId } from "./types";

export const AGENTS: AgentDef[] = [
  { id: "planner", name: "Planner", maxTokens: 4096, system: "Break the task into ordered steps, risks and validation criteria.", models: ["anthropic/claude-haiku-5.5", "google/gemini-3.8-flash"] },
  { id: "researcher", name: "Researcher", maxTokens: 4096, system: "Gather sourced facts. Include source URLs and dates when available. Never invent citations; mark unverifiable claims.", models: ["perplexity/sonar", "google/gemini-3.8-flash"] },
  { id: "coder", name: "Coder", maxTokens: 12000, system: "Act as a senior software engineer. Produce secure maintainable implementations, tests and deployment notes. Never claim code was executed unless it was.", models: ["anthropic/claude-sonnet-5.5", "openai/gpt-6.1-sol"] },
  { id: "reviewer", name: "Reviewer", maxTokens: 12000, system: "Independently audit correctness, factual support, security and edge cases. Correct defects; never invent citations or test results. Disclose unresolved limitations.", models: ["anthropic/claude-sonnet-5.5", "openai/gpt-6.1-sol"] },
];
export type Pools = Partial<Record<ProviderId, KeyPool>>;

/** OpenRouter picks a suitable model: the backup when a listed model ID is rejected (renamed or retired). */
export const AUTO_MODEL = "openrouter/auto";
/** OpenRouter's no-cost router: the last resort when paid calls are refused for lack of credit. */
export const FREE_MODEL = "openrouter/free";
/** Output cap for the second attempt after a 402, which a low balance can often still cover. */
const LOW_CREDIT_TOKENS = 1024;

interface Step { models: string[]; free?: boolean; onlyIfRejected?: boolean }
export interface RunOptions {
  freeFallback?: boolean;
  signal?: AbortSignal;
  /** Streams the answer text as it is generated. */
  onDelta?: (text: string) => void;
  /** Called when streamed text must be discarded because the attempt failed and is being retried. */
  onReset?: () => void;
}

/** The agent's models (or the override), then the auto router if those IDs are rejected, then the free router. */
export function routeFor(agent: AgentDef, overrides: ModelOverrides = {}, opts: RunOptions = {}): Step[] {
  const override = overrides[agent.id as keyof ModelOverrides] ?? overrides.all;
  const route: Step[] = [{ models: override ? [override] : agent.models }];
  if (!override) route.push({ models: [AUTO_MODEL], onlyIfRejected: true });
  // Overrides replace paid models only; the free router must stay free.
  if (opts.freeFallback !== false) route.push({ models: [FREE_MODEL], free: true });
  return route;
}

const HINTS: Record<number, string> = {
  401: "a key was rejected: check or replace it",
  402: "no credit left on the OpenRouter account: add credit or raise the key's spending limit",
  403: "access denied: check the key's permissions",
  429: "rate or quota limit reached: wait, or add another key",
};

export async function runAgent(agent: AgentDef, msgs: ChatMessage[], pools: Pools, f?: Fetcher, models?: ModelOverrides, opts: RunOptions = {}): Promise<ChatResult> {
  const pool = pools.openrouter;
  if (!pool) throw new Error(`No OpenRouter key configured for ${agent.id}. Fix: set OPENROUTER_API_KEYS.`);
  const errors: string[] = [];
  const statuses = new Set<number>();
  msgs = trimHistory(msgs, 6000);
  let streamed = false;
  const onDelta = opts.onDelta && ((text: string) => { streamed = true; opts.onDelta!(text); });
  let rejected = false;
  for (const step of routeFor(agent, models, opts)) {
    if (step.onlyIfRejected && !rejected) continue;
    const label = step.free ? "openrouter(free)" : "openrouter";
    let attempted = false;
    keys: for (let tries = 0; tries < pool.size; tries++) {
      const k = pool.next(); if (!k) break;
      attempted = true;
      let maxTokens = agent.maxTokens;
      for (;;) {
        if (opts.signal?.aborted) throw new Error("Request cancelled");
        try {
          const r = await callOpenRouter(step.models, k.key, agent.system, msgs, { fetch: f, maxTokens, onDelta, signal: opts.signal });
          if (!r.text.trim()) throw new ProviderError(502, "openrouter returned an empty response");
          return { text: r.text, provider: "openrouter", keyIndex: k.index, model: r.model ?? step.models[0], tokens: { input: r.input, output: r.output, cached: r.cached }, truncated: r.truncated, free: step.free };
        } catch (e) {
          if (opts.signal?.aborted) throw new Error("Request cancelled");
          if (streamed) { streamed = false; opts.onReset?.(); }
          const status = e instanceof ProviderError ? e.status : 0;
          errors.push(`${label}#${k.index}: ${status || "network"}`);
          statuses.add(status);
          if (status === 402) {
            if (maxTokens > LOW_CREDIT_TOKENS) { maxTokens = LOW_CREDIT_TOKENS; continue; }
            continue keys; // another key may belong to a funded account
          }
          // Cool a failing key only while another can take over; cooling the sole key would block every backup.
          const cool = (ms: number) => { if (pool.available() > 1) pool.cooldown(k.index, ms); };
          if (status === 401 || status === 403) cool(300_000);
          else if (status === 429) cool(60_000);
          else if (status >= 500 || status === 0 || status === 408) cool(15_000);
          else { rejected ||= status === 400 || status === 404; break keys; }
          continue keys;
        }
      }
    }
    if (!attempted) errors.push(`${label}: all keys cooling down, retry in a minute`);
  }
  const hints = [...statuses].map((s) => HINTS[s]).filter(Boolean);
  throw new Error(`OpenRouter failed for ${agent.id}: ${errors.join(", ")}${hints.length ? `. Fix: ${hints.join("; ")}.` : ""}`);
}
const CODING_TASK = /\b(code|coding|program|programming|implement|implementation|build|debug|bug|fix|refactor|typescript|javascript|python|java|kotlin|sql|api|endpoint|database|schema|unit test|deployment|deploy|github|repository|repo|html|css|react|component|function|script|automation|workflow|apk|android)\b/i;
export const requiresCoder = (task: string) => CODING_TASK.test(task);

/** Plain-language caveats about how a stage was served, shown to the user next to the answer. */
export function caveats(agent: string, r: ChatResult): string[] {
  const out: string[] = [];
  if (r.free) out.push(`${agent}: served by a free backup model because paid models were unavailable, so quality may be lower.`);
  if (agent === "researcher" && !/sonar/.test(r.model)) out.push("researcher: no live web search was available, so treat facts and sources as unverified.");
  if (r.truncated) out.push(`${agent}: the output hit its length limit and may be cut off.`);
  return out;
}

export type PipelineEvent =
  | { type: "stage"; agent: string; status: "start" | "done" | "failed" }
  | { type: "delta"; text: string }
  | { type: "reset" };
export interface PipelineOptions extends Pick<RunOptions, "freeFallback" | "signal"> {
  /** Progress for a live client. When set, the final (reviewer) answer is streamed. */
  onEvent?: (e: PipelineEvent) => void;
}

export async function runPipeline(task: string, pools: Pools, f?: Fetcher, models?: ModelOverrides, opts: PipelineOptions = {}) {
  const { onEvent, freeFallback } = opts;
  const abort = new AbortController();
  const stop = () => abort.abort();
  opts.signal?.addEventListener("abort", stop);
  if (opts.signal?.aborted) stop();
  let incomplete = false;
  /** A failed later stage is reported, not fatal: finished work is still returned. Only the planner is required. */
  const stage = async (id: string, content: string, stream = false) => {
    onEvent?.({ type: "stage", agent: id, status: "start" });
    try {
      const result = await runAgent(AGENTS.find((a) => a.id === id)!, [{ role: "user", content }], pools, f, models, {
        freeFallback, signal: abort.signal,
        ...(stream && onEvent ? { onDelta: (text: string) => onEvent({ type: "delta", text }), onReset: () => onEvent({ type: "reset" }) } : {}),
      });
      onEvent?.({ type: "stage", agent: id, status: "done" });
      return { agent: id, result, error: undefined };
    } catch (e) {
      onEvent?.({ type: "stage", agent: id, status: "failed" });
      return { agent: id, result: undefined, error: e as Error };
    }
  };
  const steps: { agent: string; result: ChatResult }[] = [];
  const warnings: string[] = [];
  const record = (s: Awaited<ReturnType<typeof stage>>) => {
    if (s.result) { steps.push({ agent: s.agent, result: s.result }); warnings.push(...caveats(s.agent, s.result)); return s.result; }
    incomplete = true;
    warnings.push(`${s.agent} stage failed and was skipped. ${s.error!.message}`.slice(0, 400));
    return undefined;
  };
  try {
    // Planning and research only need the task, so they run side by side.
    const planning = stage("planner", task);
    const researching = stage("researcher", `Task: ${task}`);
    const planned = await planning;
    if (!planned.result) { stop(); await researching; throw planned.error; }
    const plan = record(planned)!;
    const research = record(await researching);
    const context = `Task: ${task}\nPlan:\n${plan.text}${research ? `\nResearch:\n${research.text}` : ""}`;
    const implementation = requiresCoder(task) ? record(await stage("coder", `${context}\nImplement the requested solution. Include tests, risks and deployment prerequisites; do not claim execution.`)) : undefined;
    const review = record(await stage("reviewer", `${context}${implementation ? `\nImplementation:\n${implementation.text}` : ""}\nAudit the work, correct errors and return the final answer. Identify anything not verified.`, true));
    if (abort.signal.aborted) throw new Error("Request cancelled");
    const answer = review?.text ?? `[Not reviewed: the audit stage failed]\n\n${(implementation ?? research ?? plan).text}`;
    return { answer, steps, warnings, incomplete };
  } finally {
    opts.signal?.removeEventListener("abort", stop);
  }
}
