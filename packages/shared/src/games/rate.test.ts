import { describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../music/types';
import {
  clipMs,
  summarize,
  consensusPoints,
  consensusTotals,
  DEFAULT_RATE_SETTINGS,
  mergeRateSettings,
  normalizeClipSeconds,
  pendingVoters,
  projectRate,
  rateDeadline,
  reduceRate,
  REVEAL_MS,
  standings,
  START_LEAD_MS,
  startRateGame,
  tickRate,
  roundPoints,
  topRatingPoints,
  type RateAction,
  type RateContext,
  type RateGame,
  type RateRound,
  type RateSettings,
} from './rate';

const PL_URL = 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw';
const players = ['alice', 'bob', 'carol'];

const tracks = (n: number, prefix = 't'): Track[] =>
  Array.from({ length: n }, (_, i) => ({
    source: 'spotify' as const,
    id: `${prefix}${i}`,
    title: `Song ${prefix}${i}`,
    artists: ['Artist'],
    durationMs: 180_000,
  }));
const playlist = (n: number, prefix = 't', name = 'Road Trip'): Playlist => ({
  source: 'spotify',
  id: `pl-${prefix}`,
  name,
  totalItems: n,
  truncated: false,
  tracks: tracks(n, prefix),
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
/** Submit and load a playlist for one player. */
function load(game: RateGame, by: string, pl: Playlist, now = 0, over: Partial<RateContext> = {}) {
  const url = `${PL_URL}?for=${by}`;
  const g = act(game, { type: 'submitPlaylist', by, url }, now, over);
  return act(g, { type: 'playlistLoaded', playerId: by, url, playlist: pl }, now, over);
}
/** A single-mode game of min(n, 3) songs, playing song 0, started at t=0. */
function playing(n = 3): RateGame {
  return load(start({ songCount: Math.min(n, 3) }), 'alice', playlist(n));
}
/** Let the current song play out to its reveal. */
function toReveal(g: RateGame): RateGame {
  if (g.phase.kind !== 'playing') throw new Error('expected playing');
  const next = tickRate(g, ctx(g.phase.endsAt));
  expect(next.phase.kind).toBe('reveal');
  return next;
}
/** A turns-mode game with everyone's playlist loaded. */
function turns(settings: Partial<RateSettings> = {}, sizes = [10, 10, 10]): RateGame {
  let g = start({ playlistMode: 'turns', turnsPerPlayer: 2, scoring: 'top-ratings', ...settings });
  players.forEach((id, i) => (g = load(g, id, playlist(sizes[i]!, id[0], `${id}'s mix`))));
  return g;
}
const round = (ownerId: string, scores: Record<string, number | null>): RateRound => ({
  track: tracks(1)[0]!,
  ownerId,
  ratings: Object.fromEntries(
    Object.entries(scores).map(([id, score]) => [id, { score, heart: false }]),
  ),
});

describe('mergeRateSettings', () => {
  it('only offers 15s and 30s clips; anything else falls back to 30s', () => {
    expect(mergeRateSettings(DEFAULT_RATE_SETTINGS, { clipSeconds: 15 }).clipSeconds).toBe(15);
    expect(mergeRateSettings(DEFAULT_RATE_SETTINGS, { clipSeconds: 60 }).clipSeconds).toBe(30);
    expect(normalizeClipSeconds(0)).toBe(30);
    // A song shorter than the clip ends the round when it does.
    expect(clipMs(30, { ...tracks(1)[0]!, durationMs: 20_000 })).toBe(20_000);
    expect(clipMs(15, { ...tracks(1)[0]!, durationMs: 200_000 })).toBe(15_000);
  });

  it('clamps and validates every field', () => {
    const s = mergeRateSettings(DEFAULT_RATE_SETTINGS, {
      songCount: 999,
      turnsPerPlayer: 0,
      clipSeconds: 17,
      seed: '  Friday ',
    });
    expect(s.songCount).toBe(50);
    expect(s.turnsPerPlayer).toBe(1);
    expect(s.clipSeconds).toBe(DEFAULT_RATE_SETTINGS.clipSeconds);
    expect(s.seed).toBe('friday');
    expect(mergeRateSettings(s, { seed: '   ' }).seed).toBe('');
    expect(mergeRateSettings(s, { songCount: 0 }).songCount).toBe(1);
  });

  it('defaults scoring to suit the mode and keeps Top Ratings out of single mode', () => {
    const t = mergeRateSettings(DEFAULT_RATE_SETTINGS, { playlistMode: 'turns' });
    expect(t.scoring).toBe('top-ratings');
    expect(mergeRateSettings(t, { scoring: 'consensus' }).scoring).toBe('consensus');
    expect(mergeRateSettings(t, { playlistMode: 'single' }).scoring).toBe('consensus');
    expect(mergeRateSettings(DEFAULT_RATE_SETTINGS, { scoring: 'top-ratings' }).scoring).toBe(
      'consensus',
    );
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

  it('has no single picker in turns mode', () => {
    expect(start({ playlistMode: 'turns' }).pickerId).toBeNull();
  });

  it('rejects Top Ratings outside turns mode', () => {
    const r = startRateGame(
      { ...DEFAULT_RATE_SETTINGS, scoring: 'top-ratings' },
      { hostId: 'alice', presentIds: players, generatedSeed: 'x' },
    );
    expect(r.ok).toBe(false);
  });
});

describe('single mode: choosing a playlist', () => {
  it('only accepts a valid playlist link from the picker', () => {
    const g = start();
    expect(actErr(g, { type: 'submitPlaylist', by: 'bob', url: PL_URL })).toMatch(/not your turn/);
    expect(actErr(g, { type: 'submitPlaylist', by: 'alice', url: 'nope' })).toMatch(/Paste/);
    expect(act(g, { type: 'submitPlaylist', by: 'alice', url: PL_URL }).entries.alice).toEqual({
      status: 'loading',
      url: PL_URL,
    });
  });

  it('shows an error if loading fails or the playlist is empty, and allows another try', () => {
    const loading = act(start(), { type: 'submitPlaylist', by: 'alice', url: PL_URL });
    const failed = act(loading, {
      type: 'playlistFailed',
      playerId: 'alice',
      url: PL_URL,
      message: 'private',
    });
    expect(failed.entries.alice).toMatchObject({ status: 'error', error: 'private' });
    expect(failed.phase.kind).toBe('choosing');
    const empty = act(loading, {
      type: 'playlistLoaded',
      playerId: 'alice',
      url: PL_URL,
      playlist: playlist(0),
    });
    expect(empty.entries.alice).toMatchObject({ status: 'error', error: /no playable/ });
    expect(load(failed, 'alice', playlist(5)).phase.kind).toBe('playing');
  });

  it('rejects a playlist with fewer songs than the game needs, in plain words', () => {
    // One playlist: needs the song count (3 here).
    const short = load(start(), 'alice', playlist(2));
    expect(short.phase.kind).toBe('choosing');
    expect(short.entries.alice).toMatchObject({
      status: 'error',
      error:
        'This playlist has 2 songs, but the game needs 3. Pick a longer one, or ask the host for fewer songs next time.',
    });
    expect(load(start(), 'alice', playlist(3)).phase.kind).toBe('playing');
    // Albums say so.
    const album = load(start(), 'alice', { ...playlist(1), kind: 'album' });
    expect(album.entries.alice).toMatchObject({ error: /^This album has 1 song, but/ });
    // Turns mode: needs the turns per player.
    const turns = start({ playlistMode: 'turns', turnsPerPlayer: 3 });
    expect(load(turns, 'bob', playlist(2)).entries.bob).toMatchObject({
      status: 'error',
      error: /needs 3\. .*fewer turns/,
    });
    expect(load(turns, 'bob', playlist(3)).entries.bob).toMatchObject({ status: 'ready' });
  });

  it('shows YouTube matching progress, and words a short YouTube result in its own terms', () => {
    const url = 'https://music.youtube.com/playlist?list=PLe2eFixtureMix0000000001';
    let g = act(start(), { type: 'submitPlaylist', by: 'alice', url });
    g = act(g, { type: 'playlistProgress', playerId: 'alice', url, matched: 1, need: 3 });
    expect(g.entries.alice).toMatchObject({ status: 'loading', matched: 1, need: 3 });
    expect(projectRate(g, 'bob').entries.alice).toEqual({ status: 'loading', matched: 1, need: 3 });
    // Progress for an old link is ignored.
    const stale = act(g, {
      type: 'playlistProgress',
      playerId: 'alice',
      url: 'x',
      matched: 2,
      need: 3,
    });
    expect(stale.entries.alice).toMatchObject({ matched: 1 });
    const short = act(g, {
      type: 'playlistLoaded',
      playerId: 'alice',
      url,
      playlist: { ...playlist(2), source: 'youtube' },
    });
    expect(short.entries.alice).toMatchObject({
      status: 'error',
      error:
        /^Only 2 songs from that YouTube playlist could be found on Spotify, but the game needs 3/,
    });
    const full = act(g, {
      type: 'playlistLoaded',
      playerId: 'alice',
      url,
      playlist: { ...playlist(3), source: 'youtube' },
    });
    expect(full.phase.kind).toBe('playing');
  });

  it('ignores a result for a link the player has since replaced', () => {
    let g = act(start(), { type: 'submitPlaylist', by: 'alice', url: PL_URL });
    g = act(g, { type: 'submitPlaylist', by: 'alice', url: `${PL_URL}?v=2` });
    g = act(g, { type: 'playlistLoaded', playerId: 'alice', url: PL_URL, playlist: playlist(5) });
    expect(g.phase.kind).toBe('choosing');
  });

  it('draws the requested number of distinct songs, reproducibly from the seed', () => {
    const g = playing(40);
    expect(g.rounds).toHaveLength(3);
    expect(new Set(g.rounds.map((r) => r.track.id)).size).toBe(3);
    expect(playing(40).rounds.map((r) => r.track.id)).toEqual(g.rounds.map((r) => r.track.id));
    expect(g.rounds.every((r) => r.ownerId === 'alice')).toBe(true);
    expect(projectRate(g, 'bob').playlist).toMatchObject({ name: 'Road Trip', trackCount: 40 });
    expect(g.phase).toEqual({
      kind: 'playing',
      index: 0,
      startsAt: START_LEAD_MS,
      endsAt: START_LEAD_MS + 30_000,
    });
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

  it('plays the whole clip even once everyone has voted, so votes can still change', () => {
    let g = playing();
    for (const by of players) g = act(g, { type: 'rate', by, index: 0, score: 6 }, 3_000);
    const p = g.phase;
    if (p.kind !== 'playing') throw new Error('expected playing');
    expect(rateDeadline(g)).toBe(p.endsAt);
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 9 }, p.endsAt - 1);
    expect(g.rounds[0]!.ratings.bob?.score).toBe(9);
    expect(tickRate(g, ctx(p.endsAt - 1)).phase.kind).toBe('playing');
    expect(tickRate(g, ctx(p.endsAt)).phase).toEqual({
      kind: 'reveal',
      index: 0,
      until: p.endsAt + REVEAL_MS,
    });
  });

  it('expects everyone to vote, the song’s owner included', () => {
    const g = playing();
    expect(pendingVoters(g, players)).toEqual(players);
    expect(pendingVoters(g, ['alice', 'bob'])).toEqual(['alice', 'bob']);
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

describe('turns mode', () => {
  it('lets every participant submit, and starts once everyone present is ready', () => {
    let g = start({ playlistMode: 'turns', scoring: 'top-ratings' });
    g = load(g, 'alice', playlist(10, 'a'));
    g = load(g, 'bob', playlist(10, 'b'));
    expect(g.phase.kind).toBe('choosing');
    expect(actErr(g, { type: 'submitPlaylist', by: 'dave', url: PL_URL })).toMatch(/joined after/);
    g = load(g, 'carol', playlist(10, 'c'));
    expect(g.phase.kind).toBe('playing');
  });

  it('plays one song per turn in a seeded order, with the right number of turns', () => {
    const g = turns({ turnsPerPlayer: 3 });
    expect(g.rounds).toHaveLength(9);
    expect([...g.order].sort()).toEqual(players);
    // Each pass through the order is one turn per player.
    expect(g.rounds.map((r) => r.ownerId)).toEqual([...g.order, ...g.order, ...g.order]);
    // Songs come from the owner's playlist (ids are prefixed with the owner's initial).
    expect(g.rounds.every((r) => r.track.id.startsWith(r.ownerId[0]!))).toBe(true);
    // Same seed, same game.
    expect(turns({ turnsPerPlayer: 3 }).rounds.map((r) => r.track.id)).toEqual(
      g.rounds.map((r) => r.track.id),
    );
    // Candidates are dropped once the rounds exist, to keep stored state small.
    for (const e of Object.values(g.entries)) {
      if (e.status === 'ready') expect(e.candidates).toEqual([]);
    }
  });

  it('never plays the same song twice, even if two playlists share it', () => {
    let g = start({ playlistMode: 'turns', turnsPerPlayer: 3, scoring: 'top-ratings' });
    // Everyone brings the same five songs.
    for (const id of players) g = load(g, id, playlist(5, 's'));
    const ids = g.rounds.map((r) => r.track.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(5); // only five distinct songs exist
  });

  it('lets the host start without players who are not ready', () => {
    let g = start({ playlistMode: 'turns', scoring: 'top-ratings' });
    expect(actErr(g, { type: 'skip', by: 'alice' })).toMatch(/Nobody/);
    g = load(g, 'alice', playlist(10, 'a'));
    g = act(g, { type: 'submitPlaylist', by: 'bob', url: PL_URL });
    expect(actErr(g, { type: 'skip', by: 'bob' })).toMatch(/host/);
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('playing');
    expect(g.order).toEqual(['alice']);
  });

  it('starts when the last player it was waiting for leaves', () => {
    let g = start({ playlistMode: 'turns', scoring: 'top-ratings' });
    g = load(g, 'alice', playlist(10, 'a'));
    g = load(g, 'bob', playlist(10, 'b'));
    expect(tickRate(g, ctx(0, { presentIds: ['alice', 'bob'] })).phase.kind).toBe('playing');
  });

  it('skips the remaining turns of a player who left', () => {
    const g = turns({ turnsPerPlayer: 2 });
    // The second player in the order leaves while the first song is playing.
    const leaver = g.order[1]!;
    const here = { presentIds: players.filter((id) => id !== leaver) };
    let s = g;
    const played: string[] = [];
    while (s.phase.kind !== 'results') {
      if (s.phase.kind === 'playing') played.push(s.rounds[s.phase.index]!.ownerId);
      s = act(s, { type: 'skip', by: 'alice' }, 0, here);
    }
    expect(played).not.toContain(leaver);
    expect(played).toHaveLength(4);
    const view = projectRate(s, 'alice');
    expect(view.totalRounds).toBe(4);
    expect(view.rounds.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });

  it('shows whose turn it is and everyone’s playlist names, but never the songs ahead', () => {
    const g = turns();
    const view = projectRate(g, 'bob');
    expect(view.rounds).toHaveLength(1);
    expect(view.rounds[0]!.ownerId).toBe(g.order[0]);
    expect(view.entries.carol).toEqual({
      status: 'ready',
      playlist: expect.objectContaining({ name: "carol's mix" }),
    });
    const json = JSON.stringify(view);
    for (const r of g.rounds.slice(1)) expect(json).not.toContain(`"${r.track.id}"`);
  });

  describe('Top Ratings', () => {
    it('lets you rate your own song for fun, but it never scores', () => {
      let g = turns();
      const owner = g.rounds[0]!.ownerId;
      const others = players.filter((id) => id !== owner);
      expect(projectRate(g, owner).rounds[0]!.canRate).toBe(true);
      expect(projectRate(g, owner).rounds[0]!.unscoredId).toBe(owner);
      g = act(g, { type: 'rate', by: owner, index: 0, score: 10 });
      expect(g.rounds[0]!.ratings[owner]?.score).toBe(10);
      for (const by of others) g = act(g, { type: 'rate', by, index: 0, score: 7 });
      g = toReveal(g);
      // The owner's 10 doesn't lift their score.
      expect(roundPoints(g, g.rounds[0]!)).toEqual({ [owner]: 7 });
    });

    it('gives the owner the mean of the others’ ratings and nobody else anything', () => {
      // Bob's song: Alice 8, Carol 5; Bob's own rating is ignored → 6.5.
      expect(topRatingPoints(round('bob', { alice: 8, carol: 5, bob: 10 }))).toEqual({ bob: 6.5 });
      expect(topRatingPoints(round('bob', { bob: 10 }))).toEqual({});
    });

    it('ranks by the average your songs received, ties to the better best song', () => {
      const g: RateGame = {
        ...turns(),
        order: ['alice', 'bob', 'carol'],
        rounds: [
          round('alice', { bob: 8, carol: 6 }), // alice 7
          round('bob', { alice: 9, carol: 9 }), // bob 9
          round('carol', { alice: 4, bob: 6 }), // carol 5
          round('alice', { bob: 7, carol: 7 }), // alice 7 → avg 7, best 7
          round('bob', { alice: 5, carol: 5 }), // bob 5   → avg 7, best 9
          round('carol', { alice: 9, bob: 9 }), // carol 9 → avg 7, best 9
        ],
        phase: { kind: 'results' },
      };
      const s = standings(g);
      expect(s.scores).toEqual({ alice: 7, bob: 7, carol: 7 });
      // Bob and Carol also tie on best song (9); Bob is earlier in the turn order.
      expect(s.ranking).toEqual(['bob', 'carol', 'alice']);
    });

    it('is fair to a player with fewer turns', () => {
      const g: RateGame = {
        ...turns(),
        order: ['alice', 'bob'],
        rounds: [
          round('alice', { bob: 6 }),
          round('bob', { alice: 8 }),
          round('alice', { bob: 6 }),
        ],
        phase: { kind: 'results' },
      };
      // Alice has more total (12 vs 8) but Bob's songs rated higher on average.
      expect(standings(g).ranking[0]).toBe('bob');
    });
  });
});

describe('consensus scoring', () => {
  it('scores 10 minus twice the distance from the mean', () => {
    // Ratings 8, 6, 7 → mean 7 → points 8, 8, 10.
    expect(consensusPoints(round('alice', { alice: 8, bob: 6, carol: 7 }))).toEqual({
      alice: 8,
      bob: 8,
      carol: 10,
    });
  });

  it('never goes below zero and gives non-voters nothing', () => {
    // mean 7 → alice is 6 away → max(0, -2) = 0
    expect(consensusPoints(round('alice', { alice: 1, bob: 10, carol: 10, dave: null }))).toEqual({
      alice: 0,
      bob: 4,
      carol: 4,
    });
  });

  it('totals over revealed rounds for every participant', () => {
    let g = playing(2);
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 8 });
    g = act(g, { type: 'rate', by: 'carol', index: 0, score: 6 });
    // Mean 7, each 1 away. Alice didn't rate, so she scores nothing on it.
    expect(consensusTotals(g)).toEqual({ alice: 0, bob: 8, carol: 8 });
  });

  it('scores the picker in a single-playlist game, and counts them in the mean', () => {
    let g = playing(2);
    g = act(g, { type: 'rate', by: 'alice', index: 0, score: 1 });
    g = act(g, { type: 'rate', by: 'bob', index: 0, score: 8 });
    g = act(g, { type: 'rate', by: 'carol', index: 0, score: 6 });
    g = toReveal(g);
    // Mean of 1, 8 and 6 is 5 → 2, 4 and 8 points.
    expect(roundPoints(g, g.rounds[0]!)).toEqual({ alice: 2, bob: 4, carol: 8 });
    expect(projectRate(g, 'bob').rounds[0]!.mean).toBe(5);
    expect(projectRate(g, 'alice').rounds[0]!.unscoredId).toBeNull();
  });

  it('in turns mode, scores your rating of your own song and counts it in the mean', () => {
    let g = turns({ scoring: 'consensus' });
    const owner = g.rounds[0]!.ownerId;
    const [x, y] = players.filter((id) => id !== owner);
    g = act(g, { type: 'rate', by: owner, index: 0, score: 1 });
    g = act(g, { type: 'rate', by: x!, index: 0, score: 8 });
    g = act(g, { type: 'rate', by: y!, index: 0, score: 6 });
    g = toReveal(g);
    // Everyone counts: the mean of 1, 8 and 6 is 5, and the owner scores like anyone else.
    expect(roundPoints(g, g.rounds[0]!)).toEqual({ [owner]: 2, [x!]: 4, [y!]: 8 });
    const view = projectRate(g, x!).rounds[0]!;
    expect(view.mean).toBe(5);
    expect(view.ratings?.[owner]).toBe(1);
    expect(consensusTotals(g, 1)[owner]).toBeGreaterThan(0);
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
    expect(final.ranking[0]).toBe('bob');
  });
});

describe('playlist summaries', () => {
  it('tell YouTube playlists’ video count apart from the songs matched for the game', () => {
    const tracks = Array.from({ length: 8 }, (_, i) => ({
      source: 'spotify' as const,
      id: `t${i}`,
      title: `T${i}`,
      artists: ['A'],
      durationMs: 1,
    }));
    const yt = summarize({
      source: 'youtube',
      id: 'PL1',
      name: 'Mix',
      totalItems: 42,
      truncated: false,
      tracks,
    });
    expect(yt).toMatchObject({ trackCount: 8, videoCount: 42 });
    const sp = summarize({
      source: 'spotify',
      id: 'x',
      name: 'List',
      totalItems: 8,
      truncated: false,
      tracks,
    });
    expect(sp).not.toHaveProperty('videoCount');
  });
});

describe('lead-in', () => {
  it('is a whole number of seconds, so the 3-2-1 count-in is evenly spaced', () => {
    expect(START_LEAD_MS % 1000).toBe(0);
  });
});
