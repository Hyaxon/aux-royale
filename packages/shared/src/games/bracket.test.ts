import { describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../music/types';
import {
  bothHeard,
  bracketStandings,
  buildFirstRound,
  pairAvoidingOwners,
  DEFAULT_BRACKET_SETTINGS,
  mergeBracketSettings,
  projectBracket,
  reduceBracket,
  roundName,
  startBracketGame,
  tickBracket,
  type BracketAction,
  type BracketGame,
  type BracketSettings,
} from './bracket';
import type { RateContext } from './rate';

const players = ['alice', 'bob', 'carol'];
const song = (id: string): Track => ({
  source: 'spotify',
  id,
  title: `Song ${id}`,
  artists: ['Band'],
  durationMs: 200_000,
});
const ctx = (now = 0): RateContext => ({
  now,
  hostId: 'alice',
  presentIds: players,
  connectedIds: players,
});

function start(settings: Partial<BracketSettings> = {}): BracketGame {
  const r = startBracketGame(
    { ...DEFAULT_BRACKET_SETTINGS, songsPerPlayer: 2, seed: 'fixed', ...settings },
    { presentIds: players, generatedSeed: 'gen' },
  );
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function act(game: BracketGame, action: BracketAction, now = 0): BracketGame {
  const r = reduceBracket(game, action, ctx(now));
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function actErr(game: BracketGame, action: BracketAction): string {
  const r = reduceBracket(game, action, ctx());
  if (r.ok) throw new Error('expected an error');
  return r.message;
}

/** Everyone picks two distinct songs and locks in: 6 songs, so the bracket starts. */
function picked(settings: Partial<BracketSettings> = {}): BracketGame {
  let g = start(settings);
  for (const [i, by] of players.entries()) {
    g = act(g, { type: 'addPick', by, track: song(`${by}-1`) });
    g = act(g, { type: 'addPick', by, track: song(`${by}-2`) });
    if (i < players.length) g = act(g, { type: 'lockIn', by, locked: true });
  }
  return g;
}

/** Let time run until the phase changes. */
function runOut(g: BracketGame): BracketGame {
  const p = g.phase;
  const t =
    p.kind === 'playing' ? p.endsAt : p.kind === 'voting' || p.kind === 'decided' ? p.until : 0;
  return tickBracket(g, ctx(t));
}

describe('settings', () => {
  it('clamps and validates', () => {
    const s = mergeBracketSettings(DEFAULT_BRACKET_SETTINGS, {
      songsPerPlayer: 99,
      source: 'playlist',
    });
    expect(s).toMatchObject({ songsPerPlayer: 8, source: 'playlist' });
    expect(mergeBracketSettings(s, { source: 'nope' as 'picks', clipSeconds: 45 })).toEqual(s);
  });
  it('needs two players', () => {
    const r = startBracketGame(DEFAULT_BRACKET_SETTINGS, {
      presentIds: ['alice'],
      generatedSeed: 'x',
    });
    expect(r.ok).toBe(false);
  });
});

describe('building the bracket', () => {
  it.each([
    [2, 1, 1, 0],
    [4, 2, 2, 0],
    [3, 2, 2, 1],
    [5, 3, 4, 3],
    [6, 3, 4, 2],
    [8, 3, 4, 0],
  ])('%i songs: %i rounds, %i first-round slots, %i byes', (n, rounds, slots, byes) => {
    // Everyone brings their own songs: n owners, one song each.
    const { matches, totalRounds } = buildFirstRound(
      Array.from({ length: n }, (_, i) => `p${i}`),
      'seed',
    );
    expect(totalRounds).toBe(rounds);
    expect(matches).toHaveLength(slots);
    expect(matches.filter((m) => m.b === null)).toHaveLength(byes);
    // Every song appears exactly once.
    const used = matches.flatMap((m) => (m.b === null ? [m.a] : [m.a, m.b])).sort((x, y) => x - y);
    expect(used).toEqual([...Array(n).keys()]);
    // Byes advance on their own.
    expect(matches.filter((m) => m.b === null).every((m) => m.winner === 'a')).toBe(true);
  });

  it('is the same for the same seed', () => {
    const owners = ['a', 'a', 'b', 'b', 'c', 'c'];
    expect(buildFirstRound(owners, 's')).toEqual(buildFirstRound(owners, 's'));
    expect(buildFirstRound(owners, 's')).not.toEqual(buildFirstRound(owners, 't'));
  });

  it('never pairs a player’s songs against each other when it can be avoided', () => {
    const shapes: number[][] = [
      [4, 4], // two players, four songs each
      [2, 2, 2], // six songs: two byes
      [3, 3, 2], // eight songs
      [5, 2, 1, 1, 1], // ten songs, one player with half of those who play
      [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8], // a full lobby
    ];
    for (const shape of shapes) {
      const owners = shape.flatMap((n, i) => Array<string>(n).fill(`p${i}`));
      for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
        const { matches } = buildFirstRound(owners, seed);
        for (const m of matches) {
          if (m.b !== null) expect(owners[m.a], `${shape} ${seed}`).not.toBe(owners[m.b]);
        }
      }
    }
  });

  it('gives byes to whoever brought the most songs', () => {
    // Five songs from one player, one from another: two byes, both from the big pile.
    const owners = ['a', 'a', 'a', 'a', 'a', 'b'];
    const { matches } = buildFirstRound(owners, 'seed');
    const byes = matches.filter((m) => m.b === null).map((m) => owners[m.a]);
    expect(byes).toEqual(['a', 'a']);
  });

  it('pairs later rounds afresh, keeping owners apart where possible', () => {
    const rng = { shuffle: <T>(xs: readonly T[]) => [...xs] };
    const pairs = pairAvoidingOwners([0, 1, 2, 3], (s) => (s < 2 ? 'x' : 'y'), rng);
    for (const [a, b] of pairs) expect(a < 2 === b < 2).toBe(false);
    // Only one owner left: those songs have to meet.
    expect(pairAvoidingOwners([0, 1], () => 'x', rng)).toEqual([[1, 0]]);
  });

  it('names rounds from the end', () => {
    expect([0, 1, 2, 3].map((r) => roundName(r, 4))).toEqual([
      'Round 1',
      'Quarterfinal',
      'Semifinal',
      'Final',
    ]);
  });
});

describe('collecting songs', () => {
  it('starts once everyone has locked in their picks', () => {
    let g = start();
    g = act(g, { type: 'addPick', by: 'alice', track: song('a1') });
    expect(actErr(g, { type: 'lockIn', by: 'alice', locked: true })).toMatch(/Pick 1 more/);
    const ready = picked();
    expect(ready.phase.kind).toBe('playing');
    expect(ready.songs).toHaveLength(6);
  });

  it('refuses a song someone else already picked, without saying who', () => {
    let g = start({ songsPerPlayer: 1 });
    g = act(g, { type: 'addPick', by: 'alice', track: song('same') });
    const err = actErr(g, { type: 'addPick', by: 'bob', track: song('same') });
    expect(err).toMatch(/Someone else already picked that one/);
    expect(err).not.toMatch(/alice/i);
    // Once Alice swaps it out, it's free again.
    g = act(g, { type: 'removePick', by: 'alice', trackId: 'same' });
    g = act(g, { type: 'addPick', by: 'bob', track: song('same') });
    expect(g.picks.bob!.map((t) => t.id)).toEqual(['same']);
  });

  it('skips songs already in someone else’s playlist draw', () => {
    let g = start({ source: 'playlist', songsPerPlayer: 2 });
    const url = (by: string) => `https://open.spotify.com/playlist/${by.padEnd(22, '0')}`;
    const list = (by: string, ids: string[]): Playlist => ({
      source: 'spotify',
      id: `${by}-list`,
      name: 'List',
      totalItems: ids.length,
      truncated: false,
      tracks: ids.map(song),
    });
    // Alice's playlist has exactly two songs, so both are drawn.
    g = act(g, { type: 'submitPlaylist', by: 'alice', url: url('alice') });
    g = act(g, {
      type: 'playlistLoaded',
      playerId: 'alice',
      url: url('alice'),
      playlist: list('alice', ['x', 'y']),
    });
    // Bob's shares one of them; his draw takes his other two songs instead.
    g = act(g, { type: 'submitPlaylist', by: 'bob', url: url('bob') });
    g = act(g, {
      type: 'playlistLoaded',
      playerId: 'bob',
      url: url('bob'),
      playlist: list('bob', ['x', 'p', 'q']),
    });
    const bob = g.entries.bob;
    expect(bob?.status === 'ready' && bob.candidates.map((t) => t.id).sort()).toEqual(['p', 'q']);
    // Carol's has only one song nobody else has: not enough, so she's asked for another.
    g = act(g, { type: 'submitPlaylist', by: 'carol', url: url('carol') });
    g = act(g, {
      type: 'playlistLoaded',
      playerId: 'carol',
      url: url('carol'),
      playlist: list('carol', ['x', 'y', 'z']),
    });
    expect(g.entries.carol).toMatchObject({ status: 'error', error: /already in the bracket/ });
  });

  it('draws each player’s songs from their playlist, and refuses short ones', () => {
    let g = start({ source: 'playlist', songsPerPlayer: 3 });
    expect(actErr(g, { type: 'addPick', by: 'alice', track: song('x') })).toMatch(/playlists/);
    const list = (by: string, n: number): Playlist => ({
      source: 'spotify',
      id: `${by}-list`,
      name: `${by}'s list`,
      totalItems: n,
      truncated: false,
      tracks: Array.from({ length: n }, (_, i) => song(`${by}-${i}`)),
    });
    for (const by of players) {
      const url = `https://open.spotify.com/playlist/${by.padEnd(22, '0')}`;
      g = act(g, { type: 'submitPlaylist', by, url });
      g = act(g, {
        type: 'playlistLoaded',
        playerId: by,
        url,
        playlist: list(by, by === 'carol' ? 2 : 10),
      });
    }
    expect(g.entries.carol).toMatchObject({
      status: 'error',
      error: /has 2 songs, but you need 3/,
    });
    expect(g.phase.kind).toBe('collecting');
    // The host starts with whoever is ready.
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('playing');
    expect(g.songs).toHaveLength(6);
  });

  it('hides other players’ picks and playlist names', () => {
    let g = start();
    g = act(g, { type: 'addPick', by: 'bob', track: song('secret') });
    const view = projectBracket(g, 'alice');
    expect(JSON.stringify(view)).not.toContain('secret');
    expect(view.pickCounts.bob).toBe(1);
  });
});

describe('matches', () => {
  it('plays song A, then song B, then closes voting once everyone has voted', () => {
    let g = picked();
    let p = g.phase;
    expect(p).toMatchObject({ kind: 'playing', side: 'a' });
    const match = p.kind === 'playing' ? p.match : -1;
    // Votes can come early and change.
    g = act(g, { type: 'bracketVote', by: 'alice', match, side: 'b' });
    g = act(g, { type: 'bracketVote', by: 'alice', match, side: 'a' });
    g = runOut(g);
    expect(g.phase).toMatchObject({ kind: 'playing', side: 'b', match });
    g = runOut(g);
    expect(g.phase).toMatchObject({ kind: 'voting', match });
    g = act(g, { type: 'bracketVote', by: 'bob', match, side: 'a' });
    g = act(g, { type: 'bracketVote', by: 'carol', match, side: 'b' });
    p = g.phase;
    expect(p).toMatchObject({ kind: 'decided', match });
    expect(g.matches[match]).toMatchObject({ winner: 'a', coinFlip: false });
    expect(actErr(g, { type: 'bracketVote', by: 'bob', match, side: 'b' })).toMatch(/closed/);
  });

  it('settles a tie with a seeded coin flip', () => {
    let g = picked();
    const match = g.phase.kind === 'playing' ? g.phase.match : -1;
    g = act(g, { type: 'bracketVote', by: 'alice', match, side: 'a' });
    g = act(g, { type: 'bracketVote', by: 'bob', match, side: 'b' });
    g = runOut(runOut(runOut(g))); // A, B, then the vote times out with Carol undecided
    expect(g.matches[match]).toMatchObject({ coinFlip: true });
    const again = runOut(
      runOut(
        runOut(
          act(act(picked(), { type: 'bracketVote', by: 'alice', match, side: 'a' }), {
            type: 'bracketVote',
            by: 'bob',
            match,
            side: 'b',
          }),
        ),
      ),
    );
    expect(again.matches[match]!.winner).toBe(g.matches[match]!.winner);
  });

  it('runs the whole bracket to a champion, revealing owners only at the end', () => {
    let g = picked();
    let guard = 0;
    while (g.phase.kind !== 'results' && guard++ < 200) {
      const p = g.phase;
      if (p.kind === 'playing' && p.side === 'b') {
        // Mid-game: no owners, no tally for the live match.
        const view = projectBracket(g, 'bob');
        expect(view.owners).toBeNull();
        expect(view.matches[p.match]!.tally).toBeNull();
        for (const by of players)
          g = act(g, { type: 'bracketVote', by, match: p.match, side: 'a' });
      }
      g = runOut(g);
    }
    expect(g.phase.kind).toBe('results');
    // 6 songs: 2 first-round matches (2 byes), 2 semifinals, 1 final.
    expect(g.matches.filter((m) => m.b !== null)).toHaveLength(5);
    const view = projectBracket(g, 'carol');
    expect(view.champion).not.toBeNull();
    expect(view.owners).toHaveLength(6);
    expect(view.seed).toBe('fixed');
    // +1 per match won: the points add up to the matches played (byes don't count).
    const total = Object.values(view.points!).reduce((x, y) => x + y, 0);
    expect(total).toBe(5);
    expect(view.ranking).toHaveLength(3);
    const champOwner = view.owners![view.champion!]!;
    const best = Math.max(...Object.values(view.points!));
    expect(view.points![champOwner]).toBeGreaterThan(0);
    // The champion's owner always places first; the rest go by points.
    expect(view.ranking![0]).toBe(champOwner);
    const rest = view.ranking!.slice(1).map((id) => view.points![id]!);
    expect(rest).toEqual([...rest].sort((x, y) => y - x));
    expect(best).toBeGreaterThanOrEqual(view.points![champOwner]!);
    // Own songs never met in round one.
    for (const m of g.matches.filter((x) => x.round === 0 && x.b !== null)) {
      expect(g.songs[m.a]!.ownerId).not.toBe(g.songs[m.b!]!.ownerId);
    }
  });

  it('puts the champion’s owner first even with fewer points', () => {
    // Whatever the points, the champion's owner tops the ranking (everyone sits out the vote here).
    let g = picked();
    const view = (() => {
      let guard = 0;
      while (g.phase.kind !== 'results' && guard++ < 200) g = runOut(g);
      return projectBracket(g, 'alice');
    })();
    const champOwner = view.owners![view.champion!]!;
    expect(view.ranking![0]).toBe(champOwner);
    expect(bracketStandings(g).ranking[0]).toBe(champOwner);
  });

  it('keeps points hidden until the champion is crowned', () => {
    const g = picked();
    expect(projectBracket(g, 'alice').points).toBeNull();
    expect(bracketStandings(g).points).toEqual({ alice: 0, bob: 0, carol: 0 });
  });

  it('lets only the host skip, through every step', () => {
    let g = picked();
    expect(actErr(g, { type: 'skip', by: 'bob' })).toMatch(/host/);
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase).toMatchObject({ kind: 'playing', side: 'b' });
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('voting');
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('decided');
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase).toMatchObject({ kind: 'playing', side: 'a' });
  });
});

