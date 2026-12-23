import { useEffect, useState } from "react";

// Ticks so freshness labels age on their own. Null until the first tick keeps
// the server and first client render identical.
export default function useNow(intervalMs = 5000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
