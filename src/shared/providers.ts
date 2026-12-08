import { ChatMessage, ProviderError } from "./types";
import { readSSE } from "./sse";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface CallOptions {
  fetch?: Fetcher;
  maxTokens?: number;
  /** When set, the reply is streamed and each piece of text is passed on as it arrives. */
  onDelta?: (text: string) => void;
  /** Aborted when the caller no longer wants the answer. */
  signal?: AbortSignal;
}

const TOTAL_TIMEOUT_MS = 90_000;
const STREAM_TOTAL_TIMEOUT_MS = 180_000;
const STREAM_IDLE_TIMEOUT_MS = 45_000;

export const headers = (key: string): Record<string, string> => ({ "content-type": "application/json", authorization: `Bearer ${key}`, "x-title": "Sigma AI" });

/** `models` is in priority order; OpenRouter itself moves down the list if one is down or rate limited. */
export const requestBody = (models: string[], system: string, msgs: ChatMessage[], maxTokens: number, stream = false) => ({
  ...(models.length > 1 ? { models } : { model: models[0] }),
  max_tokens: maxTokens,
  messages: [{ role: "system", content: system }, ...msgs],
  // Pick the host that starts answering soonest.
  provider: { sort: "latency" },
  ...(stream ? { stream: true } : {}),
});

const usage = (u: any) => ({ input: u?.prompt_tokens ?? 0, output: u?.completion_tokens ?? 0, cached: u?.prompt_tokens_details?.cached_tokens ?? 0 });
const upstreamError = (e: any) => new ProviderError(Number(e?.code) || 502, "openrouter reported an error");

export function parseCompletion(j: any) {
  if (j.error) throw upstreamError(j.error);
  return { text: (j.choices?.[0]?.message?.content ?? "") as string, ...usage(j.usage), truncated: j.choices?.[0]?.finish_reason === "length", model: j.model as string | undefined };
}

export async function callOpenRouter(models: string[], key: string, system: string, msgs: ChatMessage[], opts: CallOptions = {}) {
  const { fetch: f = fetch, maxTokens = 4096, onDelta, signal } = opts;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const total = setTimeout(stop, onDelta ? STREAM_TOTAL_TIMEOUT_MS : TOTAL_TIMEOUT_MS);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const alive = () => { clearTimeout(idle); if (onDelta) idle = setTimeout(stop, STREAM_IDLE_TIMEOUT_MS); };
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  try {
    alive();
    const res = await f(OPENROUTER_URL, { method: "POST", headers: headers(key), body: JSON.stringify(requestBody(models, system, msgs, maxTokens, Boolean(onDelta))), signal: abort.signal });
    if (!res.ok) {
      // Logged server-side only, with the key removed, so the real upstream reason shows in Cloudflare logs.
      const reason = (await res.text().catch(() => "")).split(key).join("[key]").slice(0, 300);
      console.warn(JSON.stringify({ evt: "provider_error", provider: "openrouter", models, status: res.status, reason }));
      throw new ProviderError(res.status, `openrouter responded ${res.status}`);
    }
    if (!onDelta || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
      const done = parseCompletion(await res.json());
      if (done.text) onDelta?.(done.text);
      return done;
    }
    const out = { text: "", input: 0, output: 0, cached: 0, truncated: false, model: undefined as string | undefined };
    let finished = false;
    await readSSE(res.body, (data) => {
      if (data === "[DONE]") return;
      const j = JSON.parse(data);
      if (j.error) throw upstreamError(j.error);
      const choice = j.choices?.[0];
      const piece = choice?.delta?.content;
      if (piece) { out.text += piece; onDelta(piece); }
      if (j.model) out.model = j.model;
      if (j.usage) Object.assign(out, usage(j.usage));
      if (choice?.finish_reason) {
        if (choice.finish_reason === "error") throw upstreamError(choice.error);
        finished = true;
        out.truncated = choice.finish_reason === "length";
      }
    }, alive);
    // A stream that just stops is a dropped connection, not a complete answer.
    if (!finished) throw new ProviderError(502, "openrouter stream ended early");
    return out;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if (e instanceof SyntaxError) throw new ProviderError(502, "openrouter returned invalid JSON");
    throw new ProviderError(0, "openrouter network error or timeout");
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
    signal?.removeEventListener("abort", stop);
  }
}
