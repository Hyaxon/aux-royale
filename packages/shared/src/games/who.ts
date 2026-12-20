import type { Track } from '../music/types';
import { createRng, normalizeSeed } from '../rng';
import type { Standings } from '../standings';
import { CLIP_SECONDS_OPTIONS, clipMs, REVEAL_MS, START_LEAD_MS, type RateContext } from './rate';

/* ------------------------------------------------------------------------------------------------
 * Settings
 * --------------------------------------------------------------------------------------------- */

export const PICKS_MIN = 1;
export const PICKS_MAX = 10;
/** Bonus for a song nobody traced back to its picker. */
export const UNDETECTED_BONUS = 1;
/** The bonus needs at least this many other players guessing, so it can't be won by default. */
export const UNDETECTED_MIN_GUESSERS = 2;

export interface WhoSettings {
  /** Songs each player submits (N). */
  picksPerPlayer: number;
  /** Fewest of each player's songs that get played (0..N); the actual number is random. */
  minPlayed: number;
  clipSeconds: number;
  /** Show everyone's unplayed picks on the results screen. Off: unplayed songs stay secret. */
  revealUnplayed: boolean;
  /**
   * When pickers are revealed: after each song (with points), or only at the end, so songs play
   * back to back and nobody learns who picked what, or the score, until the results.
   */
  revealAt: WhoRevealAt;
  /** Empty: the server picks a random seed when the game starts. */
  seed: string;
}

export type WhoRevealAt = 'song' | 'end';

export const DEFAULT_WHO_SETTINGS: WhoSettings = {
  picksPerPlayer: 3,
  minPlayed: 1,
  clipSeconds: 30,
  revealUnplayed: true,
  revealAt: 'song',
  seed: '',
};

const clampInt = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback;

