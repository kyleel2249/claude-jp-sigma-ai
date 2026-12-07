import { describe, expect, it } from "vitest";
import { KeyPool, parseKeys } from "../src/shared/keypool";
import { AGENTS, requiresCoder, runAgent } from "../src/shared/orchestrator";
import { ADAPTERS } from "../src/shared/providers";
import { ResponseCache, trimHistory, estimateTokens } from "../src/shared/tokens";
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const planner = AGENTS[0];
describe("KeyPool", () => {
 it("rotates and skips cooled keys", () => { let t=0; const p=new KeyPool(["a","b"],()=>t); expect(p.next()!.key).toBe("a"); p.cooldown(1,100); expect(p.next()!.key).toBe("a"); expect(p.available()).toBe(1); t=200; expect(p.available()).toBe(2); });
 it("parses comma lists",()=>expect(parseKeys(" a, ,b ")).toEqual(["a","b"]));
});
describe("runAgent",()=>{
 it("rotates to next key on 429",async()=>{const seen:string[]=[];const f=async(_u:string,init:RequestInit)=>{const k=(init.headers as Record<string,string>)["x-api-key"];seen.push(k);return k==="k1"?new Response("{}",{status:429}):ok({content:[{type:"text",text:"hi"}],usage:{input_tokens:1,output_tokens:2}});};const r=await runAgent(planner,[{role:"user",content:"x"}],{claude:new KeyPool(["k1","k2"])},f);expect(seen).toEqual(["k1","k2"]);expect(r.text).toBe("hi");expect(r.keyIndex).toBe(1);});
 it("falls back to next provider",async()=>{const f=async()=>ok({choices:[{message:{content:"via-or"}}],usage:{prompt_tokens:3,completion_tokens:4}});const r=await runAgent(planner,[{role:"user",content:"x"}],{openrouter:new KeyPool(["o1"])},f);expect(r.provider).toBe("openrouter");expect(r.tokens).toEqual({input:3,output:4,cached:0});});
 it("throws when every provider fails",async()=>{const f=async()=>new Response("{}",{status:500});await expect(runAgent(planner,[{role:"user",content:"x"}],{claude:new KeyPool(["k"])},f)).rejects.toThrow(/All providers failed/);});
});
describe("conditional coder routing",()=>{it("routes implementation tasks to coder",()=>expect(requiresCoder("Implement a TypeScript API and add tests")).toBe(true));it("does not route ordinary research to coder",()=>expect(requiresCoder("Compare the history of two philosophies")).toBe(false));expect(AGENTS.map(a=>a.id)).toContain("coder");});
describe("adapters",()=>{it("parses gemini output",()=>expect(ADAPTERS.gemini.parse({candidates:[{content:{parts:[{text:"g"}]}}]}).text).toBe("g"));it("keeps Gemini key out of URL",()=>expect(ADAPTERS.gemini.url("m","SECRET")).not.toContain("SECRET"));});
describe("tokens and cache",()=>{it("estimates tokens",()=>expect(estimateTokens("abcdefgh")).toBe(2));it("trims old history but keeps newest",()=>{const m=[{role:"user" as const,content:"a".repeat(400)},{role:"assistant" as const,content:"b".repeat(400)},{role:"user" as const,content:"c".repeat(400)}];expect(trimHistory(m,250).map(x=>x.content[0])).toEqual(["b","c"]);expect(trimHistory([m[0]],1)).toHaveLength(1);});it("expires and evicts cache",()=>{let t=0;const c=new ResponseCache<number>(2,100,()=>t);c.set("a",1);c.set("b",2);c.set("c",3);expect(c.get("a")).toBeUndefined();expect(c.get("b")).toBe(2);t=500;expect(c.get("b")).toBeUndefined();});});
import { checkForUpdate } from "../src/ui/update";
describe("checkForUpdate",()=>{const f=(body:unknown,status=200)=>(async()=>new Response(JSON.stringify(body),{status})) as unknown as typeof fetch;it("detects newer deployment",async()=>expect(await checkForUpdate("a","",f({id:"b"}))).toBe(true));it("reports current when ids match",async()=>expect(await checkForUpdate("a","",f({id:"a"}))).toBe(false));it("throws on failed or malformed responses",async()=>{await expect(checkForUpdate("a","",f({},404))).rejects.toThrow();await expect(checkForUpdate("a","",f({}))).rejects.toThrow();});});
