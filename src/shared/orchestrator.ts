import { callProvider, Fetcher } from "./providers";
import { KeyPool } from "./keypool";
import type { ModelOverrides } from "./keypool";
import { trimHistory } from "./tokens";
import { AgentDef, ChatMessage, ChatResult, ProviderError, ProviderId } from "./types";

export const AGENTS: AgentDef[] = [
  { id: "planner", name: "Planner", system: "Break the task into ordered steps, risks and validation criteria.", chain: [{ provider: "claude", model: "claude-sonnet-5-5" }, { provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }] },
  { id: "researcher", name: "Researcher", system: "Gather sourced facts. Include source URLs and dates when available. Never invent citations; mark unverifiable claims.", chain: [{ provider: "perplexity", model: "sonar" }, { provider: "gemini", model: "gemini-2.5-flash" }, { provider: "openrouter", model: "perplexity/sonar" }] },
  { id: "coder", name: "Coder", system: "Act as a senior software engineer. Produce secure maintainable implementations, tests and deployment notes. Never claim code was executed unless it was.", chain: [{ provider: "openai", model: "gpt-4o" }, { provider: "claude", model: "claude-sonnet-5-5" }, { provider: "grok", model: "grok-4" }] },
  { id: "reviewer", name: "Reviewer", system: "Independently audit correctness, factual support, security and edge cases. Correct defects; never invent citations or test results. Disclose unresolved limitations.", chain: [{ provider: "gemini", model: "gemini-2.5-pro" }, { provider: "openai", model: "gpt-4o" }, { provider: "openrouter", model: "openai/gpt-4o" }] },
];
export type Pools = Partial<Record<ProviderId, KeyPool>>;

export async function runAgent(agent: AgentDef, msgs: ChatMessage[], pools: Pools, f?: Fetcher, models?: ModelOverrides): Promise<ChatResult> {
  const errors: string[] = [];
  msgs = trimHistory(msgs, 6000);
  for (const step of agent.chain) {
    const pool = pools[step.provider];
    if (!pool) { errors.push(`${step.provider}: no keys configured`); continue; }
    const model = models?.[step.provider] ?? step.model;
    for (let tries = 0; tries < pool.size; tries++) {
      const k = pool.next(); if (!k) break;
      try {
        const r = await callProvider(step.provider, model, k.key, agent.system, msgs, f);
        if (!r.text.trim()) throw new ProviderError(502, `${step.provider} returned an empty response`);
        return { text: r.text, provider: step.provider, keyIndex: k.index, model, tokens: { input: r.input, output: r.output, cached: r.cached } };
      } catch (e) {
        const status = e instanceof ProviderError ? e.status : 0;
        errors.push(`${step.provider}#${k.index}: ${status || "network"}`);
        if (status === 429 || status === 401 || status === 403 || status >= 500 || status === 0) pool.cooldown(k.index, status === 429 ? 60_000 : 300_000);
        else break;
      }
    }
  }
  throw new Error(`All providers failed for ${agent.id}: ${errors.join(", ")}`);
}
const CODING_TASK = /\b(code|coding|program|programming|implement|implementation|build|debug|bug|fix|refactor|typescript|javascript|python|java|kotlin|sql|api|endpoint|database|schema|unit test|deployment|deploy|github|repository|repo|html|css|react|component|function|script|automation|workflow|apk|android)\b/i;
export const requiresCoder = (task: string) => CODING_TASK.test(task);

export async function runPipeline(task: string, pools: Pools, f?: Fetcher, models?: ModelOverrides) {
  const get = (id: string) => AGENTS.find((a) => a.id === id)!;
  const steps: { agent: string; result: ChatResult }[] = [];
  const plan = await runAgent(get("planner"), [{ role: "user", content: task }], pools, f, models);
  steps.push({ agent: "planner", result: plan });
  const research = await runAgent(get("researcher"), [{ role: "user", content: `Task: ${task}\nPlan:\n${plan.text}` }], pools, f, models);
  steps.push({ agent: "researcher", result: research });
  let implementation: ChatResult | undefined;
  if (requiresCoder(task)) {
    implementation = await runAgent(get("coder"), [{ role: "user", content: `Task: ${task}\nPlan:\n${plan.text}\nResearch:\n${research.text}\nImplement the requested solution. Include tests, risks and deployment prerequisites; do not claim execution.` }], pools, f, models);
    steps.push({ agent: "coder", result: implementation });
  }
  const review = await runAgent(get("reviewer"), [{ role: "user", content: `Task: ${task}\nPlan:\n${plan.text}\nResearch:\n${research.text}${implementation ? `\nImplementation:\n${implementation.text}` : ""}\nAudit the work, correct errors and return the final answer. Identify anything not verified.` }], pools, f, models);
  steps.push({ agent: "reviewer", result: review });
  return { answer: review.text, steps };
}
