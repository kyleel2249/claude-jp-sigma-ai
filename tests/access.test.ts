import { describe, expect, it, vi } from "vitest";
import { onRequestPost } from "../functions/api/chat";
import { onRequestGet as status } from "../functions/api/status";

vi.spyOn(console, "warn").mockImplementation(() => {});
const post = (headers: Record<string, string>) =>
  onRequestPost({ request: new Request("https://site.example/api/chat", { method: "POST", headers, body: JSON.stringify({ task: "hi" }) }), env: {} } as never);
const json = { "content-type": "application/json" };

describe("API without sign-in", () => {
  it("accepts the site itself and the Android app with no credentials", async () => {
    // 503 = got past the access checks and found no OpenRouter key in this empty environment.
    for (const origin of ["https://site.example", "https://localhost", "capacitor://localhost"])
      expect((await post({ ...json, origin })).status).toBe(503);
    expect((await status({ request: new Request("https://site.example/api/status"), env: {} } as never)).status).toBe(200);
  });
  it("refuses other websites and form-style posts that would skip the browser preflight", async () => {
    expect((await post({ ...json, origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ "content-type": "text/plain" })).status).toBe(415);
  });
  it("still rate limits each address", async () => {
    const from = { ...json, "cf-connecting-ip": "203.0.113.9" };
    for (let i = 0; i < 20; i++) expect((await post(from)).status).toBe(503);
    expect((await post(from)).status).toBe(429);
  });
});
