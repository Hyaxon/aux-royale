import { parseMusicLink } from '../music/links';
import type { MusicSource } from '../music/links';
import type { Playlist, Track } from '../music/types';
import { createRng, normalizeSeed } from '../rng';

/* ------------------------------------------------------------------------------------------------
 * Settings
 * --------------------------------------------------------------------------------------------- */

/** Clip lengths the host can choose; 0 means the whole track. */
export const CLIP_SECONDS_OPTIONS = [15, 30, 45, 60, 0] as const;
export const SONG_COUNT_MIN = 1;
export const SONG_COUNT_MAX = 50;
/** Time between the server scheduling a song and it starting, so every client can load it. */
export const START_LEAD_MS = 2_500;
/** Even if everyone has voted, give the song at least this long before revealing. */
export const MIN_LISTEN_MS = 10_000;
export const REVEAL_MS = 8_000;
/** "Full track" still has an upper bound so one long song can't stall a game. */
export const FULL_TRACK_CAP_MS = 8 * 60_000;
export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

export type PickerMode = 'host' | 'player' | 'random';
export type RateScoring = 'consensus' | 'top-ratings';

export interface RateSettings {
  /** 'turns' (each player brings a playlist) arrives with #30. */
  playlistMode: 'single';
  /** Whose playlist is used in single mode. */
  pickerMode: PickerMode;
  /** For pickerMode 'player'. */
  pickerId: string | null;
  songCount: number;
  clipSeconds: number;
  scoring: RateScoring;
  /** Empty: the server picks a random seed when the game starts. */
  seed: string;
}

export const DEFAULT_RATE_SETTINGS: RateSettings = {
  playlistMode: 'single',
  pickerMode: 'host',
  pickerId: null,
  songCount: 10,
  clipSeconds: 30,
  scoring: 'consensus',
  seed: '',
};

const clampInt = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback;

/** Merge a partial update from the host into the current settings, clamping every field. */
export function mergeRateSettings(prev: RateSettings, patch: Partial<RateSettings>): RateSettings {
  const next = { ...prev };
  if (patch.pickerMode && ['host', 'player', 'random'].includes(patch.pickerMode)) {
    next.pickerMode = patch.pickerMode;
  }
  if (patch.pickerId !== undefined) next.pickerId = patch.pickerId;
  if (patch.songCount !== undefined) {
    next.songCount = clampInt(patch.songCount, SONG_COUNT_MIN, SONG_COUNT_MAX, prev.songCount);
  }
  if (
    patch.clipSeconds !== undefined &&
    (CLIP_SECONDS_OPTIONS as readonly number[]).includes(patch.clipSeconds)
  ) {
    next.clipSeconds = patch.clipSeconds;
  }
  if (patch.scoring === 'consensus' || patch.scoring === 'top-ratings')
    next.scoring = patch.scoring;
  if (patch.seed !== undefined)
    next.seed = patch.seed.trim() ? (normalizeSeed(patch.seed) ?? prev.seed) : '';
  return next;
}

/* ------------------------------------------------------------------------------------------------
 * Game state
 * --------------------------------------------------------------------------------------------- */

export interface Rating {
  score: number | null;
  heart: boolean;
}

export interface RateRound {
  track: Track;
  ratings: Record<string, Rating>;
}

export type RatePhase =
  | { kind: 'choosing'; error?: string }
  | { kind: 'loading'; url: string }
  | { kind: 'playing'; index: number; startsAt: number; endsAt: number }
  | { kind: 'reveal'; index: number; until: number }
  | { kind: 'results' };

export interface PlaylistSummary {
  source: MusicSource;
  id: string;
  name: string;
  owner?: string;
  artworkUrl?: string;
  trackCount: number;
}

export interface RateGame {
  type: 'rate-playlist';
  settings: RateSettings;
  seed: string;
  /** Whose playlist is used (single mode). */
  pickerId: string;
  /** Everyone present when the game started; scores are reported for them. */
  participants: string[];
  playlist: PlaylistSummary | null;
  rounds: RateRound[];
  phase: RatePhase;
}

