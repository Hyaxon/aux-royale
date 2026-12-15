import { describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../music/types';
import {
  consensusPoints,
  consensusTotals,
  DEFAULT_RATE_SETTINGS,
  MIN_LISTEN_MS,
  mergeRateSettings,
  projectRate,
  rateDeadline,
  reduceRate,
  REVEAL_MS,
  START_LEAD_MS,
  startRateGame,
  tickRate,
  type RateAction,
  type RateContext,
  type RateGame,
  type RateSettings,
} from './rate';

const PL_URL = 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw';
const players = ['alice', 'bob', 'carol'];

const tracks = (n: number): Track[] =>
  Array.from({ length: n }, (_, i) => ({
    source: 'spotify' as const,
    id: `t${i}`,
    title: `Song ${i}`,
    artists: ['Artist'],
    durationMs: 180_000,
  }));
const playlist = (n: number): Playlist => ({
  source: 'spotify',
  id: 'pl',
  name: 'Road Trip',
  totalItems: n,
  truncated: false,
  tracks: tracks(n),
});

const ctx = (now: number, over: Partial<RateContext> = {}): RateContext => ({
  now,
  hostId: 'alice',
  presentIds: players,
  connectedIds: players,
  ...over,
});

function start(settings: Partial<RateSettings> = {}): RateGame {
  const r = startRateGame(
    { ...DEFAULT_RATE_SETTINGS, songCount: 3, seed: 'fixed', ...settings },
    { hostId: 'alice', presentIds: players, generatedSeed: 'generated' },
  );
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function act(game: RateGame, action: RateAction, now = 0, over: Partial<RateContext> = {}) {
  const r = reduceRate(game, action, ctx(now, over));
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function actErr(game: RateGame, action: RateAction, now = 0) {
  const r = reduceRate(game, action, ctx(now));
  if (r.ok) throw new Error('expected failure');
  return r.message;
}
/** A game that is playing song 0, started at t=0. */
function playing(n = 3): RateGame {
  let g = act(start(), { type: 'submitPlaylist', by: 'alice', url: PL_URL });
  g = act(g, { type: 'playlistLoaded', playlist: playlist(n) }, 0);
  return g;
}

describe('mergeRateSettings', () => {
  it('clamps and validates every field', () => {
    const s = mergeRateSettings(DEFAULT_RATE_SETTINGS, {
      songCount: 999,
      clipSeconds: 17,
      seed: '  Friday ',
    });
    expect(s.songCount).toBe(50);
    expect(s.clipSeconds).toBe(DEFAULT_RATE_SETTINGS.clipSeconds);
    expect(s.seed).toBe('friday');
    expect(mergeRateSettings(s, { seed: '   ' }).seed).toBe('');
    expect(mergeRateSettings(s, { songCount: 0 }).songCount).toBe(1);
  });
});

describe('startRateGame', () => {
  it('uses the host as picker by default and the generated seed when none is set', () => {
    const r = startRateGame(DEFAULT_RATE_SETTINGS, {
      hostId: 'alice',
      presentIds: players,
      generatedSeed: 'gen123',
    });
    expect(r.ok && r.game.pickerId).toBe('alice');
    expect(r.ok && r.game.seed).toBe('gen123');
    expect(r.ok && r.game.participants).toEqual(players);
  });

  it('supports a chosen player and validates them', () => {
    expect(start({ pickerMode: 'player', pickerId: 'bob' }).pickerId).toBe('bob');
    const bad = startRateGame(
      { ...DEFAULT_RATE_SETTINGS, pickerMode: 'player', pickerId: 'zed' },
      { hostId: 'alice', presentIds: players, generatedSeed: 'x' },
    );
    expect(bad.ok).toBe(false);
  });

  it('picks a random player deterministically from the seed', () => {
    const a = start({ pickerMode: 'random', seed: 'one' }).pickerId;
    expect(start({ pickerMode: 'random', seed: 'one' }).pickerId).toBe(a);
    expect(players).toContain(a);
  });

  it('rejects Top Ratings until turn-based mode exists', () => {
    const r = startRateGame(
      { ...DEFAULT_RATE_SETTINGS, scoring: 'top-ratings' },
      { hostId: 'alice', presentIds: players, generatedSeed: 'x' },
    );
    expect(r.ok).toBe(false);
  });
});

describe('choosing a playlist', () => {
  it('only accepts a valid playlist link from the picker', () => {
    const g = start();
    expect(actErr(g, { type: 'submitPlaylist', by: 'bob', url: PL_URL })).toMatch(/not your turn/);
    expect(actErr(g, { type: 'submitPlaylist', by: 'alice', url: 'nope' })).toMatch(/Paste/);
    expect(act(g, { type: 'submitPlaylist', by: 'alice', url: PL_URL }).phase).toEqual({
      kind: 'loading',
      url: PL_URL,
    });
  });

  it('goes back to choosing with an error if loading fails or the playlist is empty', () => {
    const loading = act(start(), { type: 'submitPlaylist', by: 'alice', url: PL_URL });
    expect(act(loading, { type: 'playlistFailed', message: 'private' }).phase).toEqual({
      kind: 'choosing',
      error: 'private',
    });
    expect(act(loading, { type: 'playlistLoaded', playlist: playlist(0) }).phase).toMatchObject({
      kind: 'choosing',
      error: expect.stringMatching(/no playable/),
    });
  });

  it('draws the requested number of distinct songs, reproducibly from the seed', () => {
    const g = playing(40);
    expect(g.rounds).toHaveLength(3);
    expect(new Set(g.rounds.map((r) => r.track.id)).size).toBe(3);
    expect(playing(40).rounds.map((r) => r.track.id)).toEqual(g.rounds.map((r) => r.track.id));
    expect(g.playlist).toMatchObject({ name: 'Road Trip', trackCount: 40 });
    expect(g.phase).toEqual({
      kind: 'playing',
      index: 0,
      startsAt: START_LEAD_MS,
      endsAt: START_LEAD_MS + 30_000,
    });
  });

  it('plays every song when the playlist is shorter than the draw', () => {
    expect(playing(2).rounds).toHaveLength(2);
  });

  it('hands picking to the host if the picker leaves', () => {
    const g = start({ pickerMode: 'player', pickerId: 'bob' });
    const t = tickRate(g, ctx(0, { presentIds: ['alice', 'carol'] }));
    expect(t.pickerId).toBe('alice');
  });
});

describe('rating rounds', () => {
  it('validates ratings and keeps the latest one', () => {
    const g = playing();
    expect(actErr(g, { type: 'rate', by: 'bob', index: 0, score: 11 })).toMatch(/1 to 10/);
    expect(actErr(g, { type: 'rate', by: 'bob', index: 1, score: 5 })).toMatch(/no longer/);
    expect(actErr(g, { type: 'rate', by: 'dave', index: 0, score: 5 })).toMatch(/joined after/);
    let r = act(g, { type: 'rate', by: 'bob', index: 0, score: 5 });
    r = act(r, { type: 'rate', by: 'bob', index: 0, score: 7 });
    expect(r.rounds[0]!.ratings.bob).toEqual({ score: 7, heart: false });
  });

  it('waits for the minimum listen time even if everyone voted quickly', () => {
    let g = playing();
    for (const by of players) g = act(g, { type: 'rate', by, index: 0, score: 6 }, 3_000);
    expect(g.phase.kind).toBe('playing');
    expect(rateDeadline(g, players)).toBe(START_LEAD_MS + MIN_LISTEN_MS);
    expect(tickRate(g, ctx(START_LEAD_MS + MIN_LISTEN_MS)).phase.kind).toBe('reveal');
  });

  it('reveals immediately when the last vote arrives after the minimum listen time', () => {
    let g = playing();
    const late = START_LEAD_MS + MIN_LISTEN_MS + 1;
    for (const by of players) g = act(g, { type: 'rate', by, index: 0, score: 6 }, late);
    expect(g.phase).toEqual({ kind: 'reveal', index: 0, until: late + REVEAL_MS });
  });

  it('ignores disconnected players when deciding if everyone voted', () => {
    let g = playing();
    const late = START_LEAD_MS + MIN_LISTEN_MS + 1;
    const online = { connectedIds: ['alice', 'bob'] };
    g = act(g, { type: 'rate', by: 'alice', index: 0, score: 6 }, late, online);
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 6 }, late, online);
    expect(g.phase.kind).toBe('reveal');
  });

  it('reveals when time runs out, then moves on, then shows results', () => {
    let g = playing(2);
    const p = g.phase as Extract<RateGame['phase'], { kind: 'playing' }>;
    g = tickRate(g, ctx(p.endsAt));
    expect(g.phase).toMatchObject({ kind: 'reveal', index: 0 });
    g = tickRate(g, ctx(p.endsAt + REVEAL_MS));
    expect(g.phase).toMatchObject({ kind: 'playing', index: 1 });
    g = act(g, { type: 'skip', by: 'alice' }, 0);
    g = act(g, { type: 'skip', by: 'alice' }, 0);
    expect(g.phase).toEqual({ kind: 'results' });
  });

  it('lets only the host skip', () => {
    expect(actErr(playing(), { type: 'skip', by: 'bob' })).toMatch(/host/);
  });

  it('allows hearts during the reveal but not new ratings', () => {
    let g = act(playing(), { type: 'skip', by: 'alice' });
    g = act(g, { type: 'heart', by: 'carol', index: 0, on: true });
    expect(g.rounds[0]!.ratings.carol).toEqual({ score: null, heart: true });
    expect(actErr(g, { type: 'rate', by: 'carol', index: 0, score: 3 })).toMatch(/closed/);
  });
});

describe('consensus scoring', () => {
  it('scores 10 minus twice the distance from the mean', () => {
    // Ratings 8, 6, 7 → mean 7 → points 8, 8, 10.
    const round = {
      track: tracks(1)[0]!,
      ratings: {
        alice: { score: 8, heart: false },
        bob: { score: 6, heart: true },
        carol: { score: 7, heart: false },
      },
    };
    expect(consensusPoints(round)).toEqual({ alice: 8, bob: 8, carol: 10 });
  });

  it('never goes below zero and gives non-voters nothing', () => {
    const round = {
      track: tracks(1)[0]!,
      ratings: {
        alice: { score: 1, heart: false },
        bob: { score: 10, heart: false },
        carol: { score: 10, heart: false },
        dave: { score: null, heart: true },
      },
    };
    // mean 7 → alice is 6 away → max(0, -2) = 0
    expect(consensusPoints(round)).toEqual({ alice: 0, bob: 4, carol: 4 });
  });

  it('totals over revealed rounds for every participant', () => {
    let g = playing(2);
    g = act(g, { type: 'rate', by: 'alice', index: 0, score: 8 });
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 6 });
    expect(consensusTotals(g)).toEqual({ alice: 8, bob: 8, carol: 0 }); // mean 7, each 1 away
  });
});

