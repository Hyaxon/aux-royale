import { describe, expect, it } from 'vitest';
import { createLobby, projectLobby, reduceLobby, SPECTATOR_ID, type LobbyState } from '../lobby';
import type { Playlist } from '../music/types';
import {
  DEFAULT_FREQUENCY_SETTINGS,
  emptySpots,
  finalOrder,
  FREQUENCY_REVEAL_MS,
  frequencyDeadline,
  frequencyPoints,
  frequencySongsToDraw,
  frequencyStandings,
  mergeFrequencySettings,
  orderDistance,
  placeSong,
  projectFrequency,
  RANK_SONGS,
  reduceFrequency,
  startFrequencyGame,
  tickFrequency,
  type FrequencyAction,
  type FrequencyGame,
  type FrequencySettings,
} from './frequency';
import { START_LEAD_MS, type RateContext } from './rate';

const players = ['alice', 'bob', 'carol'];
const PL_URL = 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw';

const playlist = (n: number, prefix: string): Playlist => ({
  source: 'spotify',
  id: `pl-${prefix}`,
  name: `${prefix} mix`,
  totalItems: n,
  truncated: false,
  tracks: Array.from({ length: n }, (_, i) => ({
    source: 'spotify' as const,
    id: `${prefix}${i}`,
    title: `Song ${prefix}${i}`,
    artists: ['Artist'],
    durationMs: 180_000,
  })),
});

const ctx = (now = 0, over: Partial<RateContext> = {}): RateContext => ({
  now,
  hostId: 'alice',
  presentIds: players,
  connectedIds: players,
  ...over,
});

