import { useCallback, useEffect, useState } from "react";

export type UpdateState = "idle" | "checking" | "available" | "current" | "error";

/** True when the deployed build differs from the running one. Throws if the check can't be made. */
export async function checkForUpdate(current: string, base = "", f: typeof fetch = fetch): Promise<boolean> {
  const res = await f(`${base}/version.json?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("version check failed");
  const { id } = (await res.json()) as { id?: string };
  if (!id) throw new Error("bad version file");
  return id !== current;
}

export async function applyUpdate() {
  if ("serviceWorker" in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
  location.reload();
}

export function useUpdate() {
  const [state, setState] = useState<UpdateState>("idle");
  const check = useCallback(async (manual = false) => {
    if (manual) setState("checking");
    try { setState((await checkForUpdate(__BUILD_ID__, import.meta.env.VITE_API_BASE ?? "")) ? "available" : manual ? "current" : "idle"); }
    catch { setState((s) => (manual ? "error" : s)); }
  }, []);
  useEffect(() => {
    void check();
    const id = setInterval(() => void check(), 5 * 60_000);
    const vis = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", vis); };
  }, [check]);
  return { state, check, apply: applyUpdate };
}