describe('projectRate', () => {
  it('hides ratings and upcoming songs while playing; shows who voted and hearts', () => {
    let g = playing(5);
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 9 });
    g = act(g, { type: 'heart', by: 'bob', index: 0, on: true });
    const view = projectRate(g, 'alice');
    expect(view.rounds).toHaveLength(1);
    expect(view.totalRounds).toBe(3);
    expect(view.rounds[0]).toMatchObject({
      votedIds: ['bob'],
      heartIds: ['bob'],
      mine: null,
      ratings: null,
      points: null,
    });
    expect(projectRate(g, 'bob').rounds[0]!.mine).toEqual({ score: 9, heart: true });
    expect(JSON.stringify(view)).not.toContain('"fixed"');
    expect(view.seed).toBeNull();
  });

  it('reveals ratings after the song and the seed at the end', () => {
    let g = playing(1);
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 9 });
    g = act(g, { type: 'skip', by: 'alice' });
    expect(projectRate(g, 'alice').rounds[0]).toMatchObject({
      ratings: { bob: 9 },
      mean: 9,
      points: { bob: 10 },
    });
    g = act(g, { type: 'skip', by: 'alice' });
    const final = projectRate(g, 'carol');
    expect(final.phase.kind).toBe('results');
    expect(final.seed).toBe('fixed');
    expect(final.scores).toEqual({ alice: 0, bob: 10, carol: 0 });
  });
});
