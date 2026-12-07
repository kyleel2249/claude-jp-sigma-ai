import { describe, expect, it } from "vitest";
import { KeyPool, parseKeys } from "../src/shared/keypool";
import { AGENTS, runAgent } from "../src/shared/orchestrator";
import { ADAPTERS } from "../src/shared/providers";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const planner = AGENTS[0];

describe("KeyPool", () => {
  it("rotates and skips cooled keys", () => {
    let t = 0; const p = new KeyPool(["a", "b"], () => t);
    expect(p.next()!.key).toBe("a"); p.cooldown(1, 100);
    expect(p.next()!.key).toBe("a"); expect(p.available()).toBe(1);
    t = 200; expect(p.available()).toBe(2);
  });
  it("parses comma lists", () => expect(parseKeys(" a, ,b ")).toEqual(["a", "b"]));
});

describe("runAgent", () => {
  it("rotates to the next key on 429", async () => {
    const seen: string[] = [];
    const f = async (_u: string, init: RequestInit) => {
      const k = (init.headers as Record<string, string>)["x-api-key"]; seen.push(k);
      return k === "k1" ? new Response("{}", { status: 429 }) : ok({ content: [{ type: "text", text: "hi" }], usage: { input_tokens: 1, output_tokens: 2 } });
    };
    const r = await runAgent(planner, [{ role: "user", content: "x" }], { claude: new KeyPool(["k1", "k2"]) }, f);
    expect(seen).toEqual(["k1", "k2"]); expect(r.text).toBe("hi"); expect(r.keyIndex).toBe(1);
  });
  it("falls back to the next provider when the first has no keys", async () => {
    const f = async () => ok({ choices: [{ message: { content: "via-or" } }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
    const r = await runAgent(planner, [{ role: "user", content: "x" }], { openrouter: new KeyPool(["o1"]) }, f);
    expect(r.provider).toBe("openrouter"); expect(r.tokens).toEqual({ input: 3, output: 4 });
  });
  it("throws when every provider fails", async () => {
    const f = async () => new Response("{}", { status: 500 });
    await expect(runAgent(planner, [{ role: "user", content: "x" }], { claude: new KeyPool(["k"]) }, f)).rejects.toThrow(/All providers failed/);
  });
});

describe("adapters", () => {
  it("parses gemini output", () => expect(ADAPTERS.gemini.parse({ candidates: [{ content: { parts: [{ text: "g" }] } }] }).text).toBe("g"));
});
