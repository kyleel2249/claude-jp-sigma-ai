import { describe, expect, it, vi } from "vitest";
import { KeyPool, poolsFromEnv } from "../src/shared/keypool";
import { AGENTS, FREE_MODEL, runAgent, runPipeline } from "../src/shared/orchestrator";
import { ADAPTERS } from "../src/shared/providers";

vi.spyOn(console, "warn").mockImplementation(() => {});
const planner = AGENTS[0];
const msg = [{ role: "user" as const, content: "x" }];
const chat = (text: string, finish = "stop") => new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
const fail = (status: number) => new Response("{}", { status });
const sent = (init: RequestInit) => JSON.parse(init.body as string);

describe("the reported failure: no Claude key and OpenRouter 402", () => {
  it("retries smaller, then uses the free router", async () => {
    const calls: [string, number][] = [];
    const f = async (_u: string, init: RequestInit) => {
      const b = sent(init); calls.push([b.model, b.max_tokens]);
      return b.model === FREE_MODEL ? chat("free answer") : fail(402);
    };
    const r = await runAgent(planner, msg, { openrouter: new KeyPool(["o"]) }, f, { openrouter: "paid/override" });
    expect(r.text).toBe("free answer");
    expect(calls).toEqual([["paid/override", 4096], ["paid/override", 1024], [FREE_MODEL, 4096]]);
  });
  it("uses any other configured provider before the free router", async () => {
    const f = async (u: string) => (u.includes("openrouter") ? fail(402) : chat("from openai"));
    const r = await runAgent(planner, msg, { openrouter: new KeyPool(["o"]), openai: new KeyPool(["a"]) }, f);
    expect(r.provider).toBe("openai");
  });
  it("tries a second, funded key", async () => {
    const f = async (_u: string, init: RequestInit) => ((init.headers as Record<string, string>).authorization === "Bearer empty" ? fail(402) : chat("ok"));
    expect((await runAgent(planner, msg, { openrouter: new KeyPool(["empty", "funded"]) }, f)).keyIndex).toBe(1);
  });
  it("explains the fix when everything is refused, and can disable the free router", async () => {
    const models: string[] = [];
    const f = async (_u: string, init: RequestInit) => { models.push(sent(init).model); return fail(402); };
    await expect(runAgent(planner, msg, { openrouter: new KeyPool(["o"]) }, f, undefined, { freeFallback: false })).rejects.toThrow(/add credit/);
    expect(models).not.toContain(FREE_MODEL);
  });
  it("says when keys are cooling down", async () => {
    const pool = new KeyPool(["k"]); pool.cooldown(0, 60_000);
    await expect(runAgent(planner, msg, { openai: pool }, async () => chat("x"))).rejects.toThrow(/cooling down/);
  });
});

describe("pipeline", () => {
  it("runs every stage on one provider and warns about missing live search", async () => {
    const out = await runPipeline("Implement an API", { openai: new KeyPool(["a"]) }, async () => chat("done"));
    expect(out.steps.map((s) => s.agent)).toEqual(["planner", "researcher", "coder", "reviewer"]);
    expect(out.warnings.join()).toMatch(/no live web search/);
    expect(out.incomplete).toBe(false);
  });
  it("keeps finished work when the reviewer fails, and flags truncation", async () => {
    const f = async (_u: string, init: RequestInit) => (sent(init).messages.at(-1).content.includes("Audit the work") ? fail(400) : chat("work", "length"));
    const out = await runPipeline("Compare two ideas", { openai: new KeyPool(["a"]) }, f);
    expect(out.incomplete).toBe(true);
    expect(out.answer).toMatch(/Not reviewed[\s\S]*work/);
    expect(out.warnings.join()).toMatch(/reviewer stage failed[\s\S]*|cut off/);
  });
});

describe("configuration and request limits", () => {
  it("accepts singular and quoted key variables without duplicates", () => {
    const p = poolsFromEnv({ ANTHROPIC_API_KEY: '"k1"', ANTHROPIC_API_KEYS: "k1,k2", GOOGLE_API_KEY: "g" });
    expect(p.claude!.keys).toEqual(["k1", "k2"]);
    expect(p.gemini!.size).toBe(1);
  });
  it("sends an output cap in each provider's own field", () => {
    expect(ADAPTERS.openai.body("m", "s", msg, 9)).toMatchObject({ max_completion_tokens: 9 });
    expect(ADAPTERS.openrouter.body("m", "s", msg, 9)).toMatchObject({ max_tokens: 9 });
    expect(ADAPTERS.claude.body("m", "s", msg, 9)).toMatchObject({ max_tokens: 9 });
    expect(ADAPTERS.gemini.body("m", "s", msg, 9)).toMatchObject({ generationConfig: { maxOutputTokens: 9 } });
  });
});
