import { describe, expect, it } from "vitest";
import { KeyPool, modelOverridesFromEnv } from "../src/shared/keypool";
import { AGENTS, runAgent } from "../src/shared/orchestrator";
import { ADAPTERS } from "../src/shared/providers";
import { rateLimited } from "../src/server/state";

describe("model overrides", () => {
  it("reads MODEL_* variables and ignores blanks", () =>
    expect(modelOverridesFromEnv({ MODEL_CLAUDE: " m1 ", MODEL_OPENAI: " " })).toEqual({ claude: "m1" }));
  it("uses the override for the provider call and the result", async () => {
    let sent = "";
    const f = async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string).model;
      return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
    };
    const r = await runAgent(AGENTS[0], [{ role: "user", content: "x" }], { claude: new KeyPool(["k"]) }, f, { claude: "custom-model" });
    expect(sent).toBe("custom-model");
    expect(r.model).toBe("custom-model");
  });
});

describe("gemini adapter", () => {
  it("sends the key in a header, not the URL", () => {
    expect(ADAPTERS.gemini.url("m", "SECRET")).not.toContain("SECRET");
    expect(ADAPTERS.gemini.headers("SECRET")["x-goog-api-key"]).toBe("SECRET");
  });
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
