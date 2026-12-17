import { describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../music/types';
import {
  buildFirstRound,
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
    const { matches, totalRounds } = buildFirstRound(n, 'seed');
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
    expect(buildFirstRound(6, 's')).toEqual(buildFirstRound(6, 's'));
    expect(buildFirstRound(6, 's')).not.toEqual(buildFirstRound(6, 't'));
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

  it('merges a song two people brought', () => {
    let g = start({ songsPerPlayer: 1 });
    g = act(g, { type: 'addPick', by: 'alice', track: song('same') });
    g = act(g, { type: 'addPick', by: 'bob', track: song('same') });
    g = act(g, { type: 'addPick', by: 'carol', track: song('other') });
    for (const by of players) g = act(g, { type: 'lockIn', by, locked: true });
    expect(g.songs.map((s) => [s.track.id, s.ownerId])).toEqual([
      ['same', 'alice'],
      ['other', 'carol'],
    ]);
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
