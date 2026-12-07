import { ChatMessage } from "./types";

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export class ResponseCache<V> {
  private m = new Map<string, { v: V; t: number }>();
  constructor(private max = 200, private ttl = 600_000, private now: () => number = Date.now) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (this.now() - e.t > this.ttl) { this.m.delete(k); return undefined; }
    this.m.delete(k); this.m.set(k, e);
    return e.v;
  }
  set(k: string, v: V) {
    this.m.set(k, { v, t: this.now() });
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
}

/** Keep the newest messages that fit the token budget; the last message is always kept. */
export function trimHistory(msgs: ChatMessage[], maxTokens: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  let used = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const t = estimateTokens(msgs[i].content);
    if (out.length && used + t > maxTokens) break;
    out.unshift(msgs[i]); used += t;
  }
  return out;
}
