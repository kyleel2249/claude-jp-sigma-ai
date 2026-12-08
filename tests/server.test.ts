import { describe, expect, it } from "vitest";
import { KeyPool, modelOverridesFromEnv, poolsFromEnv } from "../src/shared/keypool";
import { AGENTS, runAgent } from "../src/shared/orchestrator";
import { headers, OPENROUTER_URL, requestBody } from "../src/shared/providers";
import { rateLimited } from "../src/server/state";

describe("model overrides", () => {
  it("reads MODEL_* variables and ignores blanks", () =>
    expect(modelOverridesFromEnv({ MODEL_OPENROUTER: " m1 ", MODEL_CODER: " " })).toEqual({ all: "m1" }));
  it("prefers the per-agent override and sends only that model", async () => {
    let sent: any;
    const f = async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
    };
    const r = await runAgent(AGENTS[0], [{ role: "user", content: "x" }], { openrouter: new KeyPool(["k"]) }, f, { all: "every", planner: "custom-model" });
    expect(sent.model).toBe("custom-model");
    expect(sent.models).toBeUndefined();
    expect(r.model).toBe("custom-model");
  });
});

describe("OpenRouter request", () => {
  it("is the only destination, lists fallbacks, prefers low latency and keeps the key in a header", () => {
    expect(OPENROUTER_URL).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(headers("SECRET").authorization).toBe("Bearer SECRET");
    const body = requestBody(["a/1", "b/2"], "s", [{ role: "user", content: "x" }], 9);
    expect(body).toMatchObject({ models: ["a/1", "b/2"], max_tokens: 9, provider: { sort: "latency" } });
    expect(JSON.stringify(body)).not.toContain("SECRET");
  });
  it("ignores keys for removed providers", () =>
    expect(poolsFromEnv({ ANTHROPIC_API_KEYS: "a", OPENAI_API_KEYS: "b", GEMINI_API_KEYS: "g" })).toEqual({}));
});

describe("rateLimited", () => {
  it("blocks past the limit within a minute and resets after it", () => {
    const uid = `u-${Math.random()}`;
    expect(rateLimited(uid, 2, 0)).toBe(false);
    expect(rateLimited(uid, 2, 10)).toBe(false);
    expect(rateLimited(uid, 2, 20)).toBe(true);
    expect(rateLimited(uid, 2, 70_000)).toBe(false);
  });
});