export type RateAction =
  | { type: 'submitPlaylist'; by: string; url: string }
  /** Server-only: the playlist finished loading. */
  | { type: 'playlistLoaded'; playlist: Playlist }
  /** Server-only: the playlist could not be loaded. */
  | { type: 'playlistFailed'; message: string }
  | { type: 'rate'; by: string; index: number; score: number }
  | { type: 'heart'; by: string; index: number; on: boolean }
  | { type: 'skip'; by: string };

export interface RateContext {
  now: number;
  hostId: string | null;
  /** Players currently in the lobby (any connection state). */
  presentIds: string[];
  /** Players currently connected; used to decide when everyone has voted. */
  connectedIds: string[];
}

export type RateResult = { ok: true; game: RateGame } | { ok: false; message: string };

const fail = (message: string): RateResult => ({ ok: false, message });

/* ------------------------------------------------------------------------------------------------
 * Starting a game
 * --------------------------------------------------------------------------------------------- */

/**
 * Validate settings and create the game. `generatedSeed` is a fresh random seed from the server,
 * used only if the host didn't enter one.
 */
export function startRateGame(
  settings: RateSettings,
  ctx: { hostId: string; presentIds: string[]; generatedSeed: string },
): RateResult {
  if (settings.scoring === 'top-ratings') {
    return fail('Top Ratings needs Turn-based mode, which is coming soon. Use Consensus for now.');
  }
  const seed = settings.seed || ctx.generatedSeed;
  let pickerId: string | undefined;
  switch (settings.pickerMode) {
    case 'host':
      pickerId = ctx.hostId;
      break;
    case 'player':
      pickerId = settings.pickerId ?? undefined;
      if (!pickerId || !ctx.presentIds.includes(pickerId)) {
        return fail('Choose which player’s playlist to use.');
      }
      break;
    case 'random':
      pickerId = createRng(seed, 'picker').pick(ctx.presentIds);
      break;
  }
  if (!pickerId) return fail('Nobody is here to pick a playlist.');
  return {
    ok: true,
    game: {
      type: 'rate-playlist',
      settings,
      seed,
      pickerId,
      participants: [...ctx.presentIds],
      playlist: null,
      rounds: [],
      phase: { kind: 'choosing' },
    },
  };
}

/* ------------------------------------------------------------------------------------------------
 * Reducer
 * --------------------------------------------------------------------------------------------- */

function roundDurationMs(settings: RateSettings, track: Track): number {
  if (settings.clipSeconds > 0) return settings.clipSeconds * 1000;
  return Math.min(track.durationMs || FULL_TRACK_CAP_MS, FULL_TRACK_CAP_MS);
}

function playRound(game: RateGame, index: number, now: number): RateGame {
  const startsAt = now + START_LEAD_MS;
  const track = game.rounds[index]!.track;
  return {
    ...game,
    phase: {
      kind: 'playing',
      index,
      startsAt,
      endsAt: startsAt + roundDurationMs(game.settings, track),
    },
  };
}

function afterReveal(game: RateGame, now: number): RateGame {
  if (game.phase.kind !== 'reveal') return game;
  const next = game.phase.index + 1;
  return next < game.rounds.length
    ? playRound(game, next, now)
    : { ...game, phase: { kind: 'results' } };
}

/** Connected participants who still need to rate the current song. */
export function pendingVoters(game: RateGame, connectedIds: string[]): string[] {
  if (game.phase.kind !== 'playing') return [];
  const round = game.rounds[game.phase.index]!;
  return game.participants.filter(
    (id) => connectedIds.includes(id) && round.ratings[id]?.score == null,
  );
}

function maybeReveal(game: RateGame, ctx: RateContext): RateGame {
  const p = game.phase;
  if (p.kind !== 'playing') return game;
  const everyoneVoted = pendingVoters(game, ctx.connectedIds).length === 0;
  const timeUp = ctx.now >= p.endsAt;
  const listenedEnough = ctx.now >= p.startsAt + MIN_LISTEN_MS;
  if (timeUp || (everyoneVoted && listenedEnough)) {
    return { ...game, phase: { kind: 'reveal', index: p.index, until: ctx.now + REVEAL_MS } };
  }
  return game;
}

