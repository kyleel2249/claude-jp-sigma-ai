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
