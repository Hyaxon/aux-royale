import { useEffect, useState } from 'react';

/** Re-renders every `intervalMs` and returns `clock()` (e.g. the server clock). */
export function useNow(clock: () => number, intervalMs = 250): number {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const id = setInterval(() => setNow(clock()), intervalMs);
    return () => clearInterval(id);
  }, [clock, intervalMs]);
  return now;
}
