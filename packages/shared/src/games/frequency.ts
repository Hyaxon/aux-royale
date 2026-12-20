import { isSongList, NOT_A_LIST, parseMusicLink } from '../music/links';
import type { Playlist, Track } from '../music/types';
import { createRng, normalizeSeed } from '../rng';
import type { Standings } from '../standings';
import {
  CLIP_SECONDS_OPTIONS,
  clipMs,
  entryView,
  shortPlaylistMessage,
  START_LEAD_MS,
  summarize,
  type PlaylistEntry,
  type PlaylistEntryView,
  type PlaylistSummary,
  type RateContext,
} from './rate';

/**
 * Same Frequency: each round has a judge. Five songs play one by one, and everyone puts them in
 * order as they go: the judge by how much they like them, everyone else by how they think the judge
 * will. Orders lock when the fifth clip ends, then they're all revealed at once. The closer a
 * prediction is to the judge's order, the more it scores.
 */

/* ------------------------------------------------------------------------------------------------
 * Settings
 * --------------------------------------------------------------------------------------------- */

/** Whose playlist songs come from: each round's judge, one chosen player, or a random one. */
export type FrequencySource = 'judge' | 'player' | 'random';

export interface FrequencySettings {
  source: FrequencySource;
  /** For source 'player'. */
  pickerId: string | null;
  /** Rounds each player judges. The same for everyone, since judges don't score. */
  turnsPerPlayer: number;
  clipSeconds: number;
  /** Empty: the server picks a random seed when the game starts. */
  seed: string;
}

export const RANK_SONGS = 5;
export const JUDGE_TURNS_MIN = 1;
export const JUDGE_TURNS_MAX = 5;
/** A perfect prediction. Every spot a song is off by costs a point. */
export const RANK_POINTS_MAX = 10;
/** There's more to read than after a single song, so this stays up longer than other reveals. */
export const FREQUENCY_REVEAL_MS = 15_000;
/** Extra songs drawn per player, so one that two players share can be swapped for another. */
const SPARE_CANDIDATES = 5;

export const DEFAULT_FREQUENCY_SETTINGS: FrequencySettings = {
  source: 'judge',
  pickerId: null,
  turnsPerPlayer: 1,
  clipSeconds: 30,
  seed: '',
};

export function mergeFrequencySettings(
  prev: FrequencySettings,
  patch: Partial<FrequencySettings>,
): FrequencySettings {
  const next = { ...prev };
  if (patch.source && ['judge', 'player', 'random'].includes(patch.source)) {
    next.source = patch.source;
  }
  if (patch.pickerId !== undefined) next.pickerId = patch.pickerId;
  if (patch.turnsPerPlayer !== undefined && Number.isFinite(patch.turnsPerPlayer)) {
    next.turnsPerPlayer = Math.min(
      JUDGE_TURNS_MAX,
      Math.max(JUDGE_TURNS_MIN, Math.round(patch.turnsPerPlayer)),
    );
  }
  if (
    patch.clipSeconds !== undefined &&
    (CLIP_SECONDS_OPTIONS as readonly number[]).includes(patch.clipSeconds)
  ) {
    next.clipSeconds = patch.clipSeconds;
  }
  if (patch.seed !== undefined) {
    next.seed = patch.seed.trim() ? (normalizeSeed(patch.seed) ?? prev.seed) : '';
  }
  return next;
}

/* ------------------------------------------------------------------------------------------------
 * Putting songs in order
 * --------------------------------------------------------------------------------------------- */

/** One entry per spot, favorite first: the song there (an index into the round's songs) or null. */
export type Spots = (number | null)[];

export const emptySpots = (): Spots => Array<null>(RANK_SONGS).fill(null);

/**
 * Put a song in a spot. If another song has it, songs shift over by one toward the nearest free
 * spot (down the list when it's a tie), so everything else keeps its order.
 */
