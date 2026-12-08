import { describe, expect, it } from "vitest";
import { addRun, clearRuns, loadRuns, MAX_RUNS, Run } from "../src/ui/history";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const run = (at: number): Run => ({ agent: "planner", input: 1, output: 2, cached: 0, saved: 0, at });

describe("on-device usage history", () => {
  it("saves newest first, caps the list and clears", () => {
    const store = memory();
    let runs: Run[] = [];
    for (let i = 0; i < MAX_RUNS + 3; i++) runs = addRun(runs, run(i), store);
    expect(loadRuns(store)).toHaveLength(MAX_RUNS);
    expect(loadRuns(store)[0].at).toBe(MAX_RUNS + 2);
    expect(clearRuns(store)).toEqual([]);
    expect(loadRuns(store)).toEqual([]);
  });
  it("survives corrupt or blocked storage", () => {
    const store = memory();
    store.setItem("sigma.runs", "{nope");
    expect(loadRuns(store)).toEqual([]);
    store.setItem("sigma.runs", JSON.stringify([run(1), { agent: 3 }]));
    expect(loadRuns(store)).toEqual([run(1)]);
    const blocked = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(loadRuns(blocked)).toEqual([]);
    expect(addRun([], run(1), blocked)).toEqual([run(1)]);
    expect(clearRuns(blocked)).toEqual([]);
  });
});
