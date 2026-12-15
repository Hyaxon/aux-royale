import type { RateRound } from './rate';

/**
 * Consensus bonus awards. Every award is one row in `AWARD_RULES`: add a row to add an award.
 * Names and bonuses are working values (see #31).
 */

export type AwardId = 'hot-take' | 'bullseye' | 'cluster' | 'in-sync' | 'on-the-pulse';

/** Songs in a row needed for the streak awards. */
export const AWARD_STREAK = 3;
/** A Hot Take needs a song people actually disagree on: ratings at least this far apart. */
export const HOT_TAKE_MIN_SPREAD = 4;
/** Awards that compare you with "the group" need a group. */
export const AWARD_MIN_RATERS = 3;

export interface Award {
  id: AwardId;
  /** Everyone who earned this award on this song; each gets the bonus. */
  playerIds: string[];
  bonus: number;
}

/** What the rules get to look at for one song. */
export interface RoundFacts {
  /** [playerId, rating] for everyone who rated. */
  scores: [string, number][];
  mean: number;
  /** Songs in a row each player has been within 1 of the average, including this one. */
  pulse: ReadonlyMap<string, number>;
  /** Songs in a row each pair has been within 1 of each other, keyed by `pairKey`. */
  sync: ReadonlyMap<string, number>;
}

export interface AwardRule {
  id: AwardId;
  name: string;
  bonus: number;
  description: string;
  /** Winners for this song, as groups: each group is one award. */
  check(facts: RoundFacts): string[][];
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const ids = (scores: [string, number][]) => scores.map(([id]) => id);

export const AWARD_RULES: readonly AwardRule[] = [
  {
    id: 'hot-take',
    name: 'Hot Take',
    bonus: 2,
    description: 'Furthest from the average on a song the group split on',
    check: ({ scores, mean }) => {
      if (scores.length < AWARD_MIN_RATERS) return [];
      const values = scores.map(([, s]) => s);
      if (Math.max(...values) - Math.min(...values) < HOT_TAKE_MIN_SPREAD) return [];
      const far = Math.max(...values.map((s) => Math.abs(s - mean)));
      return [ids(scores.filter(([, s]) => Math.abs(s - mean) === far))];
    },
  },
  {
    id: 'bullseye',
    name: 'Bullseye',
    bonus: 1,
    description: 'Rated exactly the (rounded) average',
    check: ({ scores, mean }) => {
      if (scores.length < AWARD_MIN_RATERS) return [];
      const target = Math.round(mean);
      return [ids(scores.filter(([, s]) => s === target))];
    },
  },
  {
    id: 'cluster',
    name: 'Cluster',
    bonus: 1,
    description: 'Three or more people gave the exact same rating',
    check: ({ scores }) => {
      const byScore = new Map<number, string[]>();
      for (const [id, s] of scores) byScore.set(s, [...(byScore.get(s) ?? []), id]);
      return [...byScore.values()].filter((group) => group.length >= 3);
    },
  },
  {
    id: 'in-sync',
    name: 'In Sync',
    bonus: 2,
    description: `Two people within 1 point of each other for ${AWARD_STREAK} songs in a row`,
    check: ({ sync }) =>
      [...sync].filter(([, n]) => n === AWARD_STREAK).map(([key]) => key.split('|')),
  },
  {
    id: 'on-the-pulse',
    name: 'On the Pulse',
    bonus: 2,
    description: `Within 1 point of the average for ${AWARD_STREAK} songs in a row`,
    check: ({ pulse }) => [[...pulse].filter(([, n]) => n === AWARD_STREAK).map(([id]) => id)],
  },
];

export const AWARD_BY_ID = Object.fromEntries(AWARD_RULES.map((r) => [r.id, r])) as Record<
  AwardId,
  AwardRule
>;

export interface AwardsSummary {
  /** Awards for each round, in order (empty for skipped songs). */
  perRound: Award[][];
  /** Streaks still running after the last round, for showing live (2 or more). */
  streaks: {
    pulse: Record<string, number>;
    sync: { ids: [string, string]; count: number }[];
  };
}

/**
 * Walk the rounds in order, tracking streaks, and apply every rule to every song.
 * A song you don't rate breaks your streaks, except one you sit out (your own pick in turns
 * mode, where your rating doesn't score): that pauses them. `sitter` names who sits out each
 * round, if anyone; their rating is ignored.
 */
export function computeAwards(
  rounds: RateRound[],
  sitter?: (round: RateRound) => string | undefined,
): AwardsSummary {
  let pulse = new Map<string, number>();
  let sync = new Map<string, number>();
  const perRound: Award[][] = [];

  for (const round of rounds) {
    if (round.skipped) {
      perRound.push([]);
      continue;
    }
    const out = sitter?.(round);
    const scores = Object.entries(round.ratings)
      .filter(([id, r]) => r.score != null && id !== out)
      .map(([id, r]) => [id, r.score as number] as [string, number]);
    // Streaks of whoever sits out carry over untouched.
    const paused = (m: Map<string, number>, isTheirs: (key: string) => boolean) =>
      new Map(out ? [...m].filter(([key]) => isTheirs(key)) : []);
    const pausedPulse = paused(pulse, (id) => id === out);
    const pausedSync = paused(sync, (key) => key.split('|').includes(out!));
    if (scores.length === 0) {
      pulse = pausedPulse;
      sync = pausedSync;
      perRound.push([]);
      continue;
    }
    const mean = scores.reduce((a, [, s]) => a + s, 0) / scores.length;

    const nextPulse = new Map<string, number>(pausedPulse);
    if (scores.length >= AWARD_MIN_RATERS) {
      for (const [id, s] of scores) {
        if (Math.abs(s - mean) <= 1) nextPulse.set(id, (pulse.get(id) ?? 0) + 1);
      }
    }
    const nextSync = new Map<string, number>(pausedSync);
    for (let i = 0; i < scores.length; i++) {
      for (let j = i + 1; j < scores.length; j++) {
        const [a, sa] = scores[i]!;
        const [b, sb] = scores[j]!;
        if (Math.abs(sa - sb) <= 1) {
          const key = pairKey(a, b);
          nextSync.set(key, (sync.get(key) ?? 0) + 1);
        }
      }
    }
    pulse = nextPulse;
    sync = nextSync;

    const facts: RoundFacts = { scores, mean, pulse, sync };
    perRound.push(
      AWARD_RULES.flatMap((rule) =>
        rule
          .check(facts)
          .filter((group) => group.length > 0)
          .map((playerIds) => ({ id: rule.id, playerIds, bonus: rule.bonus })),
      ),
    );
  }

  return {
    perRound,
    streaks: {
      pulse: Object.fromEntries([...pulse].filter(([, n]) => n >= 2)),
      sync: [...sync]
        .filter(([, n]) => n >= 2)
        .map(([key, count]) => ({ ids: key.split('|') as [string, string], count })),
    },
  };
}

/** Bonus points per player from a list of rounds' awards. */
export function awardBonuses(perRound: Award[][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const awards of perRound) {
    for (const a of awards) for (const id of a.playerIds) out[id] = (out[id] ?? 0) + a.bonus;
  }
  return out;
}
