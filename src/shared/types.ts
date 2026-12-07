export type ProviderId = "claude" | "openai" | "gemini" | "grok" | "perplexity" | "openrouter";
export interface ChatMessage { role: "user" | "assistant" | "system"; content: string }
export interface ChatResult { text: string; provider: ProviderId; keyIndex: number; model: string; tokens: { input: number; output: number; cached: number }; truncated?: boolean }
export interface AgentDef { id: string; name: string; system: string; maxTokens: number; chain: { provider: ProviderId; model: string }[] }
export class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
