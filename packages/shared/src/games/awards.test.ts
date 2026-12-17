import { describe, expect, it } from 'vitest';
import type { Track } from '../music/types';
import { AWARD_RULES, AWARD_STREAK, awardBonuses, computeAwards, type AwardId } from './awards';
import {
  consensusTotals,
  DEFAULT_RATE_SETTINGS,
  projectRate,
  type RateGame,
  type RateRound,
} from './rate';

const track: Track = { source: 'spotify', id: 't', title: 'T', artists: [], durationMs: 1 };
const round = (scores: Record<string, number | null>): RateRound => ({
  track,
  ownerId: 'alice',
  ratings: Object.fromEntries(
    Object.entries(scores).map(([id, score]) => [id, { score, heart: false }]),
  ),
});
/** Awards on one song, as { awardId: [winners] } (sorted, for stable comparison). */
function awardsFor(scores: Record<string, number | null>) {
  const [awards] = computeAwards([round(scores)]).perRound;
  const out: Partial<Record<AwardId, string[][]>> = {};
  for (const a of awards!) (out[a.id] ??= []).push([...a.playerIds].sort());
  return out;
}

describe('award rules', () => {
  it('are one table with unique ids and positive bonuses', () => {
    expect(new Set(AWARD_RULES.map((r) => r.id)).size).toBe(AWARD_RULES.length);
    for (const r of AWARD_RULES) expect(r.bonus).toBeGreaterThan(0);
  });

  it('Hot Take: furthest from the average, only on a divisive song', () => {
    // 2, 7, 8, 9 → mean 6.5; Alice is 4.5 away; spread 7 ≥ 4.
    expect(awardsFor({ alice: 2, bob: 7, carol: 8, dave: 9 })['hot-take']).toEqual([['alice']]);
    // 5, 7, 8 → spread 3: no Hot Take.
    expect(awardsFor({ alice: 5, bob: 7, carol: 8 })['hot-take']).toBeUndefined();
    // 1, 5, 9 → both ends equally far: both get it.
    expect(awardsFor({ alice: 1, bob: 5, carol: 9 })['hot-take']).toEqual([['alice', 'carol']]);
  });

  it('Bullseye: exactly the rounded average, with at least three raters', () => {
    // 6, 7, 9 → mean 7.33 → 7.
    expect(awardsFor({ alice: 6, bob: 7, carol: 9 }).bullseye).toEqual([['bob']]);
    // 6, 7, 8, 8 → mean 7.25 → 7.
    expect(awardsFor({ alice: 6, bob: 7, carol: 8, dave: 8 }).bullseye).toEqual([['bob']]);
    expect(awardsFor({ alice: 7, bob: 7 }).bullseye).toBeUndefined();
  });

  it('Cluster: three or more identical ratings, each group separately', () => {
    const a = awardsFor({ alice: 7, bob: 7, carol: 7, dave: 3, erin: 3, finn: 3, gus: 9 });
    expect(a.cluster).toEqual([
      ['alice', 'bob', 'carol'],
      ['dave', 'erin', 'finn'],
    ]);
    expect(awardsFor({ alice: 7, bob: 7, carol: 6 }).cluster).toBeUndefined();
  });

  it('ignores players who did not rate', () => {
    expect(awardsFor({ alice: 7, bob: 7, carol: null }).cluster).toBeUndefined();
  });
});

