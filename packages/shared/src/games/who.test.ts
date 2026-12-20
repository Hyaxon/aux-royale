import { describe, expect, it } from 'vitest';
import type { Track } from '../music/types';
import { REVEAL_MS, START_LEAD_MS, type RateContext } from './rate';
import {
  DEFAULT_WHO_SETTINGS,
  drawRounds,
  mergeWhoSettings,
  projectWho,
  reduceWho,
  scoreWhoRound,
  startWhoGame,
  tickWho,
  UNDETECTED_BONUS,
  whoStandings,
  type WhoAction,
  type WhoGame,
  type WhoRound,
  type WhoSettings,
} from './who';

const players = ['alice', 'bob', 'carol'];
const song = (id: string): Track => ({
  source: 'spotify',
  id,
  title: `Song ${id}`,
  artists: ['Artist'],
  durationMs: 200_000,
});
const ctx = (now = 0, over: Partial<RateContext> = {}): RateContext => ({
  now,
  hostId: 'alice',
  presentIds: players,
  connectedIds: players,
  ...over,
});

function start(settings: Partial<WhoSettings> = {}): WhoGame {
  const r = startWhoGame(
    { ...DEFAULT_WHO_SETTINGS, picksPerPlayer: 2, seed: 'fixed', ...settings },
    { presentIds: players, generatedSeed: 'gen' },
  );
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function act(game: WhoGame, action: WhoAction, now = 0, over: Partial<RateContext> = {}) {
  const r = reduceWho(game, action, ctx(now, over));
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function actErr(game: WhoGame, action: WhoAction) {
  const r = reduceWho(game, action, ctx());
  if (r.ok) throw new Error('expected failure');
  return r.message;
}
/** Everyone picks `n` songs (ids like a0, a1 for alice). */
function picked(game: WhoGame, n = game.settings.picksPerPlayer, who = players): WhoGame {
  let g = game;
  for (const id of who) {
    for (let i = 0; i < n; i++)
      g = act(g, { type: 'addPick', by: id, track: song(`${id[0]}${i}`) });
  }
  return g;
}
/** Everyone picks and locks in; the game is now playing song 0. */
function playing(settings: Partial<WhoSettings> = {}): WhoGame {
  let g = picked(start(settings));
  for (const id of players) g = act(g, { type: 'lockIn', by: id, locked: true });
  return g;
}
const round = (pickerId: string, votes: Record<string, string>): WhoRound => ({
  track: song('x'),
  pickerId,
  votes,
});

describe('settings', () => {
  it('clamps picks and keeps the minimum played within them', () => {
    const s = mergeWhoSettings(DEFAULT_WHO_SETTINGS, { picksPerPlayer: 50, minPlayed: -3 });
    expect(s).toMatchObject({ picksPerPlayer: 10, minPlayed: 0 });
    expect(mergeWhoSettings(s, { picksPerPlayer: 2, minPlayed: 5 })).toMatchObject({
      picksPerPlayer: 2,
      minPlayed: 2,
    });
  });

  it('needs at least two players', () => {
    const r = startWhoGame(DEFAULT_WHO_SETTINGS, { presentIds: ['alice'], generatedSeed: 'x' });
    expect(r.ok).toBe(false);
  });
});

describe('submitting songs', () => {
  it('lets each player add up to N songs, remove them, and lock in only with N', () => {
    let g = start();
    g = act(g, { type: 'addPick', by: 'bob', track: song('b0') });
    expect(actErr(g, { type: 'lockIn', by: 'bob', locked: true })).toMatch(/1 more/);
    g = act(g, { type: 'addPick', by: 'bob', track: song('b1') });
    expect(actErr(g, { type: 'addPick', by: 'bob', track: song('b2') })).toMatch(/Remove one/);
    g = act(g, { type: 'removePick', by: 'bob', trackId: 'b0' });
    expect(g.picks.bob!.map((t) => t.id)).toEqual(['b1']);
  });

  it('rejects duplicates, your own or someone else’s', () => {
    let g = act(start(), { type: 'addPick', by: 'bob', track: song('hit') });
    expect(actErr(g, { type: 'addPick', by: 'bob', track: song('hit') })).toMatch(/already/);
    expect(actErr(g, { type: 'addPick', by: 'carol', track: song('hit') })).toMatch(/Someone else/);
    g = act(g, { type: 'removePick', by: 'bob', trackId: 'hit' });
    expect(act(g, { type: 'addPick', by: 'carol', track: song('hit') }).picks.carol).toHaveLength(
      1,
    );
  });

  it('freezes picks while locked in, and allows unlocking', () => {
    let g = picked(start(), 2, ['bob']);
    g = act(g, { type: 'lockIn', by: 'bob', locked: true });
    expect(actErr(g, { type: 'removePick', by: 'bob', trackId: 'b0' })).toMatch(/Unlock/);
    g = act(g, { type: 'lockIn', by: 'bob', locked: false });
    expect(act(g, { type: 'removePick', by: 'bob', trackId: 'b0' }).picks.bob).toHaveLength(1);
  });

  it('starts when everyone present has locked in', () => {
    let g = picked(start());
    g = act(g, { type: 'lockIn', by: 'alice', locked: true });
    g = act(g, { type: 'lockIn', by: 'bob', locked: true });
    expect(g.phase.kind).toBe('submitting');
    expect(tickWho(g, ctx(0, { presentIds: ['alice', 'bob'] })).phase.kind).toBe('playing');
    g = act(g, { type: 'lockIn', by: 'carol', locked: true });
    expect(g.phase).toEqual({
      kind: 'playing',
      index: 0,
      startsAt: START_LEAD_MS,
      endsAt: START_LEAD_MS + 30_000,
    });
  });

  it('lets the host start with what has been picked so far', () => {
    let g = start();
    expect(actErr(g, { type: 'skip', by: 'alice' })).toMatch(/Nobody/);
    g = picked(g, 1, ['bob', 'carol']);
    expect(actErr(g, { type: 'skip', by: 'bob' })).toMatch(/host/);
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('playing');
    expect(g.suspects).toEqual(['bob', 'carol']);
  });
});

describe('the draw', () => {
  it('plays between the minimum and all of each player’s songs, shuffled, reproducibly', () => {
    const g = picked(start({ picksPerPlayer: 5, minPlayed: 1 }));
    const rounds = drawRounds(g);
    const counts = players.map((id) => rounds.filter((r) => r.pickerId === id).length);
    for (const c of counts) expect(c).toBeGreaterThanOrEqual(1);
    for (const c of counts) expect(c).toBeLessThanOrEqual(5);
    expect(drawRounds(g)).toEqual(rounds);
    // Each played song belongs to its picker.
    for (const r of rounds) expect(r.track.id[0]).toBe(r.pickerId[0]);
  });

  it('really does vary the counts across seeds, so counting gives nothing away', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const rounds = drawRounds(picked(start({ picksPerPlayer: 4, minPlayed: 0, seed: `s${i}` })));
      seen.add(players.map((id) => rounds.filter((r) => r.pickerId === id).length).join(','));
    }
    expect(seen.size).toBeGreaterThan(10);
  });

  it('always plays at least one song even if every draw comes up empty', () => {
    for (let i = 0; i < 30; i++) {
      const g = picked(start({ picksPerPlayer: 1, minPlayed: 0, seed: `e${i}` }));
      expect(drawRounds(g).length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('guessing', () => {
  it('accepts a guess from anyone, including the picker bluffing on their own song', () => {
    let g = playing();
    const picker = g.rounds[0]!.pickerId;
    g = act(g, { type: 'vote', by: picker, index: 0, guessId: players.find((p) => p !== picker)! });
    expect(Object.keys(g.rounds[0]!.votes)).toEqual([picker]);
    expect(actErr(g, { type: 'vote', by: 'bob', index: 0, guessId: 'zed' })).toMatch(/no songs/);
    expect(actErr(g, { type: 'vote', by: 'bob', index: 1, guessId: 'alice' })).toMatch(/closed/);
  });

  it('plays the whole clip even once everyone has guessed, then reveals and moves on', () => {
    let g = playing();
    for (const by of players) g = act(g, { type: 'vote', by, index: 0, guessId: 'alice' }, 3_000);
    const p = g.phase;
    if (p.kind !== 'playing') throw new Error('expected playing');
    g = act(g, { type: 'vote', by: 'bob', index: 0, guessId: 'carol' }, p.endsAt - 1);
    expect(g.rounds[0]!.votes.bob).toBe('carol');
    expect(tickWho(g, ctx(p.endsAt - 1)).phase.kind).toBe('playing');
    g = tickWho(g, ctx(p.endsAt));
    expect(g.phase).toEqual({ kind: 'reveal', index: 0, until: p.endsAt + REVEAL_MS });
    g = tickWho(g, ctx(p.endsAt + REVEAL_MS));
    expect(g.phase).toMatchObject({ kind: 'playing', index: 1 });
  });

  it('ends with results after the last song', () => {
    let g = playing();
    while (g.phase.kind !== 'results') g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind).toBe('results');
  });
});

describe('scoring', () => {
  it('+1 per correct guess, +1 to the picker per player fooled; the bluff never scores', () => {
    // Bob picked it. Alice guessed Bob (right), Carol guessed Alice (fooled), Dave guessed Carol
    // (fooled), and Bob bluffed with a guess of Alice.
    const s = scoreWhoRound(
      round('bob', { alice: 'bob', carol: 'alice', dave: 'carol', bob: 'alice' }),
    );
    expect(s).toEqual({
      points: { alice: 1, bob: 2 },
      correct: ['alice'],
      fooled: ['carol', 'dave'],
      undetected: false,
    });
  });

  it('gives a bonus when nobody traces the song, with at least two guessers', () => {
    const s = scoreWhoRound(round('bob', { alice: 'carol', carol: 'alice' }));
    expect(s.undetected).toBe(true);
    expect(UNDETECTED_BONUS).toBe(1); // a small extra, on top of +1 per player fooled
    expect(s.points).toEqual({ bob: 2 + UNDETECTED_BONUS });
    // One guesser isn't enough for the bonus.
    expect(scoreWhoRound(round('bob', { alice: 'carol' }))).toMatchObject({
      undetected: false,
      points: { bob: 1 },
    });
    // Nobody guessing at all scores nothing.
    expect(scoreWhoRound(round('bob', {})).points).toEqual({});
  });

  it('totals and ranks across rounds', () => {
    const g: WhoGame = {
      ...playing(),
      rounds: [
        round('bob', { alice: 'bob', carol: 'alice' }), // alice +1, bob +1
        round('alice', { bob: 'carol', carol: 'bob' }), // alice +2, +1 full-clear bonus
      ],
      phase: { kind: 'results' },
    };
    expect(whoStandings(g)).toEqual({
      scores: { alice: 4, bob: 1, carol: 0 },
      ranking: ['alice', 'bob', 'carol'],
    });
  });
});

describe('projectWho', () => {
  it('shows only your own picks and everyone’s counts while submitting', () => {
    const g = picked(start(), 2, ['alice', 'bob']);
    const view = projectWho(g, 'alice');
    expect(view.myPicks.map((t) => t.id)).toEqual(['a0', 'a1']);
    expect(view.pickCounts).toEqual({ alice: 2, bob: 2, carol: 0 });
    expect(JSON.stringify(view)).not.toContain('"b0"');
    expect(view.allPicks).toBeNull();
  });

  it('hides the picker and guesses until the reveal, and never shows songs ahead', () => {
    let g = playing({ picksPerPlayer: 3, minPlayed: 2 });
    const picker = g.rounds[0]!.pickerId;
    g = act(g, { type: 'vote', by: 'bob', index: 0, guessId: 'carol' });
    const view = projectWho(g, 'carol');
    expect(view.rounds).toHaveLength(1);
    expect(view.rounds[0]).toMatchObject({ votedIds: ['bob'], pickerId: null, guesses: null });
    expect(view.rounds[0]!.mine).toBe(picker === 'carol');
    const json = JSON.stringify(view);
    // Other players' upcoming songs never appear (Carol's own picks are hers to see).
    for (const r of g.rounds.slice(1).filter((r) => r.pickerId !== 'carol')) {
      expect(json).not.toContain(`"${r.track.id}"`);
    }
    expect(view.seed).toBeNull();
    expect(view.playedCounts).toBeNull();

    g = act(g, { type: 'skip', by: 'alice' });
    const revealed = projectWho(g, 'carol').rounds[0]!;
    expect(revealed.pickerId).toBe(picker);
    expect(revealed.guesses).toEqual({ bob: 'carol' });
    expect(projectWho(g, 'carol').previous?.scores).toEqual({ alice: 0, bob: 0, carol: 0 });
  });

  it('reveals everything at the end', () => {
    let g = playing();
    while (g.phase.kind !== 'results') g = act(g, { type: 'skip', by: 'alice' });
    const view = projectWho(g, 'bob');
    expect(view.seed).toBe('fixed');
    expect(Object.keys(view.allPicks!)).toEqual(players);
    const total = Object.values(view.playedCounts!).reduce((a, b) => a + b, 0);
    expect(total).toBe(g.rounds.length);
    // The default shows every pick, played or not.
    expect(g.settings.revealUnplayed).toBe(true);
    expect(Object.values(view.allPicks!).flat()).toHaveLength(Object.values(g.picks).flat().length);
  });

  it('keeps unplayed picks secret when the host turns the reveal off', () => {
    // Nobody is guaranteed a play (minPlayed 0), so with this seed some picks go unplayed.
    let g = playing({ revealUnplayed: false, minPlayed: 0 });
    while (g.phase.kind !== 'results') g = act(g, { type: 'skip', by: 'alice' });
    const unplayedBy = (id: string) =>
      (g.picks[id] ?? []).filter(
        (t) => !g.rounds.some((r) => r.pickerId === id && r.track.id === t.id),
      );
    expect(players.flatMap(unplayedBy).length).toBeGreaterThan(0);
    for (const viewer of players) {
      const view = projectWho(g, viewer);
      const shown = Object.values(view.allPicks!).flat();
      expect(shown).toHaveLength(g.rounds.length + unplayedBy(viewer).length);
      // Your own unplayed picks come back to you; other players' never leave the server.
      expect(view.allPicks![viewer]).toEqual(g.picks[viewer]);
      const others = JSON.stringify(
        Object.fromEntries(Object.entries(view.allPicks!).filter(([id]) => id !== viewer)),
      );
      for (const id of players.filter((p) => p !== viewer)) {
        for (const t of unplayedBy(id)) expect(others).not.toContain(`"${t.id}"`);
      }
      const n = g.settings.picksPerPlayer;
      expect(view.pickCounts).toEqual(Object.fromEntries(players.map((id) => [id, n])));
    }
  });

  it('reveals unplayed picks in games started before the setting existed', () => {
    let g = playing({ minPlayed: 0 });
    while (g.phase.kind !== 'results') g = act(g, { type: 'skip', by: 'alice' });
    const old = { ...g, settings: { ...g.settings } } as WhoGame;
    delete (old.settings as Partial<WhoSettings>).revealUnplayed;
    const all = Object.values(g.picks).flat().length;
    expect(Object.values(projectWho(old, 'bob').allPicks!).flat()).toHaveLength(all);
    expect(all).toBeGreaterThan(g.rounds.length);
  });
});

describe('revealUnplayed setting', () => {
  it('accepts booleans and ignores anything else', () => {
    const off = mergeWhoSettings(DEFAULT_WHO_SETTINGS, { revealUnplayed: false });
    expect(off.revealUnplayed).toBe(false);
    const junk = mergeWhoSettings(off, { revealUnplayed: 'yes' as unknown as boolean });
    expect(junk.revealUnplayed).toBe(false);
  });
});

describe('revealing at the end', () => {
  const finish = (g: WhoGame) => {
    while (g.phase.kind !== 'results') g = act(g, { type: 'skip', by: 'alice' });
    return g;
  };

  it('plays songs back to back with no reveal in between', () => {
    let g = playing({ revealAt: 'end' });
    expect(g.phase).toMatchObject({ kind: 'playing', index: 0 });
    // The song ends on its own: straight to the next one.
    const end = g.phase.kind === 'playing' ? g.phase.endsAt : 0;
    g = tickWho(g, ctx(end));
    expect(g.phase).toMatchObject({ kind: 'playing', index: 1 });
    // The host skipping does the same.
    g = act(g, { type: 'skip', by: 'alice' });
    expect(g.phase.kind === 'playing' || g.phase.kind === 'results').toBe(true);
    expect(g.phase.kind).not.toBe('reveal');
  });

  it('keeps pickers, guesses and points secret until the results', () => {
    let g = playing({ revealAt: 'end' });
    const picker = g.rounds[0]!.pickerId;
    const guesser = players.find((id) => id !== picker)!;
    g = act(g, { type: 'vote', by: guesser, index: 0, guessId: picker });
    g = act(g, { type: 'skip', by: 'alice' }); // song 1 over, song 2 playing
    if (g.phase.kind === 'playing') {
      for (const viewer of players) {
        const view = projectWho(g, viewer);
        for (const r of view.rounds) {
          expect(r.pickerId).toBeNull();
          expect(r.guesses).toBeNull();
          expect(r.score).toBeNull();
        }
        expect(Object.values(view.scores).every((s) => s === 0)).toBe(true);
      }
    }
    g = finish(g);
    const end = projectWho(g, guesser);
    expect(end.rounds.every((r) => r.pickerId !== null && r.score !== null)).toBe(true);
    expect(end.rounds[0]!.guesses).toMatchObject({ [guesser]: picker });
    expect(end.scores[guesser]).toBeGreaterThan(0);
  });

  it('scores the same as revealing after each song', () => {
    const votesFor = (g: WhoGame) => {
      for (let i = 0; i < g.rounds.length; i++) {
        if (g.phase.kind !== 'playing') break;
        const index = g.phase.index;
        for (const by of players) {
          const guessId = g.suspects.find((id) => id !== by)!;
          g = act(g, { type: 'vote', by, index, guessId });
        }
        g = act(g, { type: 'skip', by: 'alice' });
        if (g.phase.kind === 'reveal') g = act(g, { type: 'skip', by: 'alice' });
      }
      return g;
    };
    const perSong = votesFor(playing());
    const atEnd = votesFor(playing({ revealAt: 'end' }));
    expect(atEnd.phase.kind).toBe('results');
    expect(projectWho(atEnd, 'bob').scores).toEqual(projectWho(perSong, 'bob').scores);
  });

  it('reveals after each song in games started before the setting existed', () => {
    const g = playing();
    const old = { ...g, settings: { ...g.settings } } as WhoGame;
    delete (old.settings as Partial<WhoSettings>).revealAt;
    expect(act(old, { type: 'skip', by: 'alice' }).phase.kind).toBe('reveal');
  });

  it('only accepts known values', () => {
    expect(mergeWhoSettings(DEFAULT_WHO_SETTINGS, { revealAt: 'end' }).revealAt).toBe('end');
    expect(
      mergeWhoSettings(DEFAULT_WHO_SETTINGS, { revealAt: 'later' as unknown as 'end' }).revealAt,
    ).toBe('song');
  });
});
