import { callProvider, Fetcher } from "./providers";
import { KeyPool } from "./keypool";
import type { ModelOverrides } from "./keypool";
import { trimHistory } from "./tokens";
import { AgentDef, ChatMessage, ChatResult, ProviderError, ProviderId } from "./types";

export const AGENTS: AgentDef[] = [
  { id: "planner", name: "Planner", system: "You break the task into short ordered steps.", chain: [{ provider: "claude", model: "claude-sonnet-5-5" }, { provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }] },
  { id: "researcher", name: "Researcher", system: "You gather current, sourced facts.", chain: [{ provider: "perplexity", model: "sonar" }, { provider: "gemini", model: "gemini-2.5-flash" }, { provider: "openrouter", model: "perplexity/sonar" }] },
  { id: "coder", name: "Coder", system: "You write correct, tested code.", chain: [{ provider: "openai", model: "gpt-4o" }, { provider: "claude", model: "claude-sonnet-5-5" }, { provider: "grok", model: "grok-4" }] },
  { id: "reviewer", name: "Reviewer", system: "You critique the draft for errors and gaps.", chain: [{ provider: "gemini", model: "gemini-2.5-pro" }, { provider: "openai", model: "gpt-4o" }, { provider: "openrouter", model: "openai/gpt-4o" }] },
];

export type Pools = Partial<Record<ProviderId, KeyPool>>;

/** Try each provider in the agent's chain; inside a provider, rotate keys on 429/5xx/401. A MODEL_* override replaces the model for that provider. */
export async function runAgent(agent: AgentDef, msgs: ChatMessage[], pools: Pools, f?: Fetcher, models?: ModelOverrides): Promise<ChatResult> {
  const errors: string[] = [];
  msgs = trimHistory(msgs, 6000);
  for (const step of agent.chain) {
    const pool = pools[step.provider];
    if (!pool) { errors.push(`${step.provider}: no keys configured`); continue; }
    const model = models?.[step.provider] ?? step.model;
    for (let tries = 0; tries < pool.size; tries++) {
      const k = pool.next();
      if (!k) break;
      try {
        const r = await callProvider(step.provider, model, k.key, agent.system, msgs, f);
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

export async function runPipeline(task: string, pools: Pools, f?: Fetcher, models?: ModelOverrides) {
  const get = (id: string) => AGENTS.find((a) => a.id === id)!;
  const steps: { agent: string; result: ChatResult }[] = [];
  const plan = await runAgent(get("planner"), [{ role: "user", content: task }], pools, f, models);
  steps.push({ agent: "planner", result: plan });
  const research = await runAgent(get("researcher"), [{ role: "user", content: `Task: ${task}\nPlan:\n${plan.text}` }], pools, f, models);
  steps.push({ agent: "researcher", result: research });
  const review = await runAgent(get("reviewer"), [{ role: "user", content: `Task: ${task}\nPlan:\n${plan.text}\nResearch:\n${research.text}\nReview and give the final answer.` }], pools, f, models);
  steps.push({ agent: "reviewer", result: review });
  return { answer: review.text, steps };
}