export function placeSong(spots: Spots, song: number, spot: number): Spots {
  const next = spots.map((s) => (s === song ? null : s));
  if (next[spot] !== null) {
    let free = -1;
    for (let d = 1; d < next.length && free < 0; d++) {
      if (next[spot + d] === null) free = spot + d;
      else if (next[spot - d] === null) free = spot - d;
    }
    const step = free > spot ? -1 : 1;
    for (let i = free; i !== spot; i += step) next[i] = next[i + step]!;
  }
  next[spot] = song;
  return next;
}

/**
 * The finished order, favorite first. Songs never placed fill the free spots in play order, so
 * missing the last one costs nothing. Null for someone who placed none at all.
 */
export function finalOrder(spots: Spots | undefined): number[] | null {
  if (!spots || spots.every((s) => s === null)) return null;
  const left = spots.map((_, song) => song).filter((song) => !spots.includes(song));
  return spots.map((s) => s ?? left.shift()!);
}

/** How many spots a prediction is off by, added up over every song. 0 is a perfect match. */
export const orderDistance = (guess: number[], actual: number[]): number =>
  guess.reduce((sum, song, spot) => sum + Math.abs(spot - actual.indexOf(song)), 0);

/* ------------------------------------------------------------------------------------------------
 * State
 * --------------------------------------------------------------------------------------------- */

export interface FrequencyRound {
  judgeId: string;
  /** Whose playlist the songs came from. */
  ownerId: string;
  songs: Track[];
  /** Everyone's order so far, the judge's included. */
  orders: Record<string, Spots>;
  /** The judge left, so the round didn't happen. */
  skipped?: boolean;
}

export type FrequencyPhase =
  | { kind: 'choosing' }
  | { kind: 'playing'; round: number; song: number; startsAt: number; endsAt: number }
  | { kind: 'reveal'; round: number; until: number }
  | { kind: 'results' };

export interface FrequencyGame {
  type: 'same-frequency';
  settings: FrequencySettings;
  seed: string;
  /** Whose playlist every round uses. Null when each judge brings their own. */
  pickerId: string | null;
  participants: string[];
  entries: Record<string, PlaylistEntry>;
  rounds: FrequencyRound[];
  phase: FrequencyPhase;
}

export type FrequencyAction =
  | { type: 'submitPlaylist'; by: string; url: string }
  /** Server-only: a submitted playlist finished loading. */
  | { type: 'playlistLoaded'; playerId: string; url: string; playlist: Playlist }
  | { type: 'playlistFailed'; playerId: string; url: string; message: string }
  | { type: 'playlistProgress'; playerId: string; url: string; matched: number; need: number }
  /** Put one of the round's songs in a spot (both count from 0). */
  | { type: 'placeSong'; by: string; round: number; song: number; spot: number }
  /** Host: start without players who aren't ready / skip the song or the reveal. */
  | { type: 'skip'; by: string };

export type FrequencyResult = { ok: true; game: FrequencyGame } | { ok: false; message: string };
const fail = (message: string): FrequencyResult => ({ ok: false, message });
const ok = (game: FrequencyGame): FrequencyResult => ({ ok: true, game });

export function startFrequencyGame(
  settings: FrequencySettings,
  ctx: { presentIds: string[]; generatedSeed: string },
): FrequencyResult {
  if (ctx.presentIds.length < 2) return fail('Same Frequency needs at least two players.');
  const seed = settings.seed || ctx.generatedSeed;
  let pickerId: string | null = null;
  if (settings.source === 'player') {
    pickerId = settings.pickerId;
    if (!pickerId || !ctx.presentIds.includes(pickerId)) {
      return fail('Choose which player’s playlist to use.');
    }
  } else if (settings.source === 'random') {
    pickerId = createRng(seed, 'picker').pick(ctx.presentIds) ?? null;
  }
  return ok({
    type: 'same-frequency',
    settings,
    seed,
    pickerId,
    participants: [...ctx.presentIds],
    entries: {},
    rounds: [],
    phase: { kind: 'choosing' },
  });
}