describe('rematches of songs everyone has heard', () => {
  it('play round one in full, then end later matches as soon as everyone votes', () => {
    let g = picked();
    let checkedFirst = false;
    let quickSeen = false;
    let guard = 0;
    while (g.phase.kind !== 'results' && guard++ < 200) {
      const p = g.phase;
      if (p.kind === 'playing' && p.side === 'a') {
        const m = g.matches[p.match]!;
        const heard = bothHeard(g, p.match);
        if (m.round === 0) expect(heard).toBe(false);
        for (const by of players)
          g = act(g, { type: 'bracketVote', by, match: p.match, side: 'a' });
        if (heard) {
          // Everyone voted during song A: straight to the result.
          expect(g.phase).toMatchObject({ kind: 'decided', match: p.match });
          expect(projectBracket(g, 'bob').matches[p.match]!.quick).toBe(true);
          quickSeen = true;
        } else {
          // Not yet heard (round one, or a song that had a bye): it keeps playing.
          expect(g.phase).toMatchObject({ kind: 'playing', side: 'a' });
          checkedFirst = true;
          g = runOut(g);
        }
        continue;
      }
      g = runOut(g);
    }
    expect(checkedFirst).toBe(true);
    expect(quickSeen).toBe(true); // the final is always a rematch of heard songs here
  });

  it('play a song that had a bye in full the first time', () => {
    const g = picked();
    // Six songs: two byes in round one. Mark round one decided and add a round-two match
    // between a bye song and a round-one winner.
    const r0 = g.matches.filter((m) => m.round === 0);
    const bye = r0.find((m) => m.b === null)!;
    const played = r0.find((m) => m.b !== null)!;
    const matches = [
      ...g.matches.map((m) => ({ ...m, winner: m.winner ?? ('a' as const) })),
      { round: 1, slot: 0, a: bye.a, b: played.a, votes: {}, winner: null, coinFlip: false },
    ];
    expect(bothHeard({ matches }, matches.length - 1)).toBe(false);
  });
});