export function mergeWhoSettings(prev: WhoSettings, patch: Partial<WhoSettings>): WhoSettings {
  const next = { ...prev };
  if (patch.picksPerPlayer !== undefined) {
    next.picksPerPlayer = clampInt(patch.picksPerPlayer, PICKS_MIN, PICKS_MAX, prev.picksPerPlayer);
  }
  if (patch.minPlayed !== undefined) {
    next.minPlayed = clampInt(patch.minPlayed, 0, PICKS_MAX, prev.minPlayed);
  }
  next.minPlayed = Math.min(next.minPlayed, next.picksPerPlayer);
  if (typeof patch.revealUnplayed === 'boolean') next.revealUnplayed = patch.revealUnplayed;
  if (patch.revealAt === 'song' || patch.revealAt === 'end') next.revealAt = patch.revealAt;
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
 * State
 * --------------------------------------------------------------------------------------------- */

export interface WhoRound {
  track: Track;
  pickerId: string;
  /** Guesses by voter: who they think picked it. The picker may vote too, to bluff. */
  votes: Record<string, string>;
}

export type WhoPhase =
  | { kind: 'submitting' }
  | { kind: 'playing'; index: number; startsAt: number; endsAt: number }
  | { kind: 'reveal'; index: number; until: number }
  | { kind: 'results' };

export interface WhoGame {
  type: 'who-picked';
  settings: WhoSettings;
  seed: string;
  /** Everyone present when the game started. */
  participants: string[];
  /** Each player's submitted songs. Secret until the end. */
  picks: Record<string, Track[]>;
  lockedIn: string[];
  /** Players whose songs are in the draw; the options when guessing. */
  suspects: string[];
  rounds: WhoRound[];
  phase: WhoPhase;
}

export type WhoAction =
  /** Server-only, after resolving the track from Spotify. */
  | { type: 'addPick'; by: string; track: Track }
  | { type: 'removePick'; by: string; trackId: string }
  | { type: 'lockIn'; by: string; locked: boolean }
  | { type: 'vote'; by: string; index: number; guessId: string }
  /** Host: start with the songs submitted so far / skip the song / skip the reveal. */
  | { type: 'skip'; by: string };

export type WhoResult = { ok: true; game: WhoGame } | { ok: false; message: string };
const fail = (message: string): WhoResult => ({ ok: false, message });
const ok = (game: WhoGame): WhoResult => ({ ok: true, game });

export function startWhoGame(
  settings: WhoSettings,
  ctx: { presentIds: string[]; generatedSeed: string },
): WhoResult {
  if (ctx.presentIds.length < 2) return fail('Who Picked It? needs at least two players.');
  return ok({
    type: 'who-picked',
    settings,
    seed: settings.seed || ctx.generatedSeed,
    participants: [...ctx.presentIds],
    picks: {},
    lockedIn: [],
    suspects: [],
    rounds: [],
    phase: { kind: 'submitting' },
  });
}

/* ------------------------------------------------------------------------------------------------
 * The draw
 * --------------------------------------------------------------------------------------------- */

/**
 * Pick a random number of each player's songs, between `minPlayed` and everything they submitted,
 * then shuffle them together. Because the counts differ, tallying songs gives nothing away.
 */
export function drawRounds(game: WhoGame): WhoRound[] {
  const rounds: WhoRound[] = [];
  const contributors = game.participants.filter((id) => (game.picks[id]?.length ?? 0) > 0);
  for (const id of contributors) {
    const picks = game.picks[id]!;
    const rng = createRng(game.seed, 'draw', id);
    const k = rng.int(Math.min(game.settings.minPlayed, picks.length), picks.length);
    for (const track of rng.sample(picks, k)) rounds.push({ track, pickerId: id, votes: {} });
  }
  if (rounds.length === 0 && contributors.length > 0) {
    // Every draw came up empty (possible with a minimum of 0): play one song so there's a game.
    const rng = createRng(game.seed, 'fallback');
    const id = rng.pick(contributors)!;
    rounds.push({ track: rng.pick(game.picks[id]!)!, pickerId: id, votes: {} });
  }
  return createRng(game.seed, 'order').shuffle(rounds);
}

function begin(game: WhoGame, now: number): WhoGame {
  const suspects = game.participants.filter((id) => (game.picks[id]?.length ?? 0) > 0);
  const rounds = drawRounds(game);
  return playRound({ ...game, suspects, rounds }, 0, now);
}

function maybeBegin(game: WhoGame, ctx: RateContext): WhoGame {
  if (game.phase.kind !== 'submitting') return game;
  const waiting = game.participants.filter((id) => ctx.presentIds.includes(id));
  const allIn = waiting.length > 0 && waiting.every((id) => game.lockedIn.includes(id));
  const anySongs = waiting.some((id) => (game.picks[id]?.length ?? 0) > 0);
  return allIn && anySongs ? begin(game, ctx.now) : game;
}

/* ------------------------------------------------------------------------------------------------
 * Rounds
 * --------------------------------------------------------------------------------------------- */

function playRound(game: WhoGame, index: number, now: number): WhoGame {
  if (index >= game.rounds.length) return { ...game, phase: { kind: 'results' } };
  const track = game.rounds[index]!.track;
  const length = clipMs(game.settings.clipSeconds, track);
  const startsAt = now + START_LEAD_MS;
  return { ...game, phase: { kind: 'playing', index, startsAt, endsAt: startsAt + length } };
}

/** Connected participants who haven't guessed on the current song. */
export function pendingGuessers(game: WhoGame, connectedIds: string[]): string[] {
  if (game.phase.kind !== 'playing') return [];
  const round = game.rounds[game.phase.index]!;
  return game.participants.filter((id) => connectedIds.includes(id) && !(id in round.votes));
}

/** Whether pickers wait for the results (games from before the setting reveal per song). */
export const revealsAtEnd = (game: Pick<WhoGame, 'settings'>) => game.settings.revealAt === 'end';

/** A song is over: reveal its picker, or (revealing at the end) go straight to the next song. */
function endSong(game: WhoGame, index: number, now: number): WhoGame {
  if (revealsAtEnd(game)) return playRound(game, index + 1, now);
  return { ...game, phase: { kind: 'reveal', index, until: now + REVEAL_MS } };
}

function maybeReveal(game: WhoGame, ctx: RateContext): WhoGame {
  const p = game.phase;
  if (p.kind !== 'playing') return game;
  // Songs always play out in full, so guesses can change as the song goes on.
  return ctx.now >= p.endsAt ? endSong(game, p.index, ctx.now) : game;
}

export function reduceWho(game: WhoGame, action: WhoAction, ctx: RateContext): WhoResult {
  const p = game.phase;
  switch (action.type) {
    case 'addPick': {
      if (p.kind !== 'submitting') return fail('Picking is over.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      if (game.lockedIn.includes(action.by)) return fail('Unlock your picks to change them.');
      const mine = game.picks[action.by] ?? [];
      if (mine.length >= game.settings.picksPerPlayer) {
        return fail(`You’ve picked ${mine.length} already. Remove one to swap it out.`);
      }
      if (mine.some((t) => t.id === action.track.id)) return fail('You already picked that one.');
      const taken = Object.entries(game.picks).some(
        ([id, list]) => id !== action.by && list.some((t) => t.id === action.track.id),
      );
      if (taken) return fail('Someone else already picked that one. Great minds.');
      return ok({ ...game, picks: { ...game.picks, [action.by]: [...mine, action.track] } });
    }

    case 'removePick': {
      if (p.kind !== 'submitting') return fail('Picking is over.');
      if (game.lockedIn.includes(action.by)) return fail('Unlock your picks to change them.');
      const mine = game.picks[action.by] ?? [];
      return ok({
        ...game,
        picks: { ...game.picks, [action.by]: mine.filter((t) => t.id !== action.trackId) },
      });
    }

    case 'lockIn': {
      if (p.kind !== 'submitting') return fail('Picking is over.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      const count = game.picks[action.by]?.length ?? 0;
      if (action.locked && count < game.settings.picksPerPlayer) {
        return fail(`Pick ${game.settings.picksPerPlayer - count} more first.`);
      }
      const others = game.lockedIn.filter((id) => id !== action.by);
      const next = { ...game, lockedIn: action.locked ? [...others, action.by] : others };
      return ok(maybeBegin(next, ctx));
    }

    case 'vote': {
      const live = p.kind === 'playing' && p.index === action.index;
      if (!live) return fail('Guessing for that song has closed.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      if (!game.suspects.includes(action.guessId))
        return fail('That player has no songs in this game.');
      const rounds = game.rounds.map((r, i) =>
        i === action.index ? { ...r, votes: { ...r.votes, [action.by]: action.guessId } } : r,
      );
      return ok(maybeReveal({ ...game, rounds }, ctx));
    }

    case 'skip': {
      if (action.by !== ctx.hostId) return fail('Only the host can skip.');
      if (p.kind === 'submitting') {
        const anySongs = Object.values(game.picks).some((list) => list.length > 0);
        if (!anySongs) return fail('Nobody has picked a song yet.');
        return ok(begin(game, ctx.now));
      }
      if (p.kind === 'playing') return ok(endSong(game, p.index, ctx.now));
      if (p.kind === 'reveal') return ok(playRound(game, p.index + 1, ctx.now));
      return fail('Nothing to skip right now.');
    }
  }
}

export function tickWho(game: WhoGame, ctx: RateContext): WhoGame {
  let g = maybeBegin(game, ctx); // someone who hadn't locked in may have left
  g = maybeReveal(g, ctx);
  if (g.phase.kind === 'reveal' && ctx.now >= g.phase.until) {
    g = playRound(g, g.phase.index + 1, ctx.now);
  }
  return g;
}

export function whoDeadline(game: WhoGame): number | null {
  const p = game.phase;
  if (p.kind === 'playing') {
    return p.endsAt;
  }
  if (p.kind === 'reveal') return p.until;
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Scoring
 * --------------------------------------------------------------------------------------------- */

export interface WhoRoundScore {
  points: Record<string, number>;
  /** Other players who named the picker. */
  correct: string[];
  /** Other players who guessed someone else. */
  fooled: string[];
  /** Nobody traced it, with enough guessers for that to count. */
  undetected: boolean;
}

/**
 * +1 for each player who names the picker. The picker gets +1 for every other player who guessed
 * wrong, plus a bonus if nobody got it (with at least two others guessing). The picker's own vote
 * is a bluff and never scores.
 */
export function scoreWhoRound(round: WhoRound): WhoRoundScore {
  const others = Object.entries(round.votes).filter(([voter]) => voter !== round.pickerId);
  const correct = others.filter(([, guess]) => guess === round.pickerId).map(([v]) => v);
  const fooled = others.filter(([, guess]) => guess !== round.pickerId).map(([v]) => v);
  const undetected = correct.length === 0 && others.length >= UNDETECTED_MIN_GUESSERS;
  const points: Record<string, number> = {};
  for (const id of correct) points[id] = 1;
  const pickerPoints = fooled.length + (undetected ? UNDETECTED_BONUS : 0);
  if (pickerPoints > 0) points[round.pickerId] = pickerPoints;
  return { points, correct, fooled, undetected };
}

export function whoStandings(game: WhoGame, upTo = game.rounds.length) {
  const scores: Record<string, number> = Object.fromEntries(game.participants.map((id) => [id, 0]));
  for (const round of game.rounds.slice(0, upTo)) {
    for (const [id, pts] of Object.entries(scoreWhoRound(round).points)) {
      scores[id] = (scores[id] ?? 0) + pts;
    }
  }
  const ranking = [...game.participants].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  return { scores, ranking };
}

/* ------------------------------------------------------------------------------------------------
 * Per-player view
 * --------------------------------------------------------------------------------------------- */

export interface WhoRoundView {
  index: number;
  track: Track;
  /** Who has guessed (not whom) until the reveal. */
  votedIds: string[];
  myGuess: string | null;
  /** Whether this is the viewer's own song (they may bluff-vote). */
  mine: boolean;
  /** After the reveal. */
  pickerId: string | null;
  guesses: Record<string, string> | null;
  score: WhoRoundScore | null;
}

export interface WhoGameView {
  type: 'who-picked';
  settings: Omit<WhoSettings, 'seed'>;
  seed: string | null;
  participants: string[];
  phase: WhoPhase;
  /** The viewer's own picks. */
  myPicks: Track[];
  /** How many songs each player has picked (never which). */
  pickCounts: Record<string, number>;
  lockedIn: string[];
  suspects: string[];
  totalRounds: number;
  rounds: WhoRoundView[];
  scores: Record<string, number>;
  ranking: string[];
  /** During a reveal: the standings from before this song, to show what it changed. */
  previous: Standings | null;
  /**
   * At the end: everyone's picks, and how many of each were played. With `revealUnplayed` off,
   * only the songs that were played, plus the viewer's own unplayed picks (other players'
   * unplayed picks never leave the server).
   */
  allPicks: Record<string, Track[]> | null;
  playedCounts: Record<string, number> | null;
}

/**
 * Picks shown on the results screen: all of them, or, if the host keeps unplayed picks secret,
 * the played ones plus the viewer's own unplayed picks (theirs to see, and to reuse next game).
 */
function endPicks(game: WhoGame, viewerId: string): Record<string, Track[]> {
  // Games started before this setting existed have no value: they reveal, as before.
  if (game.settings.revealUnplayed !== false) return game.picks;
  const played = new Set(game.rounds.map((r) => `${r.pickerId}:${r.track.id}`));
  return Object.fromEntries(
    Object.entries(game.picks).map(([id, tracks]) => [
      id,
      id === viewerId ? tracks : tracks.filter((t) => played.has(`${id}:${t.id}`)),
    ]),
  );
}

export function projectWho(game: WhoGame, viewerId: string): WhoGameView {
  const p = game.phase;
  const visible =
    p.kind === 'playing' || p.kind === 'reveal'
      ? p.index + 1
      : p.kind === 'results'
        ? game.rounds.length
        : 0;
  // Revealing at the end: no picker, guess or point is shown before the results.
  const revealed =
    p.kind === 'results'
      ? game.rounds.length
      : revealsAtEnd(game)
        ? 0
        : p.kind === 'reveal'
          ? p.index + 1
          : visible - 1;
  const over = p.kind === 'results';
  const { scores, ranking } = whoStandings(game, Math.max(0, revealed));
  const settings: Omit<WhoSettings, 'seed'> = { ...game.settings };
  delete (settings as Partial<WhoSettings>).seed;

  const playedCounts: Record<string, number> = {};
  for (const r of game.rounds) playedCounts[r.pickerId] = (playedCounts[r.pickerId] ?? 0) + 1;

  return {
    type: 'who-picked',
    settings,
    seed: over ? game.seed : null,
    participants: game.participants,
    phase: p,
    myPicks: game.picks[viewerId] ?? [],
    pickCounts: Object.fromEntries(
      game.participants.map((id) => [id, game.picks[id]?.length ?? 0]),
    ),
    lockedIn: game.lockedIn,
    suspects: game.suspects,
    totalRounds: game.rounds.length,
    rounds: game.rounds.slice(0, visible).map((round, index) => {
      const isRevealed = index < revealed;
      return {
        index,
        track: round.track,
        votedIds: Object.keys(round.votes),
        myGuess: round.votes[viewerId] ?? null,
        mine: round.pickerId === viewerId,
        pickerId: isRevealed ? round.pickerId : null,
        guesses: isRevealed ? round.votes : null,
        score: isRevealed ? scoreWhoRound(round) : null,
      };
    }),
    scores,
    ranking,
    previous: p.kind === 'reveal' && revealed > 0 ? whoStandings(game, revealed - 1) : null,
    allPicks: over ? endPicks(game, viewerId) : null,
    playedCounts: over ? playedCounts : null,
  };
}
