import { callProvider, Fetcher } from "./providers";
import { ALL_PROVIDERS, KeyPool } from "./keypool";
import type { ModelOverrides } from "./keypool";
import { trimHistory } from "./tokens";
import { AgentDef, ChatMessage, ChatResult, ProviderError, ProviderId } from "./types";

export const AGENTS: AgentDef[] = [
  { id: "planner", name: "Planner", maxTokens: 4096, system: "Break the task into ordered steps, risks and validation criteria.", chain: [{ provider: "claude", model: "claude-sonnet-5-5" }, { provider: "openrouter", model: "anthropic/claude-sonnet-5.5" }] },
  { id: "researcher", name: "Researcher", maxTokens: 4096, system: "Gather sourced facts. Include source URLs and dates when available. Never invent citations; mark unverifiable claims.", chain: [{ provider: "perplexity", model: "sonar" }, { provider: "gemini", model: "gemini-3.8-flash" }, { provider: "openrouter", model: "perplexity/sonar" }] },
  { id: "coder", name: "Coder", maxTokens: 12000, system: "Act as a senior software engineer. Produce secure maintainable implementations, tests and deployment notes. Never claim code was executed unless it was.", chain: [{ provider: "openai", model: "gpt-6.1-sol" }, { provider: "claude", model: "claude-sonnet-5-5" }, { provider: "grok", model: "grok-4.7" }] },
  { id: "reviewer", name: "Reviewer", maxTokens: 12000, system: "Independently audit correctness, factual support, security and edge cases. Correct defects; never invent citations or test results. Disclose unresolved limitations.", chain: [{ provider: "gemini", model: "gemini-3.8-flash" }, { provider: "openai", model: "gpt-6.1-sol" }, { provider: "openrouter", model: "openai/gpt-6.1-sol" }] },
];
export type Pools = Partial<Record<ProviderId, KeyPool>>;

/** Model used when a provider is reached as a backup, i.e. it is not in the agent's preferred chain. */
const BACKUP_MODEL: Record<ProviderId, string> = {
  claude: "claude-sonnet-5-5", openai: "gpt-6.1-sol", gemini: "gemini-3.8-flash",
  grok: "grok-4.7", perplexity: "sonar", openrouter: "anthropic/claude-sonnet-5.5",
};
/** OpenRouter's no-cost router: the last resort when paid calls are refused for lack of credit. */
export const FREE_MODEL = "openrouter/free";
/** Output cap for the second attempt after a 402, which a low balance can often still cover. */
const LOW_CREDIT_TOKENS = 1024;

interface Step { provider: ProviderId; model: string; free?: boolean }
export interface RunOptions { freeFallback?: boolean }

/** Preferred chain first, then every other configured provider, then the free router. */
export function routeFor(agent: AgentDef, pools: Pools, opts: RunOptions = {}): Step[] {
  const preferred: Step[] = agent.chain;
  const backups = ALL_PROVIDERS.filter((p) => pools[p] && !preferred.some((s) => s.provider === p)).map((p) => ({ provider: p, model: BACKUP_MODEL[p] }));
  const free: Step[] = pools.openrouter && opts.freeFallback !== false ? [{ provider: "openrouter", model: FREE_MODEL, free: true }] : [];
  return [...preferred, ...backups, ...free];
}

const HINTS: Record<number, string> = {
  401: "a key was rejected: check or replace it",
  402: "no credit left on the provider account: add credit, raise the key's spending limit, or add another provider's key",
  403: "access denied: check the key's permissions",
  429: "rate or quota limit reached: wait, or add another key",
};

