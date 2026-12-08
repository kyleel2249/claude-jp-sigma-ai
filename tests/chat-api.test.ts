import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/server/state", async (orig) => ({ ...(await orig<typeof import("../src/server/state")>()), authenticate: async () => "user-1" }));
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

/** The /api/chat handler end to end, with only auth and the upstream network faked. */
const post = async (task: string, env: Record<string, string>) => {
  const { onRequestPost } = await import("../functions/api/chat");
  const request = new Request("https://x/api/chat", { method: "POST", body: JSON.stringify({ task, agent: "pipeline" }) });
  const res = await onRequestPost({ request, env } as never);
  return { status: res.status, body: (await res.json()) as any };
};
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("/api/chat with an unfunded OpenRouter key and no Claude key", () => {
  it("completes the pipeline on the free router and says so", async () => {
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) =>
      JSON.parse(init.body as string).model === "openrouter/free"
        ? new Response(JSON.stringify({ choices: [{ message: { content: "answer" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))
        : new Response("{}", { status: 402 }));
    const r = await post("Compare two ideas", { OPENROUTER_API_KEYS: "o" });
    expect(r.status).toBe(200);
    expect(r.body.answer).toBe("answer");
    expect(r.body.warnings.join()).toMatch(/free backup model/);
  });
  it("returns an actionable error when the free router is refused too", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 402 }));
    const r = await post("Another task", { OPENROUTER_API_KEYS: "o" });
    expect(r.status).toBe(502);
    expect(r.body.detail).toMatch(/add credit/);
  });
});

describe("/api/chat streaming", () => {
  const events = async (task: string, env: Record<string, string>) => {
    const { onRequestPost } = await import("../functions/api/chat");
    const request = new Request("https://x/api/chat", { method: "POST", body: JSON.stringify({ task, agent: "planner", stream: true }) });
    const res = await onRequestPost({ request, env } as never);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    return (await res.text()).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  };
  it("sends stages, text and a final result, then serves repeats from cache", async () => {
    vi.stubGlobal("fetch", async () => new Response(
      'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { "content-type": "text/event-stream" } }));
    const live = await events("Stream this", { OPENROUTER_API_KEYS: "o" });
    expect(live.map((e) => e.type)).toEqual(["stage", "delta", "stage", "done"]);
    expect(live.at(-1)).toMatchObject({ answer: "Hi", cached: false });
    expect(await events("Stream this", { OPENROUTER_API_KEYS: "o" })).toMatchObject([{ type: "done", cached: true }]);
  });
  it("reports failures as an error event", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    const out = await events("Bad key", { OPENROUTER_API_KEYS: "o" });
    expect(out.at(-1)).toMatchObject({ type: "error" });
    expect(out.at(-1).detail).toMatch(/key was rejected/);
  });
});
