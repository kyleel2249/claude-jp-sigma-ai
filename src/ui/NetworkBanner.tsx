import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

const bar: CSSProperties = {
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: 1000,
  padding: "10px 16px calc(10px + env(safe-area-inset-bottom))",
  background: "#3a2a07",
  color: "#ffd88a",
  borderTop: "1px solid #e8a93a",
  font: "13px/1.4 'DM Sans', system-ui, sans-serif",
  textAlign: "center",
};

/** Tells the user when the device loses its connection, since every task needs the server. */
export function NetworkBanner() {
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  if (online) return null;
  return (
    <div role="status" aria-live="polite" style={bar}>
      You're offline. Tasks can't run until your connection is back.
    </div>
  );
}
