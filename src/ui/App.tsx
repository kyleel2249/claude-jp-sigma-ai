import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, User } from "firebase/auth";
import { addDoc, collection, getDocs, limit, orderBy, query, serverTimestamp } from "firebase/firestore";
import { auth, configured, db } from "./firebase";
import { useUpdate } from "./update";
import { AGENTS as AGENT_DEFS } from "../shared/orchestrator";
import { readSSE } from "../shared/sse";
import { Activity, Bot, Clock, Cloud, Cpu, Grid, LogOut, Refresh, Send, Zap } from "./icons";

type Tab = "run" | "keys" | "usage";
type Mode = "team" | "single";
interface Tokens { input: number; output: number; cached: number }
interface Step { agent: string; result: { provider: string; keyIndex: number; model: string; tokens: Tokens } }
interface Prov { provider: string; configured: boolean; size: number; available: number }
interface Run { agent: string; input: number; output: number; cached: number; saved: number; at?: { toDate?: () => Date } }

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "run", label: "Dashboard", icon: <Grid size={16} /> },
  { id: "keys", label: "Models & APIs", icon: <Cpu size={16} /> },
  { id: "usage", label: "Usage", icon: <Activity size={16} /> },
];
const ROLE: Record<string, string> = { planner: "Planning", researcher: "Research", coder: "Development", reviewer: "Audit" };
const IN_PIPELINE = ["planner", "researcher", "coder", "reviewer"];
const PROV_NAME: Record<string, string> = { openrouter: "OpenRouter" };
const STAGE_MARK = { start: "working", done: "done", failed: "failed" } as const;
const AUTH_MSG: Record<string, string> = {
  "auth/operation-not-allowed": "Email/Password sign-in isn't enabled in the Firebase console.",
  "auth/network-request-failed": "Can't reach Firebase. Check your connection.",
  "auth/invalid-api-key": "The Firebase API key is invalid.",
  "auth/email-already-in-use": "That email already has an account. Sign in instead.",
  "auth/weak-password": "Use a password of at least 6 characters.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
};

function Hero() {
  return (
    <section className="hero">
      <Cpu size={48} />
      <div>
        <small className="cap">One workspace. Many intelligences.</small>
        <h1>Think bigger with collective AI.</h1>
        <p>A specialist agent team on OpenRouter, with live answers, key pools and automatic model fallback.</p>
      </div>
    </section>
  );
}