function withRating(
  game: RateGame,
  index: number,
  playerId: string,
  patch: Partial<Rating>,
): RateGame {
  const rounds = game.rounds.map((r, i) => {
    if (i !== index) return r;
    const prev = r.ratings[playerId] ?? { score: null, heart: false };
    return { ...r, ratings: { ...r.ratings, [playerId]: { ...prev, ...patch } } };
  });
  return { ...game, rounds };
}

export function reduceRate(game: RateGame, action: RateAction, ctx: RateContext): RateResult {
  switch (action.type) {
    case 'submitPlaylist': {
      if (game.phase.kind !== 'choosing') return fail('The playlist has already been chosen.');
      if (action.by !== game.pickerId) return fail('It’s not your turn to pick the playlist.');
      const parsed = parseMusicLink(action.url);
      if (!parsed.ok) return fail(parsed.error);
      if (parsed.link.kind !== 'playlist') return fail('That’s a track link. Paste a playlist.');
      return { ok: true, game: { ...game, phase: { kind: 'loading', url: action.url } } };
    }

    case 'playlistFailed': {
      if (game.phase.kind !== 'loading') return { ok: true, game };
      return { ok: true, game: { ...game, phase: { kind: 'choosing', error: action.message } } };
    }

    case 'playlistLoaded': {
      if (game.phase.kind !== 'loading') return { ok: true, game };
      const { tracks } = action.playlist;
      if (tracks.length === 0) {
        return {
          ok: true,
          game: {
            ...game,
            phase: { kind: 'choosing', error: 'That playlist has no playable songs.' },
          },
        };
      }
      const drawn = createRng(game.seed, 'draw').sample(tracks, game.settings.songCount);
      const { source, id, name, owner, artworkUrl } = action.playlist;
      const started: RateGame = {
        ...game,
        playlist: {
          source,
          id,
          name,
          ...(owner && { owner }),
          ...(artworkUrl && { artworkUrl }),
          trackCount: tracks.length,
        },
        rounds: drawn.map((track) => ({ track, ratings: {} })),
      };
      return { ok: true, game: playRound(started, 0, ctx.now) };
    }

    case 'rate':
    case 'heart': {
      const p = game.phase;
      const live = (p.kind === 'playing' || p.kind === 'reveal') && p.index === action.index;
      if (!live) return fail('That song is no longer playing.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      if (action.type === 'heart') {
        return { ok: true, game: withRating(game, action.index, action.by, { heart: action.on }) };
      }
      if (p.kind !== 'playing') return fail('Voting for this song has closed.');
      if (!Number.isInteger(action.score) || action.score < SCORE_MIN || action.score > SCORE_MAX) {
        return fail(`Ratings go from ${SCORE_MIN} to ${SCORE_MAX}.`);
      }
      const rated = withRating(game, action.index, action.by, { score: action.score });
      return { ok: true, game: maybeReveal(rated, ctx) };
    }

    case 'skip': {
      if (action.by !== ctx.hostId) return fail('Only the host can skip.');
      const p = game.phase;
      if (p.kind === 'playing') {
        return {
          ok: true,
          game: { ...game, phase: { kind: 'reveal', index: p.index, until: ctx.now + REVEAL_MS } },
        };
      }
      if (p.kind === 'reveal') return { ok: true, game: afterReveal(game, ctx.now) };
      return fail('Nothing to skip right now.');
    }
  }
}

/** Apply time-based transitions. */
export function tickRate(game: RateGame, ctx: RateContext): RateGame {
  let g = game;
  // If the picker left before choosing, the host picks instead.
  if (g.phase.kind === 'choosing' && !ctx.presentIds.includes(g.pickerId) && ctx.hostId) {
    g = { ...g, pickerId: ctx.hostId };
  }
  g = maybeReveal(g, ctx);
  if (g.phase.kind === 'reveal' && ctx.now >= g.phase.until) g = afterReveal(g, ctx.now);
  return g;
}