function start(settings: Partial<FrequencySettings> = {}, presentIds = players): FrequencyGame {
  const r = startFrequencyGame(
    { ...DEFAULT_FREQUENCY_SETTINGS, seed: 'fixed', ...settings },
    { presentIds, generatedSeed: 'generated' },
  );
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function act(g: FrequencyGame, action: FrequencyAction, now = 0, over: Partial<RateContext> = {}) {
  const r = reduceFrequency(g, action, ctx(now, over));
  if (!r.ok) throw new Error(r.message);
  return r.game;
}
function actErr(g: FrequencyGame, action: FrequencyAction, now = 0) {
  const r = reduceFrequency(g, action, ctx(now));
  if (r.ok) throw new Error('expected failure');
  return r.message;
}
function load(g: FrequencyGame, by: string, pl: Playlist) {
  const url = `${PL_URL}?for=${by}`;
  const next = act(g, { type: 'submitPlaylist', by, url });
  return act(next, { type: 'playlistLoaded', playerId: by, url, playlist: pl });
}
/** Everyone's playlist is in; the first song of round one is up. */
const playing = (settings: Partial<FrequencySettings> = {}) =>
  players.reduce((g, id) => load(g, id, playlist(40, id[0]!)), start(settings));

const skip = (g: FrequencyGame) => act(g, { type: 'skip', by: 'alice' });
const toLastSong = (g: FrequencyGame) => {
  let next = g;
  while (next.phase.kind === 'playing' && next.phase.song < RANK_SONGS - 1) next = skip(next);
  return next;
};
/** Place all five songs so the order reads `order`, favorite first. */
const rank = (g: FrequencyGame, by: string, order: number[]) =>
  order.reduce((acc, song, spot) => {
    const round = acc.phase.kind === 'playing' ? acc.phase.round : -1;
    return act(acc, { type: 'placeSong', by, round, song, spot });
  }, g);

describe('placeSong', () => {
  it('uses free spots as they are, so a first song can go anywhere', () => {
    expect(placeSong(emptySpots(), 0, 2)).toEqual([null, null, 0, null, null]);
  });

  it('shifts songs toward the nearest free spot and keeps their order', () => {
    expect(placeSong([0, 1, null, null, null], 2, 0)).toEqual([2, 0, 1, null, null]);
    expect(placeSong([null, null, null, 0, 1], 2, 4)).toEqual([null, null, 0, 1, 2]);
    // Free spots either side: down the list.
    expect(placeSong([null, 0, null, null, null], 1, 1)).toEqual([null, 1, 0, null, null]);
  });

  it('moves a placed song like taking it out and putting it back', () => {
    expect(placeSong([0, 1, 2, 3, 4], 4, 0)).toEqual([4, 0, 1, 2, 3]);
    expect(placeSong([0, 1, 2, 3, 4], 0, 3)).toEqual([1, 2, 3, 0, 4]);
    expect(placeSong([0, 1, 2, 3, 4], 2, 2)).toEqual([0, 1, 2, 3, 4]);
  });

  it('never loses or repeats a song, whatever is tapped', () => {
    // Every sequence of four taps once all songs are in.
    const taps = Array.from({ length: 25 }, (_, i) => [i % 5, Math.floor(i / 5)] as const);
    for (const [s1, p1] of taps) {
      for (const [s2, p2] of taps) {
        const after = placeSong(placeSong([3, null, 1, null, 0], s1, p1), s2, p2);
        const songs = after.filter((s) => s !== null);
        expect(after).toHaveLength(5);
        expect(new Set(songs).size).toBe(songs.length);
        expect(new Set(songs)).toEqual(new Set([3, 1, 0, s1, s2]));
        expect(after[p2]).toBe(s2);
      }
    }
  });
});

describe('finalOrder and orderDistance', () => {
  it('fills in songs that were never placed, in play order', () => {
    expect(finalOrder([3, null, 0, 1, 2])).toEqual([3, 4, 0, 1, 2]);
    expect(finalOrder([null, 4, null, null, null])).toEqual([0, 4, 1, 2, 3]);
  });

  it('is null for someone who placed nothing', () => {
    expect(finalOrder(undefined)).toBeNull();
    expect(finalOrder(emptySpots())).toBeNull();
  });

  it('adds up how far off every song is', () => {
    expect(orderDistance([0, 1, 2, 3, 4], [0, 1, 2, 3, 4])).toBe(0);
    expect(orderDistance([1, 0, 2, 3, 4], [0, 1, 2, 3, 4])).toBe(2);
    expect(orderDistance([4, 3, 2, 1, 0], [0, 1, 2, 3, 4])).toBe(12);
  });
});

describe('settings', () => {
  it('clamps turns and ignores values that aren’t offered', () => {
    const s = DEFAULT_FREQUENCY_SETTINGS;
    expect(mergeFrequencySettings(s, { turnsPerPlayer: 99 }).turnsPerPlayer).toBe(5);
    expect(mergeFrequencySettings(s, { turnsPerPlayer: 0 }).turnsPerPlayer).toBe(1);
    expect(mergeFrequencySettings(s, { turnsPerPlayer: NaN }).turnsPerPlayer).toBe(1);
    expect(mergeFrequencySettings(s, { clipSeconds: 60 }).clipSeconds).toBe(30);
    expect(mergeFrequencySettings(s, { source: 'x' as 'judge' }).source).toBe('judge');
  });

  it('needs two players, and a present player for a chosen playlist', () => {
    const opts = { presentIds: ['alice'], generatedSeed: 'x' };
    expect(startFrequencyGame(DEFAULT_FREQUENCY_SETTINGS, opts).ok).toBe(false);
    const chosen = { ...DEFAULT_FREQUENCY_SETTINGS, source: 'player' as const, pickerId: 'dave' };
    expect(startFrequencyGame(chosen, { ...opts, presentIds: players }).ok).toBe(false);
  });
});

describe('setting up rounds', () => {
  it('gives everyone the same number of turns as judge, with their own songs', () => {
    const g = playing({ turnsPerPlayer: 2 });
    expect(g.rounds).toHaveLength(6);
    expect(new Set(g.rounds.slice(0, 3).map((r) => r.judgeId))).toEqual(new Set(players));
    expect(new Set(g.rounds.slice(3).map((r) => r.judgeId))).toEqual(new Set(players));
    for (const r of g.rounds) {
      expect(r.songs).toHaveLength(5);
      expect(r.songs.every((t) => t.id.startsWith(r.judgeId[0]!))).toBe(true);
    }
    const ids = g.rounds.flatMap((r) => r.songs.map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('deals the same game from the same seed, whoever’s playlist loads first', () => {
    const reversed = [...players]
      .reverse()
      .reduce((g, id) => load(g, id, playlist(40, id[0]!)), start());
    expect(reversed.rounds).toEqual(playing().rounds);
  });

  it('swaps shared songs for others, and repeats them only when it must', () => {
    const shared = players.reduce((g, id) => load(g, id, playlist(30, 'same')), start());
    expect(shared.rounds).toHaveLength(3);
    // Identical five-song playlists: still a full round each.
    const tiny = players.reduce((g, id) => load(g, id, playlist(5, 'same')), start());
    expect(tiny.rounds).toHaveLength(3);
    for (const r of tiny.rounds) expect(new Set(r.songs.map((t) => t.id)).size).toBe(5);
  });

  it('uses one playlist for every round when the host chose a player', () => {
    const g = start({ source: 'player', pickerId: 'bob' });
    expect(frequencySongsToDraw(g)).toBe(15);
    expect(actErr(g, { type: 'submitPlaylist', by: 'alice', url: PL_URL })).toMatch(/someone else/);
    const short = load(g, 'bob', playlist(14, 'b'));
    expect(short.entries.bob).toMatchObject({
      status: 'error',
      error: expect.stringMatching(/needs 15.*fewer turns as judge/),
    });
    const ready = load(g, 'bob', playlist(15, 'b'));
    expect(ready.rounds.map((r) => r.ownerId)).toEqual(['bob', 'bob', 'bob']);
    expect(new Set(ready.rounds.map((r) => r.judgeId))).toEqual(new Set(players));
  });

  it('can start without someone who isn’t ready: they predict but don’t judge', () => {
    const g = load(load(start(), 'alice', playlist(9, 'a')), 'bob', playlist(9, 'b'));
    expect(g.phase.kind).toBe('choosing');
    const begun = skip(g);
    expect(begun.rounds.map((r) => r.judgeId).sort()).toEqual(['alice', 'bob']);
    expect(projectFrequency(begun, 'carol').rounds[0]!.canPlace).toBe(true);
  });

  it('asks the host for a playlist if the player bringing it leaves', () => {
    const g = start({ source: 'player', pickerId: 'bob' });
    const left = tickFrequency(g, ctx(0, { presentIds: ['alice', 'carol'] }));
    expect(left.pickerId).toBe('alice');
  });
});

describe('playing', () => {
  it('plays five songs in full, then reveals, then moves to the next judge', () => {
    let g = playing();
    let now = 0;
    for (let song = 0; song < RANK_SONGS; song++) {
      expect(g.phase).toMatchObject({ kind: 'playing', round: 0, song });
      now = frequencyDeadline(g)!;
      expect(tickFrequency(g, ctx(now - 1))).toEqual(g);
      g = tickFrequency(g, ctx(now));
    }
    expect(now).toBe(5 * (START_LEAD_MS + 30_000));
    expect(g.phase).toEqual({ kind: 'reveal', round: 0, until: now + FREQUENCY_REVEAL_MS });
    g = tickFrequency(g, ctx(frequencyDeadline(g)!));
    expect(g.phase).toMatchObject({ kind: 'playing', round: 1, song: 0 });
  });

  it('takes orders only for songs that have played, and only until the round ends', () => {
    const place = { type: 'placeSong', by: 'bob', round: 0, song: 0, spot: 0 } as const;
    const g = playing();
    expect(actErr(g, { ...place, song: 1 })).toMatch(/hasn’t played/);
    expect(actErr(g, { ...place, spot: 5 })).toMatch(/1 to 5/);
    expect(actErr(g, { ...place, spot: 0.5 })).toMatch(/1 to 5/);
    expect(actErr(g, { ...place, round: 1 })).toMatch(/locked/);
    expect(actErr(g, { ...place, by: 'dave' })).toMatch(/joined after/);
    const revealed = skip(toLastSong(g));
    expect(revealed.phase.kind).toBe('reveal');
    expect(actErr(revealed, place)).toMatch(/locked/);
  });

  it('only lets the host skip', () => {
    expect(actErr(playing(), { type: 'skip', by: 'bob' })).toMatch(/Only the host/);
  });

  it('drops the round if the judge leaves, and skips their later turns', () => {
    const g = playing({ turnsPerPlayer: 2 });
    const judge = g.rounds[0]!.judgeId;
    const presentIds = players.filter((id) => id !== judge);
    const next = tickFrequency(g, ctx(100, { presentIds }));
    expect(next.phase).toMatchObject({ kind: 'playing', round: 1, song: 0 });
    expect(next.rounds[0]!.skipped).toBe(true);
    let end = next;
    while (end.phase.kind !== 'results') {
      end = act(end, { type: 'skip', by: 'alice' }, 100, { presentIds, hostId: 'alice' });
    }
    const view = projectFrequency(end, presentIds[0]!);
    expect(view.rounds).toHaveLength(4);
    expect(view.rounds.map((r) => r.number)).toEqual([1, 2, 3, 4]);
    expect(view.totalRounds).toBe(4);
  });
});

describe('scoring', () => {
  /** Round one with everyone's orders in; `guesses` go to the two predictors in join order. */
  function scored(judgeOrder: number[] | null, ...guesses: number[][]) {
    let g = toLastSong(playing());
    const judge = g.rounds[0]!.judgeId;
    const others = players.filter((id) => id !== judge);
    if (judgeOrder) g = rank(g, judge, judgeOrder);
    guesses.forEach((order, i) => (g = rank(g, others[i]!, order)));
    return { g: skip(g), judge, others };
  }

  it('gives 10 for a perfect prediction and takes off one per spot', () => {
    const { g, judge, others } = scored([4, 2, 0, 1, 3], [4, 2, 0, 1, 3], [2, 4, 0, 3, 1]);
    expect(frequencyPoints(g.rounds[0]!)).toEqual({ [others[0]!]: 10, [others[1]!]: 6 });
    const { scores, ranking } = frequencyStandings(g, 1);
    expect(scores[judge]).toBe(0);
    expect(ranking[0]).toBe(others[0]);
    expect(projectFrequency(g, judge).rounds[0]!.reveal).toMatchObject({
      order: [4, 2, 0, 1, 3],
      closest: [others[0]],
    });
  });

  it('never goes below zero', () => {
    const { g, others } = scored([0, 1, 2, 3, 4], [4, 3, 2, 1, 0]);
    expect(frequencyPoints(g.rounds[0]!)).toEqual({ [others[0]!]: 0 });
    expect(projectFrequency(g, 'alice').rounds[0]!.reveal!.closest).toEqual([]);
  });

  it('scores nobody when the judge placed nothing, or a player who placed nothing', () => {
    expect(frequencyPoints(scored(null, [0, 1, 2, 3, 4]).g.rounds[0]!)).toEqual({});
    const { g, others } = scored([0, 1, 2, 3, 4], [0, 1, 2, 3, 4]);
    expect(frequencyPoints(g.rounds[0]!)).not.toHaveProperty(others[1]!);
  });
});

describe('what players can see', () => {
  it('shows who has placed the song, never where, and never upcoming songs', () => {
    let g = playing();
    const judge = g.rounds[0]!.judgeId;
    const [guesser, other] = players.filter((id) => id !== judge) as [string, string];
    g = act(g, { type: 'placeSong', by: judge, round: 0, song: 0, spot: 3 });
    for (const viewer of [guesser, SPECTATOR_ID]) {
      const view = projectFrequency(g, viewer);
      const round = view.rounds[0]!;
      expect(view.rounds).toHaveLength(1);
      expect(round.songs).toHaveLength(1);
      expect(round.placedIds).toEqual([judge]);
      expect(round.mine).toEqual(emptySpots());
      expect(round.reveal).toBeNull();
      expect(view.seed).toBeNull();
      const json = JSON.stringify(view);
      expect(json).not.toContain('fixed');
      for (const t of g.rounds.flatMap((r) => r.songs).slice(1)) expect(json).not.toContain(t.id);
    }
    expect(projectFrequency(g, judge).rounds[0]!.mine).toEqual([null, null, null, 0, null]);
    expect(projectFrequency(g, other).rounds[0]!.canPlace).toBe(true);
    expect(projectFrequency(g, SPECTATOR_ID).rounds[0]!.canPlace).toBe(false);
  });

  it('keeps the judge’s order hidden until the fifth song is over', () => {
    let g = toLastSong(playing());
    g = rank(g, g.rounds[0]!.judgeId, [4, 3, 2, 1, 0]);
    expect(projectFrequency(g, SPECTATOR_ID).rounds[0]!.reveal).toBeNull();
    const view = projectFrequency(skip(g), SPECTATOR_ID);
    expect(view.rounds[0]!.reveal!.order).toEqual([4, 3, 2, 1, 0]);
    expect(view.nextJudgeId).toBe(g.rounds[1]!.judgeId);
    expect(view.previous).not.toBeNull();
  });
});

describe('in a lobby', () => {
  it('plays from start to results through the lobby reducer', () => {
    const run = (s: LobbyState, action: Parameters<typeof reduceLobby>[1], now = 0) => {
      const r = reduceLobby(s, action, { now });
      if (!r.ok) throw new Error(r.error.message);
      return r.state;
    };
    let s = createLobby('ABCDE', { now: 0 });
    for (const id of ['alice', 'bob']) {
      s = run(s, { type: 'join', playerId: id, sessionToken: `t-${id}`, name: id });
    }
    s = run(s, {
      type: 'updateSettings',
      by: 'alice',
      gameType: 'same-frequency',
      frequency: { source: 'player', pickerId: 'bob', seed: 'secret' },
    });
    expect(projectLobby(s, 'bob').frequencySettings.seed).not.toBe('secret');
    s = run(s, { type: 'startGame', by: 'alice', generatedSeed: 'x' });
    s = run(s, { type: 'submitPlaylist', by: 'bob', url: PL_URL });
    s = run(s, {
      type: 'playlistLoaded',
      playerId: 'bob',
      url: PL_URL,
      playlist: playlist(20, 'b'),
    });
    s = run(s, { type: 'placeSong', by: 'alice', round: 0, song: 0, spot: 1 });
    for (let i = 0; i < 2 * (RANK_SONGS + 1); i++) {
      s = run(s, { type: 'tick' }, frequencyDeadline(s.game as FrequencyGame)!);
    }
    expect(s.game?.phase.kind).toBe('results');
    expect(projectLobby(s, 'bob').game?.seed).toBe('secret');
  });
});
