import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, User } from "firebase/auth";
import { addDoc, collection, getDocs, limit, orderBy, query, serverTimestamp } from "firebase/firestore";
import { auth, configured, db } from "./firebase";
import { useUpdate } from "./update";

const AGENTS = ["pipeline", "planner", "researcher", "coder", "reviewer"] as const;
type Tab = "run" | "keys" | "usage";
interface Tokens { input: number; output: number; cached: number }
interface Step { agent: string; result: { provider: string; keyIndex: number; model: string; tokens: Tokens } }
interface Prov { provider: string; configured: boolean; size: number; available: number }
interface Run { agent: string; input: number; output: number; cached: number; saved: number }

const AUTH_MSG: Record<string, string> = {
  "auth/operation-not-allowed": "Email/Password sign-in isn't enabled in the Firebase console.",
  "auth/network-request-failed": "Can't reach Firebase. Check your connection.",
  "auth/invalid-api-key": "The Firebase API key is invalid.",
  "auth/email-already-in-use": "That email already has an account. Sign in instead.",
  "auth/weak-password": "Use a password of at least 6 characters.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
};

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<Tab>("run");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [agent, setAgent] = useState<(typeof AGENTS)[number]>("pipeline");
  const [task, setTask] = useState("");
  const [answer, setAnswer] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [fromCache, setFromCache] = useState(false);
  const [provs, setProvs] = useState<Prov[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const upd = useUpdate();

  useEffect(() => (auth ? onAuthStateChanged(auth, setUser) : undefined), []);
  useEffect(() => { if (user && tab === "keys") void loadKeys(); if (user && tab === "usage") void loadUsage(); }, [user, tab]);

  const authed = async (path: string, init?: RequestInit) => {
    let res: Response;
    try {
      res = await fetch(`${import.meta.env.VITE_API_BASE ?? ""}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${await user!.getIdToken()}` } });
    } catch { throw new Error("Can't reach the server. Check your connection."); }
    const data = (await res.json().catch(() => null)) as any;
    if (!res.ok) {
      const base = data?.error ?? (res.status === 404 ? "API not found. The Cloudflare Pages Functions aren't deployed at this address." : `Request failed (${res.status})`);
      throw new Error(data?.detail ? `${base} ${data.detail}` : base);
    }
    return data;
  };
  async function loadKeys() { setErr(""); try { setProvs((await authed("/api/status")).providers); } catch (e) { setErr((e as Error).message); } }
  async function loadUsage() {
    setErr("");
    try { const snap = await getDocs(query(collection(db!, "users", user!.uid, "runs"), orderBy("at", "desc"), limit(50))); setRuns(snap.docs.map((d) => d.data() as Run)); }
    catch { setErr("Couldn't load usage. Try again."); }
  }

  if (!configured || !auth) return <main><h1>Sigma console</h1><p role="alert">Firebase isn't configured. Copy .env.example to .env and set the VITE_FIREBASE_* values.</p></main>;

  async function sign(kind: "in" | "up") {
    setErr("");
    try { await (kind === "in" ? signInWithEmailAndPassword : createUserWithEmailAndPassword)(auth!, email, pw); }
    catch (e) { setErr(AUTH_MSG[(e as { code?: string }).code ?? ""] ?? "Couldn't sign you in. Check your email and password."); }
  }
  async function run() {
    if (!task.trim()) { setErr("Enter a task"); return; }
    setBusy(true); setErr(""); setAnswer(""); setSteps([]);
    try {
      const d = await authed("/api/chat", { method: "POST", body: JSON.stringify({ task, agent }) });
      setAnswer(d.answer); setSteps(d.steps); setFromCache(Boolean(d.cached));
      const sum = (f: (t: Tokens) => number) => (d.steps as Step[]).reduce((n, s) => n + f(s.result.tokens), 0);
      await addDoc(collection(db!, "users", user!.uid, "runs"), { at: serverTimestamp(), agent, input: d.cached ? 0 : sum((t) => t.input), output: d.cached ? 0 : sum((t) => t.output), cached: d.cached ? 0 : sum((t) => t.cached), saved: d.cached ? d.savedTokens : 0 }).catch(() => undefined);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (!user) return (
    <main>
      <h1>Sigma console</h1>
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
      <label>Password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
      {err && <p role="alert" className="err">{err}</p>}
      <div className="row"><button onClick={() => sign("in")}>Sign in</button><button className="ghost" onClick={() => sign("up")}>Create account</button></div>
    </main>
  );

  const tot = runs.reduce((a, r) => ({ input: a.input + r.input, output: a.output + r.output, cached: a.cached + r.cached, saved: a.saved + r.saved }), { input: 0, output: 0, cached: 0, saved: 0 });
  return (
    <main>
      <header className="row between"><h1>Sigma console</h1><button className="ghost" onClick={() => signOut(auth!)}>Sign out</button></header>
      {upd.state === "available" && <div className="banner" role="status"><span>A new version is available.</span><button onClick={upd.apply}>Update now</button></div>}
      <nav className="row" aria-label="Sections">{(["run", "keys", "usage"] as Tab[]).map((t) => <button key={t} aria-current={tab === t} className={tab === t ? "chip on" : "chip"} onClick={() => { setErr(""); setTab(t); }}>{t === "run" ? "Chat" : t === "keys" ? "Keys" : "Usage"}</button>)}<button className="ghost" onClick={() => upd.check(true)} disabled={upd.state === "checking"}>{upd.state === "checking" ? "Checking…" : upd.state === "current" ? "Up to date" : upd.state === "error" ? "Check failed, retry" : "Check for updates"}</button></nav>
      {err && <p role="alert" className="err">{err}</p>}
      {tab === "run" && <>
        <div className="chips" role="radiogroup" aria-label="Agent">
          {AGENTS.map((a) => <button key={a} role="radio" aria-checked={agent === a} className={agent === a ? "chip on" : "chip"} onClick={() => setAgent(a)}>{a}</button>)}
        </div>
        <label>Task<textarea rows={4} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Compare three vector databases" /></label>
        <button disabled={busy} onClick={run}>{busy ? "Running…" : "Run agents"}</button>
        {steps.length > 0 && <ul className="steps">{steps.map((s, i) => <li key={i}><b>{s.agent}</b> via {s.result.provider} key {s.result.keyIndex + 1}, {s.result.tokens.input + s.result.tokens.output} tokens{s.result.tokens.cached ? `, ${s.result.tokens.cached} from provider cache` : ""}</li>)}{fromCache && <li>Served from response cache, no provider calls</li>}</ul>}
        {answer && <pre className="answer">{answer}</pre>}
      </>}
      {tab === "keys" && <div className="grid">{provs.map((p) => <div key={p.provider} className="card"><b>{p.provider}</b><span className={!p.configured ? "mut" : p.available < p.size ? "warn" : "ok"}>{p.configured ? `${p.available} of ${p.size} keys ready` : "No keys set"}</span></div>)}{provs.length === 0 && !err && <p className="mut">Loading…</p>}{provs.length > 0 && provs.every((p) => !p.configured) && <p role="alert" className="err">No provider keys are set on the server. Add ANTHROPIC_API_KEYS (or another *_API_KEYS variable) as Cloudflare Pages secrets, then redeploy.</p>}</div>}
      {tab === "usage" && <div>
        <div className="grid"><div className="card"><b>{tot.input + tot.output}</b><span className="mut">tokens used (last {runs.length} runs)</span></div><div className="card"><b>{tot.cached}</b><span className="mut">read from provider cache</span></div><div className="card"><b>{tot.saved}</b><span className="mut">saved by response cache</span></div></div>
        {runs.length === 0 && <p className="mut">Run a task to see usage here.</p>}
      </div>}
    </main>
  );
}