function ProviderCards({ provs, msg }: { provs: Prov[]; msg: string }) {
  if (provs.length === 0) return <p className="mut">{msg}</p>;
  return (
    <section className="providers">
      {provs.map((p) => (
        <article key={p.provider} className="panel">
          <b>{PROV_NAME[p.provider] ?? p.provider}</b>
          <small>Key pool</small>
          <span className={!p.configured ? "mut" : p.available < p.size ? "warn" : "ok"}>{p.configured ? `${p.available} of ${p.size} keys ready` : "No keys set"}</span>
        </article>
      ))}
    </section>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<Tab>("run");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [mode, setMode] = useState<Mode>("team");
  const [one, setOne] = useState("planner");
  const [task, setTask] = useState("");
  const [answer, setAnswer] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [fromCache, setFromCache] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [provs, setProvs] = useState<Prov[]>([]);
  const [provErr, setProvErr] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, keyof typeof STAGE_MARK>>({});
  const [timing, setTiming] = useState("");
  const aborter = useRef<AbortController | null>(null);
  const upd = useUpdate();
  const agent = mode === "team" ? "pipeline" : one;

  useEffect(() => (auth ? onAuthStateChanged(auth, setUser) : undefined), []);
  useEffect(() => { if (!user) return; void loadKeys(tab !== "keys"); void loadUsage(tab !== "usage"); }, [user, tab]);

  const send = async (path: string, init?: RequestInit) => {
    try {
      return await fetch(`${import.meta.env.VITE_API_BASE ?? ""}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${await user!.getIdToken()}` } });
    } catch { throw new Error("Can't reach the server. Check your connection."); }
  };
  const readReply = async (res: Response) => {
    const data = (await res.json().catch(() => null)) as any;
    if (!res.ok) {
      const base = data?.error ?? (res.status === 404 ? "API not found. The Cloudflare Pages Functions aren't deployed at this address." : `Request failed (${res.status})`);
      throw new Error(data?.detail ? `${base} ${data.detail}` : base);
    }
    return data;
  };
  const authed = async (path: string, init?: RequestInit) => readReply(await send(path, init));
  /** Runs a task, showing stages and the answer as they arrive. Returns the final result. */
  const streamRun = async (signal: AbortSignal) => {
    const started = performance.now();
    const secs = () => ((performance.now() - started) / 1000).toFixed(1);
    let first = "";
    const res = await send("/api/chat", { method: "POST", body: JSON.stringify({ task, agent, stream: true }), signal });
    if (!res.body || !res.headers.get("content-type")?.includes("text/event-stream")) return readReply(res);
    let result: any;
    await readSSE(res.body, (data) => {
      const e = JSON.parse(data);
      if (e.type === "delta") { first ||= secs(); setAnswer((a) => a + e.text); }
      else if (e.type === "reset") setAnswer("");
      else if (e.type === "stage") setProgress((p) => ({ ...p, [e.agent]: e.status }));
      else if (e.type === "error") throw new Error(`${e.error} ${e.detail ?? ""}`.trim());
      else if (e.type === "done") result = e;
    });
    if (!result) throw new Error("The connection dropped before the answer finished. Try again.");
    setTiming(`${first ? `First words after ${first}s, ` : ""}finished in ${secs()}s`);
    return result;
  };
  /** quiet = background refresh for the dashboard: failures show in the panel, not the error banner. */
  async function loadKeys(quiet = false) {
    if (!quiet) setErr("");
    try { setProvs((await authed("/api/status")).providers); setProvErr(""); }
    catch (e) { setProvErr((e as Error).message); if (!quiet) setErr((e as Error).message); }
  }
  async function loadUsage(quiet = false) {
    if (!quiet) setErr("");
    try { const snap = await getDocs(query(collection(db!, "users", user!.uid, "runs"), orderBy("at", "desc"), limit(50))); setRuns(snap.docs.map((d) => d.data() as Run)); }
    catch { if (!quiet) setErr("Couldn't load usage. Try again."); }
  }

  if (!configured || !auth) return <main className="content"><h1>Sigma AI</h1><p role="alert" className="err">Firebase isn't configured. Copy .env.example to .env and set the VITE_FIREBASE_* values.</p></main>;

  async function sign(kind: "in" | "up") {
    setErr("");
    try { await (kind === "in" ? signInWithEmailAndPassword : createUserWithEmailAndPassword)(auth!, email, pw); }
    catch (e) { setErr(AUTH_MSG[(e as { code?: string }).code ?? ""] ?? "Couldn't sign you in. Check your email and password."); }
  }
  async function run() {
    if (!task.trim()) { setErr("Enter a task"); return; }
    setBusy(true); setErr(""); setAnswer(""); setSteps([]); setWarnings([]); setProgress({}); setTiming(""); setFromCache(false);
    const controller = new AbortController();
    aborter.current = controller;
    try {
      const d = await streamRun(controller.signal);
      setAnswer(d.answer); setSteps(d.steps); setFromCache(Boolean(d.cached)); setWarnings(d.warnings ?? []);
      const sum = (f: (t: Tokens) => number) => (d.steps as Step[]).reduce((n, s) => n + f(s.result.tokens), 0);
      await addDoc(collection(db!, "users", user!.uid, "runs"), { at: serverTimestamp(), agent, input: d.cached ? 0 : sum((t) => t.input), output: d.cached ? 0 : sum((t) => t.output), cached: d.cached ? 0 : sum((t) => t.cached), saved: d.cached ? d.savedTokens : 0 }).catch(() => undefined);
      void loadUsage(true);
    } catch (e) { setErr(controller.signal.aborted ? "Run stopped." : (e as Error).message); } finally { setBusy(false); }
  }

  const footer = <footer>Sigma AI · Web + Android · Firebase Auth + Firestore · Cloudflare AI gateway</footer>;

  if (!user) return (
    <div className="layout">
      <aside className="side">
        <div className="brand"><Cpu size={28} /><b>Sigma AI</b></div>
        <div className="infra"><span className="cap">Infrastructure</span><span><Cloud size={15} /> Firebase + Cloudflare</span></div>
      </aside>
      <main className="content">
        <header className="top"><span>Workspace / Sign in</span><small className="st off">● Sign-in required</small></header>
        <Hero />
        <section className="work one">
          <article className="panel">
            <h2>Firebase Authentication</h2>
            <p className="mut">Sign in with your email and password, or create an account.</p>
            <form onSubmit={(e) => { e.preventDefault(); void sign("in"); }}>
              <label htmlFor="em">Email</label>
              <input id="em" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="Email address" />
              <label htmlFor="pw">Password</label>
              <input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" placeholder="Password (6+ characters)" />
              {err && <p role="alert" className="err">{err}</p>}
              <div className="row"><button type="submit" className="send">Sign in</button><button type="button" onClick={() => void sign("up")}>Create account</button></div>
            </form>
          </article>
        </section>
        {footer}
      </main>
    </div>
  );

  const tot = runs.reduce((a, r) => ({ input: a.input + r.input, output: a.output + r.output, cached: a.cached + r.cached, saved: a.saved + r.saved }), { input: 0, output: 0, cached: 0, saved: 0 });
  const ready = provs.filter((p) => p.configured).length;
  const tabLabel = TABS.find((t) => t.id === tab)!.label;
  const runList = (n: number) => runs.slice(0, n).map((r, i) => (
    <div className="agent" key={i}>
      <Clock size={16} />
      <div className="grow"><b>{r.agent}</b><small>{r.at?.toDate?.().toLocaleString() ?? "just now"}</small></div>
      <small>{r.input + r.output} tokens{r.saved ? `, ${r.saved} saved` : ""}</small>
    </div>
  ));

  return (
    <div className="layout">
      <aside className="side">
        <div className="brand"><Cpu size={28} /><b>Sigma AI</b></div>
        <span className="cap">Workspace</span>
        <nav aria-label="Sections" className="navlist">
          {TABS.map((t) => <button key={t.id} aria-current={tab === t.id ? "page" : undefined} className={tab === t.id ? "nav on" : "nav"} onClick={() => { setErr(""); setTab(t.id); }}>{t.icon}{t.label}</button>)}
        </nav>
        <div className="infra"><span className="cap">Infrastructure</span><span><Cloud size={15} /> Firebase + Cloudflare</span></div>
      </aside>
      <main className="content">
        <header className="top">
          <span>Workspace / {tabLabel}</span>
          <div className="right">
            <small className="st">● Authenticated</small>
            <button onClick={() => upd.check(true)} disabled={upd.state === "checking"}><Refresh size={14} />{upd.state === "checking" ? "Checking…" : upd.state === "current" ? "Up to date" : upd.state === "error" ? "Check failed, retry" : "Check for updates"}</button>
            <button onClick={() => signOut(auth!)}><LogOut size={14} /> Sign out</button>
          </div>
        </header>
        {upd.state === "available" && <div className="banner" role="status"><span>A new version is available.</span><button onClick={upd.apply}>Update now</button></div>}
        {err && <p role="alert" className="err">{err}</p>}

        {tab === "run" && <>
          <Hero />
          <section className="stats">
            <article className="panel"><Bot /><b>{AGENT_DEFS.length} specialist agents</b><small>Plus a team pipeline</small></article>
            <article className="panel"><Cpu /><b>{provs.length ? `${ready} of ${provs.length} providers ready` : "Providers"}</b><small>{provs.length ? "Keys held on the server" : provErr ? "Status unavailable" : "Checking…"}</small></article>
            <article className="panel"><Activity /><b>{tot.input + tot.output} tokens used</b><small>Last {runs.length} runs</small></article>
            <article className="panel"><Zap /><b>{tot.saved} tokens saved</b><small>By the response cache</small></article>
          </section>
          <h2 className="sec">AI models &amp; providers</h2>
          <ProviderCards provs={provs} msg={provErr || "Checking provider status…"} />
          <section className="work">
            <article className="panel">
              <h2>AI agent team</h2>
              {AGENT_DEFS.map((a) => (
                <div className="agent" key={a.id}>
                  <Bot size={18} />
                  <div className="grow"><b>{a.name}</b><small>{ROLE[a.id] ?? a.id} · {a.models.join(" → ")}{IN_PIPELINE.includes(a.id) ? " · in pipeline" : ""}</small></div>
                  <i>{provs.length === 0 ? "Unknown" : provs.some((p) => p.available > 0) ? "Ready" : provs.some((p) => p.configured) ? "Cooling down" : "No keys"}</i>
                </div>
              ))}
              <h2 className="gap"><Clock size={17} /> Recent runs</h2>
              {runs.length === 0 ? <p className="mut">Run a task to see it here.</p> : runList(8)}
            </article>
            <article className="panel">
              <h2>Start a workflow</h2>
              <div className="tabs" role="group" aria-label="Mode">
                <button aria-pressed={mode === "team"} className={mode === "team" ? "active" : ""} onClick={() => setMode("team")}>Agent team</button>
                <button aria-pressed={mode === "single"} className={mode === "single" ? "active" : ""} onClick={() => setMode("single")}>Single agent</button>
              </div>
              {mode === "single" && <>
                <label htmlFor="route">Route to</label>
                <select id="route" value={one} onChange={(e) => setOne(e.target.value)}>{AGENT_DEFS.map((a) => <option value={a.id} key={a.id}>{a.name}</option>)}</select>
              </>}
              <label htmlFor="task">Task</label>
              <textarea id="task" value={task} onChange={(e) => setTask(e.target.value)} placeholder="What should your AI team accomplish?" />
              <button className="send" disabled={busy || !task.trim()} onClick={run}>{busy ? "Working…" : "Run task"} <Send size={16} /></button>
              {busy && <button type="button" onClick={() => aborter.current?.abort()}>Stop</button>}
              <label>Workflow output</label>
              {Object.keys(progress).length > 0 && <p className="mut" role="status">{Object.entries(progress).map(([id, s]) => `${id}: ${STAGE_MARK[s]}`).join(" · ")}{timing && ` · ${timing}`}</p>}
              <pre className="answer" aria-live="polite">{answer || (busy ? "Agents are working…" : "Results appear here.")}</pre>
              {warnings.length > 0 && <ul className="steps warn" role="status">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
              {steps.length > 0 && <ul className="steps">{steps.map((s, i) => <li key={i}><b>{s.agent}</b> via {s.result.model} on key {s.result.keyIndex + 1}, {s.result.tokens.input + s.result.tokens.output} tokens{s.result.tokens.cached ? `, ${s.result.tokens.cached} from provider cache` : ""}</li>)}{fromCache && <li>Served from response cache, no provider calls</li>}</ul>}
            </article>
          </section>
        </>}

        {tab === "keys" && <>
          <h2 className="sec gap">AI models &amp; providers</h2>
          <ProviderCards provs={provs} msg={provErr || "Loading…"} />
          <article className="panel">
            <h2><Bot size={17} /> Model per agent</h2>
            {AGENT_DEFS.map((a) => <div className="agent" key={a.id}><div className="grow"><b>{a.name}</b><small>{a.models.join(", then ")}</small></div></div>)}
            <p className="mut">These are the built-in defaults. A server-side MODEL_* variable overrides them.</p>
          </article>
          {provs.length > 0 && provs.every((p) => !p.configured) && <p role="alert" className="err">No OpenRouter key is set on the server. Add OPENROUTER_API_KEYS as an encrypted Cloudflare Pages secret, then redeploy.</p>}
        </>}

        {tab === "usage" && <>
          <h2 className="sec gap">Usage</h2>
          <section className="stats">
            <article className="panel"><Activity /><b>{tot.input + tot.output}</b><small>tokens used (last {runs.length} runs)</small></article>
            <article className="panel"><Cpu /><b>{tot.cached}</b><small>read from provider cache</small></article>
            <article className="panel"><Zap /><b>{tot.saved}</b><small>saved by response cache</small></article>
          </section>
          <article className="panel">
            <h2><Clock size={17} /> Recent runs</h2>
            {runs.length === 0 ? <p className="mut">Run a task to see usage here.</p> : runList(50)}
          </article>
        </>}
        {footer}
      </main>
    </div>
  );
}