/* ------------------------------------------------------------------------------------------------
 * Choosing playlists
 * --------------------------------------------------------------------------------------------- */

/** Songs a playlist must have: every round's, or its owner's turns as judge. */
export function frequencySongsNeeded(game: FrequencyGame): number {
  const rounds = game.settings.turnsPerPlayer * (game.pickerId ? game.participants.length : 1);
  return rounds * RANK_SONGS;
}

/** Songs drawn from a playlist: what it needs, plus spares when others bring one too. */
export const frequencySongsToDraw = (game: FrequencyGame): number =>
  frequencySongsNeeded(game) + (game.pickerId ? 0 : SPARE_CANDIDATES);

type ReadyEntry = Extract<PlaylistEntry, { status: 'ready' }>;

const readyEntry = (game: FrequencyGame, id: string): ReadyEntry | undefined => {
  const e = game.entries[id];
  return e?.status === 'ready' ? e : undefined;
};

/** Deal out the songs and start the first round. Everyone judges once before anyone judges again. */
function begin(game: FrequencyGame, ctx: RateContext): FrequencyGame {
  // Shuffled in participant order, so the result doesn't depend on whose playlist loaded first.
  const judges = createRng(game.seed, 'judges').shuffle(
    game.participants.filter(
      (id) => ctx.presentIds.includes(id) && (game.pickerId || readyEntry(game, id)),
    ),
  );
  const pools = new Map(
    Object.keys(game.entries).map((id) => [id, [...(readyEntry(game, id)?.candidates ?? [])]]),
  );
  const used = new Set<string>();
  const rounds: FrequencyRound[] = [];
  for (let turn = 0; turn < game.settings.turnsPerPlayer; turn++) {
    for (const judgeId of judges) {
      const ownerId = game.pickerId ?? judgeId;
      const pool = pools.get(ownerId) ?? [];
      // Songs nobody has heard yet first; when two playlists overlap too much, repeats fill in.
      const songs = [
        ...pool.filter((t) => !used.has(t.id)),
        ...pool.filter((t) => used.has(t.id)),
      ].slice(0, RANK_SONGS);
      if (songs.length < RANK_SONGS) continue;
      for (const t of songs) used.add(t.id);
      pools.set(
        ownerId,
        pool.filter((t) => !songs.includes(t)),
      );
      rounds.push({ judgeId, ownerId, songs, orders: {} });
    }
  }
  // The rounds hold the songs now; dropping the draws keeps the stored state small.
  const entries = Object.fromEntries(
    Object.entries(game.entries).map(([id, e]) => [
      id,
      e.status === 'ready' ? { ...e, candidates: [] } : e,
    ]),
  );
  return playRound({ ...game, entries, rounds }, 0, ctx);
}

function maybeBegin(game: FrequencyGame, ctx: RateContext): FrequencyGame {
  if (game.phase.kind !== 'choosing') return game;
  const expected = game.pickerId
    ? [game.pickerId]
    : game.participants.filter((id) => ctx.presentIds.includes(id));
  const allReady = expected.length > 0 && expected.every((id) => readyEntry(game, id));
  return allReady ? begin(game, ctx) : game;
}

/* ------------------------------------------------------------------------------------------------
 * Playing
 * --------------------------------------------------------------------------------------------- */

/** Start the first round at or after `index` whose judge is still here. */
function playRound(game: FrequencyGame, index: number, ctx: RateContext): FrequencyGame {
  const rounds = [...game.rounds];
  let i = index;
  while (i < rounds.length && !ctx.presentIds.includes(rounds[i]!.judgeId)) {
    rounds[i] = { ...rounds[i]!, skipped: true };
    i++;
  }
  const g = { ...game, rounds };
  return i < rounds.length ? playSong(g, i, 0, ctx.now) : { ...g, phase: { kind: 'results' } };
}

