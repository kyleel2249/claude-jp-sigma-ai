import { describe, expect, it, vi } from "vitest";
import { KeyPool, poolsFromEnv } from "../src/shared/keypool";
import { AGENTS, AUTO_MODEL, FREE_MODEL, runAgent, runPipeline } from "../src/shared/orchestrator";
import type { PipelineEvent } from "../src/shared/orchestrator";

vi.spyOn(console, "warn").mockImplementation(() => {});
const planner = AGENTS[0];
const msg = [{ role: "user" as const, content: "x" }];
const chat = (text: string, finish = "stop") => new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
const fail = (status: number) => new Response("{}", { status });
const sent = (init: RequestInit) => JSON.parse(init.body as string);
const first = (init: RequestInit): string => sent(init).model ?? sent(init).models[0];
const pools = (...keys: string[]) => ({ openrouter: new KeyPool(keys.length ? keys : ["o"]) });
const sse = (...events: (object | string)[]) =>
  new Response(events.map((e) => (typeof e === "string" ? e : `data: ${JSON.stringify(e)}`) + "\n\n").join(""), { headers: { "content-type": "text/event-stream" } });
const delta = (content: string) => ({ model: "m/live", choices: [{ delta: { content } }] });
const end = { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } };

describe("credit, key and model failures", () => {
  it("retries smaller on 402, then uses the free router", async () => {
    const calls: [string, number][] = [];
    const f = async (_u: string, init: RequestInit) => {
      calls.push([first(init), sent(init).max_tokens]);
      return first(init) === FREE_MODEL ? chat("free answer") : fail(402);
    };
    const r = await runAgent(planner, msg, pools(), f, { all: "paid/override" });
    expect(r).toMatchObject({ text: "free answer", free: true });
    expect(calls).toEqual([["paid/override", 4096], ["paid/override", 1024], [FREE_MODEL, 4096]]);
  });
  it("tries a second, funded key", async () => {
    const f = async (_u: string, init: RequestInit) => ((init.headers as Record<string, string>).authorization === "Bearer empty" ? fail(402) : chat("ok"));
    expect((await runAgent(planner, msg, pools("empty", "funded"), f)).keyIndex).toBe(1);
  });
  it("explains the fix when everything is refused, and can disable the free router", async () => {
    const used: string[] = [];
    const f = async (_u: string, init: RequestInit) => { used.push(first(init)); return fail(402); };
    await expect(runAgent(planner, msg, pools(), f, undefined, { freeFallback: false })).rejects.toThrow(/add credit/);
    expect(used).not.toContain(FREE_MODEL);
  });
  it("falls back to the auto router only when the model IDs are rejected", async () => {
    const used: string[] = [];
    const f = async (_u: string, init: RequestInit) => { used.push(first(init)); return first(init) === AUTO_MODEL ? chat("auto") : fail(400); };
    expect((await runAgent(planner, msg, pools(), f)).text).toBe("auto");
    expect(used).toEqual([planner.models[0], AUTO_MODEL]);
  });
  it("does not lock out the only key after a rate limit or outage", async () => {
    for (const status of [429, 503]) {
      const p = pools();
      const f = async (_u: string, init: RequestInit) => (first(init) === FREE_MODEL ? chat("free") : fail(status));
      expect((await runAgent(planner, msg, p, f)).text).toBe("free");
      expect(p.openrouter.available()).toBe(1);
    }
  });
  it("says when keys are cooling down", async () => {
    const p = pools(); p.openrouter.cooldown(0, 60_000);
    await expect(runAgent(planner, msg, p, async () => chat("x"))).rejects.toThrow(/cooling down/);
  });
});

describe("streaming", () => {
  it("passes text on as it arrives, skipping keep-alive comments", async () => {
    const got: string[] = [];
    const f = async () => sse(": OPENROUTER PROCESSING", delta("Hel"), delta("lo"), end, "data: [DONE]");
    const r = await runAgent(planner, msg, pools(), f, undefined, { onDelta: (t) => got.push(t) });
    expect(got).toEqual(["Hel", "lo"]);
    expect(r).toMatchObject({ text: "Hello", model: "m/live", tokens: { input: 5, output: 2, cached: 0 }, truncated: false });
  });
  it("discards partial text and retries after a mid-stream error or a dropped connection", async () => {
    for (const broken of [[delta("par"), { error: { code: 502 }, choices: [{ finish_reason: "error" }] }], [delta("par")]]) {
      let n = 0, shown = "";
      const f = async () => (n++ === 0 ? sse(...broken) : sse(delta("whole"), end));
      const r = await runAgent(planner, msg, pools("a", "b"), f, undefined, { onDelta: (t) => (shown += t), onReset: () => (shown = "") });
      expect([r.text, shown]).toEqual(["whole", "whole"]);
    }
  });
  it("stops without retrying once the caller cancels", async () => {
    const abort = new AbortController();
    let calls = 0;
    const f = async () => { calls++; abort.abort(); throw new Error("aborted"); };
    await expect(runAgent(planner, msg, pools(), f, undefined, { signal: abort.signal })).rejects.toThrow(/cancelled/);
    expect(calls).toBe(1);
  });
});

describe("pipeline", () => {
  it("runs planner and researcher together and streams only the reviewer", async () => {
    const events: PipelineEvent[] = [];
    let active = 0, peak = 0;
    const f = async (_u: string, init: RequestInit) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return sent(init).stream ? sse(delta("final"), end) : chat("work");
    };
    const out = await runPipeline("Implement an API", pools(), f, undefined, { onEvent: (e) => events.push(e) });
    expect(peak).toBe(2);
    expect(out.steps.map((s) => s.agent)).toEqual(["planner", "researcher", "coder", "reviewer"]);
    expect(out.answer).toBe("final");
    expect(events.filter((e) => e.type === "delta")).toEqual([{ type: "delta", text: "final" }]);
    expect(out.incomplete).toBe(false);
  });
  it("warns when research had no live search", async () => {
    const out = await runPipeline("Compare two ideas", pools(), async () => chat("done"), { all: "x/y" });
    expect(out.warnings.join()).toMatch(/no live web search/);
  });
  it("fails when the planner fails", async () => {
    const f = async (_u: string, init: RequestInit) => (sent(init).messages[0].content.startsWith("Break the task") ? fail(422) : chat("r"));
    await expect(runPipeline("Compare two ideas", pools(), f)).rejects.toThrow(/planner/);
  });
  it("keeps finished work when the reviewer fails, and flags truncation", async () => {
    const f = async (_u: string, init: RequestInit) => (sent(init).messages.at(-1).content.includes("Audit the work") ? fail(422) : chat("work", "length"));
    const out = await runPipeline("Compare two ideas", pools(), f);
    expect(out.incomplete).toBe(true);
    expect(out.answer).toMatch(/Not reviewed[\s\S]*work/);
    expect(out.warnings.join()).toMatch(/reviewer stage failed/);
    expect(out.warnings.join()).toMatch(/cut off/);
  });
});

describe("configuration", () => {
  it("accepts singular and quoted key variables without duplicates", () => {
    const p = poolsFromEnv({ OPENROUTER_API_KEY: '"k1"', OPENROUTER_API_KEYS: "k1,k2" });
    expect(p.openrouter!.keys).toEqual(["k1", "k2"]);
  });
});