export async function runAgent(agent: AgentDef, msgs: ChatMessage[], pools: Pools, f?: Fetcher, models?: ModelOverrides, opts: RunOptions = {}): Promise<ChatResult> {
  const errors: string[] = [];
  const statuses = new Set<number>();
  msgs = trimHistory(msgs, 6000);
  for (const step of routeFor(agent, pools, opts)) {
    const pool = pools[step.provider];
    if (!pool) { errors.push(`${step.provider}: no keys configured`); continue; }
    // MODEL_* overrides replace paid models only; the free router must stay free.
    const model = step.free ? step.model : models?.[step.provider] ?? step.model;
    const label = step.free ? `${step.provider}(free)` : step.provider;
    let attempted = false;
    keys: for (let tries = 0; tries < pool.size; tries++) {
      const k = pool.next(); if (!k) break;
      attempted = true;
      let maxTokens = agent.maxTokens;
      for (;;) {
        try {
          const r = await callProvider(step.provider, model, k.key, agent.system, msgs, f, maxTokens);
          if (!r.text.trim()) throw new ProviderError(502, `${step.provider} returned an empty response`);
          return { text: r.text, provider: step.provider, keyIndex: k.index, model, tokens: { input: r.input, output: r.output, cached: r.cached }, truncated: r.truncated };
        } catch (e) {
          const status = e instanceof ProviderError ? e.status : 0;
          errors.push(`${label}#${k.index}: ${status || "network"}`);
          statuses.add(status);
          if (status === 402) {
            if (maxTokens > LOW_CREDIT_TOKENS) { maxTokens = LOW_CREDIT_TOKENS; continue; }
            continue keys; // another key may belong to a funded account
          }
          // Auth and rate limits are about the key; outages and timeouts are brief, so cool for less.
          if (status === 401 || status === 403) pool.cooldown(k.index, 300_000);
          else if (status === 429) pool.cooldown(k.index, 60_000);
          else if (status >= 500 || status === 0) pool.cooldown(k.index, 15_000);
          else break keys;
          continue keys;
        }
      }
    }
    if (!attempted) errors.push(`${label}: all keys cooling down, retry in a minute`);
  }
  const hints = [...statuses].map((s) => HINTS[s]).filter(Boolean);
  throw new Error(`All providers failed for ${agent.id}: ${errors.join(", ")}${hints.length ? `. Fix: ${hints.join("; ")}.` : ""}`);
}
const CODING_TASK = /\b(code|coding|program|programming|implement|implementation|build|debug|bug|fix|refactor|typescript|javascript|python|java|kotlin|sql|api|endpoint|database|schema|unit test|deployment|deploy|github|repository|repo|html|css|react|component|function|script|automation|workflow|apk|android)\b/i;
export const requiresCoder = (task: string) => CODING_TASK.test(task);

/** Plain-language caveats about how a stage was served, shown to the user next to the answer. */
export function caveats(agent: string, r: ChatResult): string[] {
  const out: string[] = [];
  if (r.model === FREE_MODEL) out.push(`${agent}: served by a free backup model because paid providers were unavailable, so quality may be lower.`);
  if (agent === "researcher" && !/sonar/.test(r.model)) out.push("researcher: no live web search was available, so treat facts and sources as unverified.");
  if (r.truncated) out.push(`${agent}: the output hit its length limit and may be cut off.`);
  return out;
}

export async function runPipeline(task: string, pools: Pools, f?: Fetcher, models?: ModelOverrides, opts: RunOptions = {}) {
  const steps: { agent: string; result: ChatResult }[] = [];
  const warnings: string[] = [];
  let incomplete = false;
  /** A failed later stage is reported, not fatal: finished work is still returned. Only the planner is required. */
  const stage = async (id: string, content: string, required = false) => {
    try {
      const result = await runAgent(AGENTS.find((a) => a.id === id)!, [{ role: "user", content }], pools, f, models, opts);
      steps.push({ agent: id, result });
      warnings.push(...caveats(id, result));
      return result;
    } catch (e) {
      if (required) throw e;
      incomplete = true;
      warnings.push(`${id} stage failed and was skipped. ${(e as Error).message}`.slice(0, 400));
      return undefined;
    }
  };
  const plan = (await stage("planner", task, true))!;
  const research = await stage("researcher", `Task: ${task}\nPlan:\n${plan.text}`);
  const context = `Task: ${task}\nPlan:\n${plan.text}${research ? `\nResearch:\n${research.text}` : ""}`;
  const implementation = requiresCoder(task) ? await stage("coder", `${context}\nImplement the requested solution. Include tests, risks and deployment prerequisites; do not claim execution.`) : undefined;
  const review = await stage("reviewer", `${context}${implementation ? `\nImplementation:\n${implementation.text}` : ""}\nAudit the work, correct errors and return the final answer. Identify anything not verified.`);
  const answer = review?.text ?? `[Not reviewed: the audit stage failed]\n\n${(implementation ?? research ?? plan).text}`;
  return { answer, steps, warnings, incomplete };
}