function playSong(game: FrequencyGame, round: number, song: number, now: number): FrequencyGame {
  const startsAt = now + START_LEAD_MS;
  const endsAt = startsAt + clipMs(game.settings.clipSeconds, game.rounds[round]!.songs[song]!);
  return { ...game, phase: { kind: 'playing', round, song, startsAt, endsAt } };
}

/** On to the next song, or to the reveal after the last one. */
function afterSong(game: FrequencyGame, now: number): FrequencyGame {
  const p = game.phase;
  if (p.kind !== 'playing') return game;
  if (p.song + 1 < RANK_SONGS) return playSong(game, p.round, p.song + 1, now);
  return { ...game, phase: { kind: 'reveal', round: p.round, until: now + FREQUENCY_REVEAL_MS } };
}

/* ------------------------------------------------------------------------------------------------
 * Reducer
 * --------------------------------------------------------------------------------------------- */

const inRange = (n: number, size: number) => Number.isInteger(n) && n >= 0 && n < size;

export function reduceFrequency(
  game: FrequencyGame,
  action: FrequencyAction,
  ctx: RateContext,
): FrequencyResult {
  const p = game.phase;
  switch (action.type) {
    case 'submitPlaylist': {
      if (p.kind !== 'choosing') return fail('The game has already started.');
      if (!game.participants.includes(action.by) && action.by !== game.pickerId) {
        return fail('You joined after this game started.');
      }
      if (game.pickerId && action.by !== game.pickerId) {
        return fail('This game uses someone else’s playlist.');
      }
      const parsed = parseMusicLink(action.url);
      if (!parsed.ok) return fail(parsed.error);
      if (!isSongList(parsed.link)) return fail(NOT_A_LIST);
      return ok({
        ...game,
        entries: { ...game.entries, [action.by]: { status: 'loading', url: action.url } },
      });
    }

    case 'playlistProgress': {
      const entry = game.entries[action.playerId];
      if (p.kind !== 'choosing' || entry?.status !== 'loading' || entry.url !== action.url) {
        return ok(game);
      }
      const updated = { ...entry, matched: action.matched, need: action.need };
      return ok({ ...game, entries: { ...game.entries, [action.playerId]: updated } });
    }

    case 'playlistFailed':
    case 'playlistLoaded': {
      const entry = game.entries[action.playerId];
      // Ignore results for a link the player has since replaced, or after the game began.
      if (p.kind !== 'choosing' || entry?.url !== action.url) return ok(game);
      const { url } = action;
      let updated: PlaylistEntry;
      if (action.type === 'playlistFailed') {
        updated = { status: 'error', url, error: action.message };
      } else if (action.playlist.tracks.length < frequencySongsNeeded(game)) {
        const error = shortPlaylistMessage(
          action.playlist,
          frequencySongsNeeded(game),
          'fewer turns as judge',
        );
        updated = { status: 'error', url, error };
      } else {
        updated = {
          status: 'ready',
          url,
          playlist: summarize(action.playlist),
          candidates: createRng(game.seed, 'draw', action.playerId).sample(
            action.playlist.tracks,
            frequencySongsToDraw(game),
          ),
        };
      }
      const g = { ...game, entries: { ...game.entries, [action.playerId]: updated } };
      return ok(maybeBegin(g, ctx));
    }

    case 'placeSong': {
      if (p.kind !== 'playing' || p.round !== action.round) {
        return fail('The orders for that round are locked.');
      }
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      if (!inRange(action.song, p.song + 1)) return fail('That song hasn’t played yet.');
      if (!inRange(action.spot, RANK_SONGS)) return fail(`Spots go from 1 to ${RANK_SONGS}.`);
      const rounds = game.rounds.map((r, i) => {
        if (i !== p.round) return r;
        const spots = placeSong(r.orders[action.by] ?? emptySpots(), action.song, action.spot);
        return { ...r, orders: { ...r.orders, [action.by]: spots } };
      });
      return ok({ ...game, rounds });
    }

    case 'skip': {
      if (action.by !== ctx.hostId) return fail('Only the host can skip.');
      if (p.kind === 'choosing') {
        if (game.pickerId) return fail('Waiting for the playlist.');
        const anyReady = game.participants.some(
          (id) => ctx.presentIds.includes(id) && readyEntry(game, id),
        );
        return anyReady ? ok(begin(game, ctx)) : fail('Nobody’s playlist is ready yet.');
      }
      if (p.kind === 'playing') return ok(afterSong(game, ctx.now));
      if (p.kind === 'reveal') return ok(playRound(game, p.round + 1, ctx));
      return fail('Nothing to skip right now.');
    }
  }
}

