import { ChatMessage, ProviderError, ProviderId } from "./types";
export interface Adapter {
  url: (model: string, key: string) => string;
  headers: (key: string) => Record<string, string>;
  body: (model: string, system: string, msgs: ChatMessage[]) => unknown;
  parse: (json: any) => { text: string; input: number; output: number; cached: number };
}
const openAiStyle = (base: string): Adapter => ({
  url: () => `${base}/chat/completions`,
  headers: (k) => ({ "content-type": "application/json", authorization: `Bearer ${k}` }),
  body: (model, system, msgs) => ({ model, messages: [{ role: "system", content: system }, ...msgs] }),
  parse: (j) => ({ text: j.choices?.[0]?.message?.content ?? "", input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0, cached: j.usage?.prompt_tokens_details?.cached_tokens ?? 0 }),
});
export const ADAPTERS: Record<ProviderId, Adapter> = {
  openai: openAiStyle("https://api.openai.com/v1"), grok: openAiStyle("https://api.x.ai/v1"), perplexity: openAiStyle("https://api.perplexity.ai"), openrouter: openAiStyle("https://openrouter.ai/api/v1"),
  claude: {
    url: () => "https://api.anthropic.com/v1/messages",
    headers: (k) => ({ "content-type": "application/json", "x-api-key": k, "anthropic-version": "2023-06-01" }),
    body: (model, system, msgs) => ({ model, max_tokens: 1024, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages: msgs.filter((m) => m.role !== "system") }),
    parse: (j) => ({ text: (j.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join(""), input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0, cached: j.usage?.cache_read_input_tokens ?? 0 }),
  },
  gemini: {
    url: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: (k) => ({ "content-type": "application/json", "x-goog-api-key": k }),
    body: (_m, system, msgs) => ({ systemInstruction: { parts: [{ text: system }] }, contents: msgs.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })) }),
    parse: (j) => ({ text: j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") ?? "", input: j.usageMetadata?.promptTokenCount ?? 0, output: j.usageMetadata?.candidatesTokenCount ?? 0, cached: j.usageMetadata?.cachedContentTokenCount ?? 0 }),
  },
};
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
export async function callProvider(provider: ProviderId, model: string, key: string, system: string, msgs: ChatMessage[], f: Fetcher = fetch) {
  const a = ADAPTERS[provider];
  let res: Response;
  try { res = await f(a.url(model, key), { method: "POST", headers: a.headers(key), body: JSON.stringify(a.body(model, system, msgs)), signal: AbortSignal.timeout(25_000) }); }
  catch (e) { throw new ProviderError(0, `${provider} network error or timeout`); }
  if (!res.ok) throw new ProviderError(res.status, `${provider} responded ${res.status}`);
  try { return a.parse(await res.json()); } catch { throw new ProviderError(502, `${provider} returned invalid JSON`); }
}
