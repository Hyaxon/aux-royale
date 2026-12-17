import { useEffect } from 'react';
import { audio, useAudioRunning } from './audio';

/**
 * A metronome count-in during the short pause before a song starts, so the silence sounds
 * intentional: one soft click per whole second left, the last one higher, like "two, one, go".
 */

/** Server times of the clicks still to come before `startsAt`: one per whole second before it. */
export function leadInTicks(startsAt: number, now: number): number[] {
  const ticks: number[] = [];
  for (let t = startsAt - 1000; t > now; t -= 1000) ticks.unshift(t);
  return ticks;
}

/** Schedule the count-in clicks for a song that starts at `startsAt` (server time). */
export function useLeadInTicks(startsAt: number, active: boolean, serverNow: () => number) {
  const running = useAudioRunning();
  useEffect(() => {
    if (!active || !running) return;
    const { ctx, master } = audio();
    const now = serverNow();
    const nodes = leadInTicks(startsAt, now).map((t) => {
      const when = ctx.currentTime + (t - now) / 1000;
      const last = startsAt - t <= 1000;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = last ? 1320 : 880;
      // A short, soft click: quick attack, fast decay.
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(0.25, when + 0.004);
      env.gain.exponentialRampToValueAtTime(0.001, when + 0.07);
      osc.connect(env).connect(master);
      osc.start(when);
      osc.stop(when + 0.08);
      return { osc, env };
    });
    return () => {
      for (const { osc, env } of nodes) {
        try {
          osc.stop();
        } catch {
          // already stopped
        }
        osc.disconnect();
        env.disconnect();
      }
    };
  }, [startsAt, active, running, serverNow]);
}