/** Apply time- and presence-based transitions. */
export function tickFrequency(game: FrequencyGame, ctx: RateContext): FrequencyGame {
  let g = game;
  if (g.phase.kind === 'choosing') {
    // If the player bringing the playlist left, the host brings one instead.
    if (g.pickerId && !ctx.presentIds.includes(g.pickerId) && ctx.hostId) {
      g = { ...g, pickerId: ctx.hostId };
    }
    return maybeBegin(g, ctx);
  }
  const p = g.phase;
  if (p.kind === 'playing') {
    // No judge, no round: playRound marks it skipped and moves on.
    if (!ctx.presentIds.includes(g.rounds[p.round]!.judgeId)) return playRound(g, p.round, ctx);
    if (ctx.now >= p.endsAt) g = afterSong(g, ctx.now);
  } else if (p.kind === 'reveal' && ctx.now >= p.until) {
    g = playRound(g, p.round + 1, ctx);
  }
  return g;
}

/** Next moment `tickFrequency` would change something. */
export function frequencyDeadline(game: FrequencyGame): number | null {
  const p = game.phase;
  if (p.kind === 'playing') return p.endsAt;
  if (p.kind === 'reveal') return p.until;
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Scoring
 * --------------------------------------------------------------------------------------------- */

/**
 * Points for everyone who made a prediction: 10, minus one for every spot each song is off by.
 * The judge doesn't score, and if they never placed a song, nobody does.
 */
export function frequencyPoints(round: FrequencyRound): Record<string, number> {
  const actual = round.skipped ? null : finalOrder(round.orders[round.judgeId]);
  const out: Record<string, number> = {};
  if (!actual) return out;
  for (const [id, spots] of Object.entries(round.orders)) {
    const guess = id === round.judgeId ? null : finalOrder(spots);
    if (guess) out[id] = Math.max(0, RANK_POINTS_MAX - orderDistance(guess, actual));
  }
  return out;
}

/** Standings over the first `upTo` rounds. Ties go to more round wins, then join order. */
export function frequencyStandings(game: FrequencyGame, upTo = game.rounds.length): Standings {
  const scores = Object.fromEntries(game.participants.map((id) => [id, 0]));
  const wins = { ...scores };
  for (const round of game.rounds.slice(0, upTo)) {
    const points = frequencyPoints(round);
    for (const [id, n] of Object.entries(points)) scores[id] = (scores[id] ?? 0) + n;
    for (const id of closest(points)) wins[id] = (wins[id] ?? 0) + 1;
  }
  const ranking = [...game.participants].sort(
    (a, b) => scores[b]! - scores[a]! || wins[b]! - wins[a]!,
  );
  return { scores, ranking };
}

/** Whoever scored most in a round (several if they tied, nobody if nobody scored). */
export function closest(points: Record<string, number>): string[] {
  const best = Math.max(0, ...Object.values(points));
  return best === 0 ? [] : Object.keys(points).filter((id) => points[id] === best);
}

/* ------------------------------------------------------------------------------------------------
 * Per-player view
 * --------------------------------------------------------------------------------------------- */

export interface FrequencyReveal {
  /** The judge's order, favorite first. Null if they never placed a song. */
  order: number[] | null;
  /** Everyone's predictions, same format. Players who placed nothing aren't listed. */
  guesses: Record<string, number[]>;
  points: Record<string, number>;
  /** Who won the round. */
  closest: string[];
}

export interface FrequencyRoundView {
  /** Position in the game's round list; used when placing songs. */
  index: number;
  /** 1-based count of rounds actually played, for "Round 2 of 4". */
  number: number;
  judgeId: string;
  ownerId: string;
  /** Songs heard so far, the one playing included. Never upcoming ones. */
  songs: Track[];
  /** The viewer's own order. */
  mine: Spots;
  /** Who has placed the song that's playing (not where). */
  placedIds: string[];
  canPlace: boolean;
  /** Everyone's order, once the round is over. */
  reveal: FrequencyReveal | null;
}

export interface FrequencyGameView {
  type: 'same-frequency';
  settings: Omit<FrequencySettings, 'seed'>;
  /** Only shown once the game is over. */
  seed: string | null;
  pickerId: string | null;
  participants: string[];
  /** Submitted playlists by player (names and status only, never the songs). */
  entries: Record<string, PlaylistEntryView>;
  /** The playlist every round uses, when there's just one. */
  playlist: PlaylistSummary | null;
  phase: FrequencyPhase;
  /** Rounds that will be played in total. */
  totalRounds: number;
  /** Rounds played so far. */
  rounds: FrequencyRoundView[];
  /** During a reveal: who judges next, if anyone. */
  nextJudgeId: string | null;
  scores: Record<string, number>;
  ranking: string[];
  /** During a reveal: the standings from before this round. */
  previous: Standings | null;
}

function revealOf(round: FrequencyRound): FrequencyReveal {
  const points = frequencyPoints(round);
  const guesses: Record<string, number[]> = {};
  for (const [id, spots] of Object.entries(round.orders)) {
    const order = id === round.judgeId ? null : finalOrder(spots);
    if (order) guesses[id] = order;
  }
  return {
    order: finalOrder(round.orders[round.judgeId]),
    guesses,
    points,
    closest: closest(points),
  };
}

export function projectFrequency(game: FrequencyGame, viewerId: string): FrequencyGameView {
  const p = game.phase;
  const total = game.rounds.length;
  const started = p.kind === 'results' ? total : p.kind === 'choosing' ? 0 : p.round + 1;
  const revealed = p.kind === 'playing' ? p.round : started;
  const settings: Omit<FrequencySettings, 'seed'> = { ...game.settings };
  delete (settings as Partial<FrequencySettings>).seed;

  let number = 0;
  const rounds: FrequencyRoundView[] = [];
  game.rounds.slice(0, started).forEach((r, index) => {
    if (r.skipped) return;
    number++;
    const current = p.kind === 'playing' && p.round === index ? p.song : null;
    rounds.push({
      index,
      number,
      judgeId: r.judgeId,
      ownerId: r.ownerId,
      songs: current === null ? r.songs : r.songs.slice(0, current + 1),
      mine: r.orders[viewerId] ?? emptySpots(),
      placedIds:
        current === null
          ? []
          : Object.keys(r.orders).filter((id) => r.orders[id]!.includes(current)),
      canPlace: current !== null && game.participants.includes(viewerId),
      reveal: index < revealed ? revealOf(r) : null,
    });
  });

  return {
    type: 'same-frequency',
    settings,
    seed: p.kind === 'results' ? game.seed : null,
    pickerId: game.pickerId,
    participants: game.participants,
    entries: Object.fromEntries(Object.entries(game.entries).map(([id, e]) => [id, entryView(e)])),
    playlist: (game.pickerId && readyEntry(game, game.pickerId)?.playlist) || null,
    phase: p,
    totalRounds: game.rounds.filter((r) => !r.skipped).length,
    rounds,
    nextJudgeId: p.kind === 'reveal' ? (game.rounds[p.round + 1]?.judgeId ?? null) : null,
    ...frequencyStandings(game, revealed),
    previous: p.kind === 'reveal' ? frequencyStandings(game, p.round) : null,
  };
}
