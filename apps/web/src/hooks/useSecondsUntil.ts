import { useEffect, useReducer } from 'react';

/**
 * Whole seconds left until `target` (rounded up, never negative), re-rendering exactly when the
 * number changes rather than on a polling interval, so a countdown and its clicks stay in step.
 */
export function useSecondsUntil(target: number, clock: () => number): number {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const left = target - clock();
      if (left <= 0) return;
      // Milliseconds until the shown number drops by one.
      const untilChange = left - (Math.ceil(left / 1000) - 1) * 1000;
      timer = setTimeout(() => {
        rerender();
        schedule();
      }, untilChange + 1);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [target, clock]);
  return Math.max(0, Math.ceil((target - clock()) / 1000));
}