/** Next moment `tickRate` would change something. */
export function rateDeadline(game: RateGame, connectedIds: string[]): number | null {
  const p = game.phase;
  if (p.kind === 'playing') {
    const everyoneVoted = pendingVoters(game, connectedIds).length === 0;
    return everyoneVoted ? Math.min(p.endsAt, p.startsAt + MIN_LISTEN_MS) : p.endsAt;
  }
  if (p.kind === 'reveal') return p.until;
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Scoring
 * --------------------------------------------------------------------------------------------- */

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Mean of the submitted ratings for a round, or null if nobody rated it. */
export function roundMean(round: RateRound): number | null {
  const scores = Object.values(round.ratings)
    .map((r) => r.score)
    .filter((s): s is number => s != null);
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
}

/**
 * Consensus: the closer your rating is to the group's mean, the more points you get.
 * points = max(0, 10 − 2 × |yours − mean|), so matching the mean exactly scores 10 and
 * being 5 or more away scores 0. Players who didn't rate score 0 for that song.
 */
export function consensusPoints(round: RateRound): Record<string, number> {
  const mean = roundMean(round);
  const out: Record<string, number> = {};
  if (mean == null) return out;
  for (const [id, r] of Object.entries(round.ratings)) {
    if (r.score != null) out[id] = round1(Math.max(0, 10 - 2 * Math.abs(r.score - mean)));
  }
  return out;
}

/** Totals over the first `upTo` rounds (defaults to all), for every participant. */
export function consensusTotals(game: RateGame, upTo = game.rounds.length): Record<string, number> {
  const totals = Object.fromEntries(game.participants.map((id) => [id, 0]));
  for (const round of game.rounds.slice(0, upTo)) {
    for (const [id, pts] of Object.entries(consensusPoints(round))) {
      totals[id] = round1((totals[id] ?? 0) + pts);
    }
  }
  return totals;
}

/* ------------------------------------------------------------------------------------------------
 * Per-player view
 * --------------------------------------------------------------------------------------------- */

export interface RateRoundView {
  index: number;
  track: Track;
  /** Who has rated (not what) while the song is playing. */
  votedIds: string[];
  /** Hearts are cosmetic and shown live. */
  heartIds: string[];
  mine: Rating | null;
  /** Revealed after the song: everyone's rating, the mean and the points. */
  ratings: Record<string, number> | null;
  mean: number | null;
  points: Record<string, number> | null;
}

export interface RateGameView {
  type: 'rate-playlist';
  settings: Omit<RateSettings, 'seed'>;
  /** Only shown once the game is over. */
  seed: string | null;
  pickerId: string;
  participants: string[];
  playlist: PlaylistSummary | null;
  phase: RatePhase;
  totalRounds: number;
  /** Rounds played so far (never upcoming songs). */
  rounds: RateRoundView[];
  /** Running totals over revealed rounds. */
  scores: Record<string, number>;
}

function revealedCount(game: RateGame): number {
  const p = game.phase;
  if (p.kind === 'results') return game.rounds.length;
  if (p.kind === 'reveal') return p.index + 1;
  if (p.kind === 'playing') return p.index;
  return 0;
}

export function projectRate(game: RateGame, viewerId: string): RateGameView {
  const revealed = revealedCount(game);
  const p = game.phase;
  const visible =
    p.kind === 'playing' || p.kind === 'reveal'
      ? p.index + 1
      : p.kind === 'results'
        ? game.rounds.length
        : 0;
  const { playlistMode, pickerMode, pickerId, songCount, clipSeconds, scoring } = game.settings;
  return {
    type: 'rate-playlist',
    settings: { playlistMode, pickerMode, pickerId, songCount, clipSeconds, scoring },
    seed: p.kind === 'results' ? game.seed : null,
    pickerId: game.pickerId,
    participants: game.participants,
    playlist: game.playlist,
    phase: p,
    totalRounds: game.rounds.length,
    rounds: game.rounds.slice(0, visible).map((round, index) => {
      const isRevealed = index < revealed;
      const entries = Object.entries(round.ratings);
      return {
        index,
        track: round.track,
        votedIds: entries.filter(([, r]) => r.score != null).map(([id]) => id),
        heartIds: entries.filter(([, r]) => r.heart).map(([id]) => id),
        mine: round.ratings[viewerId] ?? null,
        ratings: isRevealed
          ? Object.fromEntries(
              entries.filter(([, r]) => r.score != null).map(([id, r]) => [id, r.score as number]),
            )
          : null,
        mean: isRevealed ? roundMean(round) : null,
        points: isRevealed ? consensusPoints(round) : null,
      };
    }),
    scores: consensusTotals(game, revealed),
  };
}
