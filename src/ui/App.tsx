import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, User } from "firebase/auth";
import { auth, configured } from "./firebase";

const AGENTS = ["pipeline", "planner", "researcher", "coder", "reviewer"] as const;
interface Step { agent: string; result: { provider: string; keyIndex: number; model: string; tokens: { input: number; output: number } } }

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [agent, setAgent] = useState<(typeof AGENTS)[number]>("pipeline");
  const [task, setTask] = useState("");
  const [answer, setAnswer] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => (auth ? onAuthStateChanged(auth, setUser) : undefined), []);

  if (!configured || !auth) return <main><h1>Sigma console</h1><p role="alert">Firebase isn't configured. Copy .env.example to .env and set the VITE_FIREBASE_* values.</p></main>;

  async function sign(kind: "in" | "up") {
    setErr("");
    try { await (kind === "in" ? signInWithEmailAndPassword : createUserWithEmailAndPassword)(auth!, email, pw); }
    catch { setErr("Couldn't sign you in. Check your email and password."); }
  }
  async function run() {
    if (!task.trim()) { setErr("Enter a task"); return; }
    setBusy(true); setErr(""); setAnswer(""); setSteps([]);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${await user!.getIdToken()}` }, body: JSON.stringify({ task, agent }) });
      const data = (await res.json()) as { answer: string; steps: Step[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setAnswer(data.answer); setSteps(data.steps);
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

  return (
    <main>
      <header className="row between"><h1>Sigma console</h1><button className="ghost" onClick={() => signOut(auth!)}>Sign out</button></header>
      <div className="chips" role="radiogroup" aria-label="Agent">
        {AGENTS.map((a) => <button key={a} role="radio" aria-checked={agent === a} className={agent === a ? "chip on" : "chip"} onClick={() => setAgent(a)}>{a}</button>)}
      </div>
      <label>Task<textarea rows={4} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Compare three vector databases" /></label>
      {err && <p role="alert" className="err">{err}</p>}
      <button disabled={busy} onClick={run}>{busy ? "Running…" : "Run agents"}</button>
      {steps.length > 0 && <ul className="steps">{steps.map((s, i) => <li key={i}><b>{s.agent}</b> via {s.result.provider} key {s.result.keyIndex + 1} <span>{s.result.tokens.input + s.result.tokens.output} tokens</span></li>)}</ul>}
      {answer && <pre className="answer">{answer}</pre>}
    </main>
  );
}
