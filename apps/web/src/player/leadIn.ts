import { useEffect } from 'react';
import { audio, useAudioRunning } from './audio';

/**
 * A metronome count-in during the short pause before a song starts, so the silence sounds
 * intentional: a click on every number of the countdown (3, 2, 1), the last one higher, timed to
 * the moment each number appears (see useSecondsUntil).
 */

/**
 * Server times of the clicks still to come: one now, for the number already showing, then one each
 * time the number drops (every whole second before `startsAt`). None once the song has started.
 */
export function leadInTicks(startsAt: number, now: number): number[] {
  if (startsAt <= now) return [];
  const ticks = [now];
  for (let t = startsAt - Math.ceil((startsAt - now) / 1000 - 1) * 1000; t < startsAt; t += 1000) {
    if (t > now + 50) ticks.push(t);
  }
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
