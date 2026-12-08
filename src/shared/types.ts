export type ProviderId = "openrouter";
export interface ChatMessage { role: "user" | "assistant" | "system"; content: string }
export interface ChatResult { text: string; provider: ProviderId; keyIndex: number; model: string; tokens: { input: number; output: number; cached: number }; truncated?: boolean; free?: boolean }
export interface AgentDef { id: string; name: string; system: string; maxTokens: number; models: string[] }
export class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