describe('streak awards', () => {
  const songs = (...rows: Record<string, number | null>[]) => rows.map(round);

  it(`In Sync: a pair within 1 point for ${AWARD_STREAK} songs in a row, once per streak`, () => {
    const { perRound, streaks } = computeAwards(
      songs(
        { alice: 7, bob: 8, carol: 2 },
        { alice: 5, bob: 5, carol: 10 },
        { alice: 9, bob: 8, carol: 1 }, // third in a row → award
        { alice: 3, bob: 4, carol: 9 }, // fourth: still in sync, no repeat award
      ),
    );
    const inSync = perRound.map((r) => r.filter((a) => a.id === 'in-sync').map((a) => a.playerIds));
    expect(inSync).toEqual([[], [], [['alice', 'bob']], []]);
    expect(streaks.sync).toEqual([{ ids: ['alice', 'bob'], count: 4 }]);
  });

  it('On the Pulse: within 1 of the average three songs running; a skipped rating breaks it', () => {
    const run = (third: number | null) =>
      computeAwards(
        songs(
          { alice: 6, bob: 5, carol: 7 }, // mean 6
          { alice: 5, bob: 9, carol: 2 }, // mean 5.33
          { alice: third, bob: 7, carol: 4, dave: 6 },
        ),
      );
    // Third song: mean of 6, 7, 4, 6 = 5.75; Alice at 6 is within 1 → third in a row.
    expect(run(6).perRound[2]!.find((a) => a.id === 'on-the-pulse')?.playerIds).toContain('alice');
    // Alice doesn't rate the third song: streak broken, no award.
    const missed = run(null).perRound[2]!.find((a) => a.id === 'on-the-pulse');
    expect(missed?.playerIds ?? []).not.toContain('alice');
  });

  it('pauses the streaks of whoever sits out a song (their own pick), and ignores their rating', () => {
    const rounds = songs(
      { alice: 6, bob: 6, carol: 6, dave: 6 },
      { alice: 6, bob: 6, carol: 6, dave: 6 },
      { alice: 1, bob: 6, carol: 6, dave: 6 }, // Alice's own song: her 1 doesn't count
      { alice: 6, bob: 6, carol: 6, dave: 6 },
    ).map((r, i) => ({ ...r, ownerId: i === 2 ? 'alice' : 'bob' }));
    const sitter = (r: RateRound) => (r.ownerId === 'alice' ? 'alice' : undefined);
    const { perRound } = computeAwards(rounds, sitter);
    // No Hot Take for Alice's unscored 1, and the others' Bullseye stands.
    expect(perRound[2]!.some((a) => a.playerIds.includes('alice'))).toBe(false);
    expect(perRound[2]!.find((a) => a.id === 'bullseye')?.playerIds).toEqual([
      'bob',
      'carol',
      'dave',
    ]);
    // Alice's pulse streak was paused at 2 on her own song, so it completes on the fourth.
    const pulse = perRound[3]!.find((a) => a.id === 'on-the-pulse')?.playerIds;
    expect(pulse).toContain('alice');
  });

  it('shows streaks of two or more as still running', () => {
    const { streaks } = computeAwards(
      songs({ alice: 6, bob: 6, carol: 6 }, { alice: 6, bob: 6, carol: 6 }),
    );
    expect(streaks.pulse).toEqual({ alice: 2, bob: 2, carol: 2 });
    expect(streaks.sync).toHaveLength(3);
  });
});

describe('bonuses in the game', () => {
  const game = (awards: boolean, rounds: RateRound[]): RateGame => ({
    type: 'rate-playlist',
    settings: { ...DEFAULT_RATE_SETTINGS, awards },
    seed: 's',
    // Dave picked the playlist; his songs' ratings wouldn't score, so he sits these out.
    pickerId: 'dave',
    participants: ['alice', 'bob', 'carol', 'dave'],
    entries: {},
    order: ['dave'],
    rounds: rounds.map((r) => ({ ...r, ownerId: 'dave' })),
    phase: { kind: 'results' },
  });

  it('adds award bonuses to Consensus totals, and only when awards are on', () => {
    // 7, 7, 7 → each 10 points + Bullseye 1 + Cluster 1 = 12.
    const rounds = [round({ alice: 7, bob: 7, carol: 7 })];
    expect(consensusTotals(game(true, rounds))).toEqual({ alice: 12, bob: 12, carol: 12, dave: 0 });
    expect(consensusTotals(game(false, rounds))).toEqual({
      alice: 10,
      bob: 10,
      carol: 10,
      dave: 0,
    });
  });

  it('scores the picker’s own ratings like anyone else’s in Consensus', () => {
    // Dave rates 1 on his own playlist's song: it counts toward the mean (5.5) and scores.
    const rounds = [round({ alice: 7, bob: 7, carol: 7, dave: 1 })];
    const view = projectRate(game(true, rounds), 'alice');
    expect(view.rounds[0]!.mean).toBe(5.5);
    expect(view.rounds[0]!.unscoredId).toBeNull();
    expect(view.rounds[0]!.points).toMatchObject({ alice: 7, bob: 7, carol: 7, dave: 1 });
    expect(consensusTotals(game(true, rounds)).dave).toBeGreaterThan(0);
  });

  it('lists awards per round in the view once revealed', () => {
    const view = projectRate(game(true, [round({ alice: 2, bob: 8, carol: 9 })]), 'bob');
    expect(view.rounds[0]!.awards?.map((a) => a.id)).toEqual(['hot-take']);
    expect(
      projectRate(game(false, [round({ alice: 2, bob: 8, carol: 9 })]), 'bob').rounds[0]!.awards,
    ).toBeNull();
  });

  it('sums bonuses per player', () => {
    expect(
      awardBonuses([
        [{ id: 'bullseye', playerIds: ['alice'], bonus: 1 }],
        [{ id: 'cluster', playerIds: ['alice', 'bob', 'carol'], bonus: 1 }],
      ]),
    ).toEqual({ alice: 2, bob: 1, carol: 1 });
  });
});
