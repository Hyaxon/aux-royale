import { isSongList, NOT_A_LIST, parseMusicLink } from '../music/links';
import type { MusicSource } from '../music/links';
import type { Playlist, Track } from '../music/types';
import { createRng, normalizeSeed } from '../rng';
import type { Standings } from '../standings';
import { awardBonuses, computeAwards, type Award, type AwardsSummary } from './awards';

/* ------------------------------------------------------------------------------------------------
 * Settings
 * --------------------------------------------------------------------------------------------- */

/**
 * Clip lengths the host can choose. Songs play as Spotify's 30-second previews, which work for
 * everyone with no sign-in and in every browser, so clips never run longer than that.
 */
export const CLIP_SECONDS_OPTIONS = [15, 30] as const;
export const DEFAULT_CLIP_SECONDS = 30;

/** A stored or patched clip length, falling back to the default if it's no longer offered. */
export const normalizeClipSeconds = (s: unknown): number =>
  (CLIP_SECONDS_OPTIONS as readonly unknown[]).includes(s) ? (s as number) : DEFAULT_CLIP_SECONDS;

/** How long a round plays: the clip length, or the song itself if it's shorter. */
export function clipMs(clipSeconds: number, track: Track): number {
  const ms = normalizeClipSeconds(clipSeconds) * 1000;
  return track.durationMs > 0 ? Math.min(ms, track.durationMs) : ms;
}
export const SONG_COUNT_MIN = 1;
export const SONG_COUNT_MAX = 50;
export const TURNS_MIN = 1;
export const TURNS_MAX = 10;
/**
 * Time between the server scheduling a song and it starting, so every client can load it. A whole
 * number of seconds, so the "Starting in 3, 2, 1" count-in gives each number a full second.
 */
export const START_LEAD_MS = 3_000;
/** How long the reveal shows before the next song starts. */
export const REVEAL_MS = 8_000;
export const SCORE_MIN = 1;
export const SCORE_MAX = 10;
/**
 * Spare songs drawn per player in Turn-based mode, so a song two players share can be swapped
 * for another. Only the draw is stored, never the whole playlist, which keeps lobby state small.
 */
const SPARE_CANDIDATES = 5;

export type PlaylistMode = 'single' | 'turns';
export type PickerMode = 'host' | 'player' | 'random';
export type RateScoring = 'consensus' | 'top-ratings';

export interface RateSettings {
  /** 'single': one player's playlist. 'turns': everyone brings one and songs take turns. */
  playlistMode: PlaylistMode;
  /** Whose playlist is used in single mode. */
  pickerMode: PickerMode;
  /** For pickerMode 'player'. */
  pickerId: string | null;
  /** Songs to draw in single mode. */
  songCount: number;
  /** Songs per player in turns mode. */
  turnsPerPlayer: number;
  clipSeconds: number;
  /** Top Ratings only works in turns mode, where every song has an owner. */
  scoring: RateScoring;
  /** Consensus bonus awards (Hot Take, Bullseye, …). */
  awards: boolean;
  /** Empty: the server picks a random seed when the game starts. */
  seed: string;
}

export const DEFAULT_RATE_SETTINGS: RateSettings = {
  playlistMode: 'single',
  pickerMode: 'host',
  pickerId: null,
  songCount: 10,
  turnsPerPlayer: 3,
  clipSeconds: 30,
  scoring: 'consensus',
  awards: true,
  seed: '',
};

const clampInt = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback;

/** Merge a partial update from the host into the current settings, clamping every field. */
export function mergeRateSettings(prev: RateSettings, patch: Partial<RateSettings>): RateSettings {
  const next = { ...prev };
  if (patch.playlistMode === 'single' || patch.playlistMode === 'turns') {
    if (patch.playlistMode !== prev.playlistMode) {
      next.playlistMode = patch.playlistMode;
      // Each mode has its natural scoring; the host can still change it in turns mode.
      next.scoring = patch.playlistMode === 'turns' ? 'top-ratings' : 'consensus';
    }
  }
  if (patch.pickerMode && ['host', 'player', 'random'].includes(patch.pickerMode)) {
    next.pickerMode = patch.pickerMode;
  }
  if (patch.pickerId !== undefined) next.pickerId = patch.pickerId;
  if (patch.songCount !== undefined) {
    next.songCount = clampInt(patch.songCount, SONG_COUNT_MIN, SONG_COUNT_MAX, prev.songCount);
  }
  if (patch.turnsPerPlayer !== undefined) {
    next.turnsPerPlayer = clampInt(patch.turnsPerPlayer, TURNS_MIN, TURNS_MAX, prev.turnsPerPlayer);
  }
  if (
    patch.clipSeconds !== undefined &&
    (CLIP_SECONDS_OPTIONS as readonly number[]).includes(patch.clipSeconds)
  ) {
    next.clipSeconds = patch.clipSeconds;
  }
  if (patch.scoring === 'consensus' || patch.scoring === 'top-ratings') {
    next.scoring = patch.scoring;
  }
  if (next.playlistMode === 'single') next.scoring = 'consensus';
  if (typeof patch.awards === 'boolean') next.awards = patch.awards;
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
  /** Whose playlist the song came from. */
  ownerId: string;
  ratings: Record<string, Rating>;
  /** Turn skipped because the owner left before it came up. */
  skipped?: boolean;
}

export type RatePhase =
  | { kind: 'choosing' }
  | { kind: 'playing'; index: number; startsAt: number; endsAt: number }
  | { kind: 'reveal'; index: number; until: number }
  | { kind: 'results' };

export interface PlaylistSummary {
  source: MusicSource;
  kind?: 'playlist' | 'album';
  id: string;
  name: string;
  owner?: string;
  artworkUrl?: string;
  /**
   * Songs the game has from it. For YouTube that's only the songs matched to Spotify for this
   * game: matching stops once there are enough, so it isn't the playlist's size.
   */
  trackCount: number;
  /** YouTube: videos in the playlist. */
  videoCount?: number;
}

/** A player's submitted playlist while the game is being set up. */
export type PlaylistEntry =
  /** `matched`/`need`: YouTube playlists, while songs are being matched to Spotify. */
  | { status: 'loading'; url: string; matched?: number; need?: number }
  | { status: 'error'; url: string; error: string }
  | { status: 'ready'; url: string; playlist: PlaylistSummary; candidates: Track[] };

export interface RateGame {
  type: 'rate-playlist';
  settings: RateSettings;
  seed: string;
  /** Single mode: whose playlist is used. Null in turns mode, where everyone brings one. */
  pickerId: string | null;
  /** Everyone present when the game started; scores are reported for them. */
  participants: string[];
  /** Submitted playlists, by player. */
  entries: Record<string, PlaylistEntry>;
  /** Turns mode: the seeded play order (players whose playlists made it in). */
  order: string[];
  rounds: RateRound[];
  phase: RatePhase;
}

export type RateAction =
  | { type: 'submitPlaylist'; by: string; url: string }
  /** Server-only: a submitted playlist finished loading. */
  | { type: 'playlistLoaded'; playerId: string; url: string; playlist: Playlist }
  /** Server-only: a submitted playlist could not be loaded. */
  | { type: 'playlistFailed'; playerId: string; url: string; message: string }
  /** Server-only: progress matching a YouTube playlist's songs to Spotify. */
  | { type: 'playlistProgress'; playerId: string; url: string; matched: number; need: number }
  | { type: 'rate'; by: string; index: number; score: number }
  | { type: 'heart'; by: string; index: number; on: boolean }
  /** Host: skip the song / the reveal, or (turns mode) start without players who aren't ready. */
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
const ok = (game: RateGame): RateResult => ({ ok: true, game });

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
  if (settings.scoring === 'top-ratings' && settings.playlistMode !== 'turns') {
    return fail('Top Ratings needs Turn-based mode.');
  }
  const seed = settings.seed || ctx.generatedSeed;
  let pickerId: string | null = null;
  if (settings.playlistMode === 'single') {
    switch (settings.pickerMode) {
      case 'host':
        pickerId = ctx.hostId;
        break;
      case 'player':
        pickerId = settings.pickerId;
        if (!pickerId || !ctx.presentIds.includes(pickerId)) {
          return fail('Choose which player’s playlist to use.');
        }
        break;
      case 'random':
        pickerId = createRng(seed, 'picker').pick(ctx.presentIds) ?? null;
        break;
    }
    if (!pickerId) return fail('Nobody is here to pick a playlist.');
  }
  return ok({
    type: 'rate-playlist',
    settings,
    seed,
    pickerId,
    participants: [...ctx.presentIds],
    entries: {},
    order: [],
    rounds: [],
    phase: { kind: 'choosing' },
  });
}

/* ------------------------------------------------------------------------------------------------
 * Setting up: playlists
 * --------------------------------------------------------------------------------------------- */

/** Songs a player's playlist must have: the whole game (one playlist) or their turns. */
export function songsNeeded(game: RateGame): number {
  return game.pickerId ? game.settings.songCount : game.settings.turnsPerPlayer;
}

/** Songs drawn from one player's playlist: the game, or their turns plus a few spares. */
export function songsToDraw(game: RateGame): number {
  return game.pickerId ? game.settings.songCount : game.settings.turnsPerPlayer + SPARE_CANDIDATES;
}

/** Why a playlist doesn't have enough songs. `ask`: what the host could change to make it fit. */
export function shortPlaylistMessage(p: Playlist, need: number, ask: string): string {
  const what = p.kind === 'album' ? 'album' : 'playlist';
  const have = p.tracks.length;
  const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;
  if (p.source === 'youtube') {
    return have === 0
      ? 'None of the songs in that YouTube playlist could be found on Spotify.'
      : `Only ${songs(have)} from that YouTube playlist could be found on Spotify, but the game needs ${need}. Try a Spotify playlist, or ask the host for ${ask} next time.`;
  }
  if (have === 0) return `That ${what} has no playable songs.`;
  return `This ${what} has ${songs(have)}, but the game needs ${need}. Pick a longer one, or ask the host for ${ask} next time.`;
}

const tooShort = (game: RateGame, p: Playlist) =>
  shortPlaylistMessage(p, songsNeeded(game), game.pickerId ? 'fewer songs' : 'fewer turns');

export function summarize(p: Playlist): PlaylistSummary {
  const { source, kind, id, name, owner, artworkUrl } = p;
  return {
    source,
    ...(kind === 'album' && { kind }),
    id,
    name,
    ...(owner && { owner }),
    ...(artworkUrl && { artworkUrl }),
    trackCount: p.tracks.length,
    ...(source === 'youtube' && { videoCount: p.totalItems }),
  };
}

/** Players who must have a ready playlist before the game can begin. */
function expectedPickers(game: RateGame, presentIds: string[]): string[] {
  if (game.pickerId) return [game.pickerId];
  return game.participants.filter((id) => presentIds.includes(id));
}

/**
 * Build the rounds and start the first song.
 * Single mode: the drawn songs in order. Turns mode: players in a seeded order, one song per turn,
 * never repeating a song even if two playlists share it.
 */
function begin(game: RateGame, ctx: RateContext): RateGame {
  const ready = Object.entries(game.entries).filter(
    (e): e is [string, Extract<PlaylistEntry, { status: 'ready' }>] => e[1].status === 'ready',
  );
  if (game.pickerId) {
    const entry = ready.find(([id]) => id === game.pickerId)?.[1];
    if (!entry) return game;
    const rounds = entry.candidates.map((track) => ({
      track,
      ownerId: game.pickerId!,
      ratings: {},
    }));
    return playFrom({ ...game, order: [game.pickerId], rounds }, 0, ctx);
  }

  // Shuffle in participant order (not entry order) so the result doesn't depend on load timing.
  const readyIds = game.participants.filter((id) => ready.some(([rid]) => rid === id));
  const order = createRng(game.seed, 'order').shuffle(readyIds);
  const pools = new Map(ready.map(([id, e]) => [id, [...e.candidates]]));
  const used = new Set<string>();
  const rounds: RateRound[] = [];
  for (let turn = 0; turn < game.settings.turnsPerPlayer; turn++) {
    for (const ownerId of order) {
      const pool = pools.get(ownerId)!;
      let track: Track | undefined;
      while ((track = pool.shift()) && used.has(track.id));
      if (!track) continue; // this player has run out of songs
      used.add(track.id);
      rounds.push({ track, ownerId, ratings: {} });
    }
  }
  // Candidates are no longer needed once the rounds exist; drop them to keep state small.
  const entries = Object.fromEntries(
    Object.entries(game.entries).map(([id, e]) => [
      id,
      e.status === 'ready' ? { ...e, candidates: [] } : e,
    ]),
  );
  return playFrom({ ...game, entries, order, rounds }, 0, ctx);
}

function maybeBegin(game: RateGame, ctx: RateContext): RateGame {
  if (game.phase.kind !== 'choosing') return game;
  const expected = expectedPickers(game, ctx.presentIds);
  const allReady =
    expected.length > 0 && expected.every((id) => game.entries[id]?.status === 'ready');
  return allReady ? begin(game, ctx) : game;
}

/* ------------------------------------------------------------------------------------------------
 * Playing
 * --------------------------------------------------------------------------------------------- */

function roundDurationMs(settings: RateSettings, track: Track): number {
  return clipMs(settings.clipSeconds, track);
}

/**
 * Play the first round at or after `index` whose owner is still here (single mode always plays:
 * the songs belong to the group once drawn). Turns of players who left are marked skipped.
 */
function playFrom(game: RateGame, index: number, ctx: RateContext): RateGame {
  const rounds = [...game.rounds];
  let i = index;
  const turns = game.settings.playlistMode === 'turns';
  while (i < rounds.length && turns && !ctx.presentIds.includes(rounds[i]!.ownerId)) {
    rounds[i] = { ...rounds[i]!, skipped: true };
    i++;
  }
  if (i >= rounds.length) return { ...game, rounds, phase: { kind: 'results' } };
  const startsAt = ctx.now + START_LEAD_MS;
  return {
    ...game,
    rounds,
    phase: {
      kind: 'playing',
      index: i,
      startsAt,
      endsAt: startsAt + roundDurationMs(game.settings, rounds[i]!.track),
    },
  };
}

function afterReveal(game: RateGame, ctx: RateContext): RateGame {
  if (game.phase.kind !== 'reveal') return game;
  return playFrom(game, game.phase.index + 1, ctx);
}

/**
 * Whose rating doesn't count on a song, if anyone's. Every song has an owner: whoever brought it in
 * turns mode, or the picker of the playlist in single mode.
 * - Consensus: nobody is left out. The owner rates and scores like everyone else, and their rating
 *   counts toward the average (owner decision, 2026-12-16).
 * - Top Ratings: the owner, since their score is the average rating their own songs get.
 */
export function unscoredRater(game: RateGame, round: RateRound): string | null {
  return game.settings.scoring === 'top-ratings' ? round.ownerId : null;
}

/** Whether `playerId` may rate round `index`. */
function canRate(game: RateGame, index: number, playerId: string): boolean {
  return game.participants.includes(playerId) && index < game.rounds.length;
}

/** Connected participants who still need to rate the current song. */
export function pendingVoters(game: RateGame, connectedIds: string[]): string[] {
  if (game.phase.kind !== 'playing') return [];
  const index = game.phase.index;
  const round = game.rounds[index]!;
  return game.participants.filter(
    (id) =>
      connectedIds.includes(id) && canRate(game, index, id) && round.ratings[id]?.score == null,
  );
}

function maybeReveal(game: RateGame, ctx: RateContext): RateGame {
  const p = game.phase;
  if (p.kind !== 'playing') return game;
  // Songs always play out in full, so votes can change as the song goes on.
  if (ctx.now >= p.endsAt) {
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

/* ------------------------------------------------------------------------------------------------
 * Reducer
 * --------------------------------------------------------------------------------------------- */

export function reduceRate(game: RateGame, action: RateAction, ctx: RateContext): RateResult {
  switch (action.type) {
    case 'submitPlaylist': {
      if (game.phase.kind !== 'choosing') return fail('The game has already started.');
      const allowed = game.pickerId
        ? action.by === game.pickerId
        : game.participants.includes(action.by);
      if (!allowed) {
        return fail(
          game.pickerId
            ? 'It’s not your turn to pick the playlist.'
            : 'You joined after this game started.',
        );
      }
      const parsed = parseMusicLink(action.url);
      if (!parsed.ok) return fail(parsed.error);
      if (!isSongList(parsed.link)) return fail(NOT_A_LIST);
      const entries: Record<string, PlaylistEntry> = {
        ...game.entries,
        [action.by]: { status: 'loading', url: action.url },
      };
      return ok({ ...game, entries });
    }

    case 'playlistProgress': {
      const entry = game.entries[action.playerId];
      if (
        game.phase.kind !== 'choosing' ||
        entry?.status !== 'loading' ||
        entry.url !== action.url
      ) {
        return ok(game);
      }
      const next = { ...entry, matched: action.matched, need: action.need };
      return ok({ ...game, entries: { ...game.entries, [action.playerId]: next } });
    }

    case 'playlistFailed':
    case 'playlistLoaded': {
      const entry = game.entries[action.playerId];
      // Ignore results for a link the player has since replaced, or after the game began.
      if (game.phase.kind !== 'choosing' || entry?.url !== action.url) return ok(game);
      let next: PlaylistEntry;
      if (action.type === 'playlistFailed') {
        next = { status: 'error', url: action.url, error: action.message };
      } else if (action.playlist.tracks.length < songsNeeded(game)) {
        next = { status: 'error', url: action.url, error: tooShort(game, action.playlist) };
      } else {
        const want = songsToDraw(game);
        // Single mode keeps one draw for the whole game; turns mode draws per player.
        const rng = game.pickerId
          ? createRng(game.seed, 'draw')
          : createRng(game.seed, 'draw', action.playerId);
        next = {
          status: 'ready',
          url: action.url,
          playlist: summarize(action.playlist),
          candidates: rng.sample(action.playlist.tracks, want),
        };
      }
      const updated = { ...game, entries: { ...game.entries, [action.playerId]: next } };
      return ok(maybeBegin(updated, ctx));
    }

    case 'rate':
    case 'heart': {
      const p = game.phase;
      const live = (p.kind === 'playing' || p.kind === 'reveal') && p.index === action.index;
      if (!live) return fail('That song is no longer playing.');
      if (!game.participants.includes(action.by)) {
        return fail('You joined after this game started.');
      }
      if (action.type === 'heart') {
        return ok(withRating(game, action.index, action.by, { heart: action.on }));
      }
      if (p.kind !== 'playing') return fail('Voting for this song has closed.');
      if (!Number.isInteger(action.score) || action.score < SCORE_MIN || action.score > SCORE_MAX) {
        return fail(`Ratings go from ${SCORE_MIN} to ${SCORE_MAX}.`);
      }
      const rated = withRating(game, action.index, action.by, { score: action.score });
      return ok(maybeReveal(rated, ctx));
    }

    case 'skip': {
      if (action.by !== ctx.hostId) return fail('Only the host can skip.');
      const p = game.phase;
      if (p.kind === 'choosing') {
        if (game.pickerId) return fail('Waiting for the playlist.');
        const anyReady = Object.values(game.entries).some((e) => e.status === 'ready');
        if (!anyReady) return fail('Nobody’s playlist is ready yet.');
        return ok(begin(game, ctx));
      }
      if (p.kind === 'playing') {
        return ok({
          ...game,
          phase: { kind: 'reveal', index: p.index, until: ctx.now + REVEAL_MS },
        });
      }
      if (p.kind === 'reveal') return ok(afterReveal(game, ctx));
      return fail('Nothing to skip right now.');
    }
  }
}

/** Apply time- and presence-based transitions. */
export function tickRate(game: RateGame, ctx: RateContext): RateGame {
  let g = game;
  if (g.phase.kind === 'choosing') {
    // If the picker left before choosing, the host picks instead.
    if (g.pickerId && !ctx.presentIds.includes(g.pickerId) && ctx.hostId) {
      g = { ...g, pickerId: ctx.hostId };
    }
    // Turns mode: someone who left may have been the last one we were waiting for.
    g = maybeBegin(g, ctx);
  }
  g = maybeReveal(g, ctx);
  if (g.phase.kind === 'reveal' && ctx.now >= g.phase.until) g = afterReveal(g, ctx);
  return g;
}

/** Next moment `tickRate` would change something. */
export function rateDeadline(game: RateGame): number | null {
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

const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

const scoresOf = (round: RateRound, except?: string) =>
  Object.entries(round.ratings)
    .filter(([id, r]) => r.score != null && id !== except)
    .map(([, r]) => r.score as number);

/** Mean of the submitted ratings for a round (leaving out `except`), or null if nobody rated it. */
export function roundMean(round: RateRound, except?: string): number | null {
  return mean(scoresOf(round, except));
}

/**
 * Consensus: the closer your rating is to the group's mean, the more points you get.
 * points = max(0, 10 − 2 × |yours − mean|), so matching the mean exactly scores 10 and
 * being 5 or more away scores 0. Players who didn't rate score 0 for that song. `except`, if
 * given, neither scores nor counts toward the mean.
 */
export function consensusPoints(round: RateRound, except?: string): Record<string, number> {
  const m = roundMean(round, except);
  const out: Record<string, number> = {};
  if (m == null) return out;
  for (const [id, r] of Object.entries(round.ratings)) {
    if (r.score != null && id !== except)
      out[id] = round1(Math.max(0, 10 - 2 * Math.abs(r.score - m)));
  }
  return out;
}

/**
 * Top Ratings: the song's owner earns the mean of everyone else's ratings (their own rating, if
 * any, doesn't count). Nobody else scores on that song.
 */
export function topRatingPoints(round: RateRound): Record<string, number> {
  const m = mean(scoresOf(round, round.ownerId));
  return m == null ? {} : { [round.ownerId]: round1(m) };
}

export function roundPoints(game: RateGame, round: RateRound): Record<string, number> {
  return game.settings.scoring === 'top-ratings'
    ? topRatingPoints(round)
    : consensusPoints(round, unscoredRater(game, round) ?? undefined);
}

/** Whether this game hands out Consensus bonus awards. */
const awardsOn = (game: RateGame) =>
  game.settings.scoring === 'consensus' && game.settings.awards !== false;

/** Awards over the first `upTo` rounds, or null when the game doesn't use them. */
export function rateAwards(game: RateGame, upTo = game.rounds.length): AwardsSummary | null {
  if (!awardsOn(game)) return null;
  return computeAwards(game.rounds.slice(0, upTo), (r) => unscoredRater(game, r) ?? undefined);
}

/**
 * Totals over the first `upTo` rounds (defaults to all), for every participant, including
 * award bonuses when they're on.
 */
export function consensusTotals(game: RateGame, upTo = game.rounds.length): Record<string, number> {
  const totals = Object.fromEntries(game.participants.map((id) => [id, 0]));
  for (const round of game.rounds.slice(0, upTo)) {
    if (round.skipped) continue;
    for (const [id, pts] of Object.entries(
      consensusPoints(round, unscoredRater(game, round) ?? undefined),
    )) {
      totals[id] = round1((totals[id] ?? 0) + pts);
    }
  }
  const awards = rateAwards(game, upTo);
  if (awards) {
    for (const [id, bonus] of Object.entries(awardBonuses(awards.perRound))) {
      totals[id] = round1((totals[id] ?? 0) + bonus);
    }
  }
  return totals;
}

/**
 * Standings over the first `upTo` rounds.
 * Consensus ranks by total, ties broken by turn/join order.
 * Top Ratings ranks by the average your songs received, which keeps it fair when a player had
 * fewer turns (a short playlist). Ties go to the better single song, then turn order.
 */
export function standings(game: RateGame, upTo = game.rounds.length): Standings {
  const seat = (id: string) => {
    const i = game.order.indexOf(id);
    return i === -1 ? game.order.length + game.participants.indexOf(id) : i;
  };
  if (game.settings.scoring !== 'top-ratings') {
    const scores = consensusTotals(game, upTo);
    const ranking = [...game.participants].sort(
      (a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || seat(a) - seat(b),
    );
    return { scores, ranking };
  }

  const received = new Map<string, number[]>(game.participants.map((id) => [id, []]));
  for (const round of game.rounds.slice(0, upTo)) {
    if (round.skipped) continue;
    const pts = topRatingPoints(round)[round.ownerId];
    if (pts != null) received.get(round.ownerId)?.push(pts);
  }
  const scores: Record<string, number> = {};
  const best: Record<string, number> = {};
  for (const [id, list] of received) {
    scores[id] = round1(mean(list) ?? 0);
    best[id] = list.length ? Math.max(...list) : 0;
  }
  const ranking = [...game.participants].sort(
    (a, b) =>
      (scores[b] ?? 0) - (scores[a] ?? 0) || (best[b] ?? 0) - (best[a] ?? 0) || seat(a) - seat(b),
  );
  return { scores, ranking };
}

/* ------------------------------------------------------------------------------------------------
 * Per-player view
 * --------------------------------------------------------------------------------------------- */

export interface RateRoundView {
  /** Position in the game's round list; used when rating. */
  index: number;
  /** 1-based count of songs actually played so far, for "Song 3 of 9". */
  number: number;
  track: Track;
  ownerId: string;
  /** Who has rated (not what) while the song is playing. */
  votedIds: string[];
  /** Hearts are cosmetic and shown live. */
  heartIds: string[];
  mine: Rating | null;
  /** Whether the viewer can rate this one. */
  canRate: boolean;
  /** Whose rating of this song doesn't score: its owner (the picker, in single mode). */
  unscoredId: string | null;
  /** Revealed after the song: everyone's rating, the mean and the points. */
  ratings: Record<string, number> | null;
  mean: number | null;
  points: Record<string, number> | null;
  /** Consensus bonus awards earned on this song, once revealed (null when awards are off). */
  awards: Award[] | null;
}

export type PlaylistEntryView =
  | { status: 'loading'; matched?: number; need?: number }
  | { status: 'error'; error: string }
  | { status: 'ready'; playlist: PlaylistSummary };

export interface RateGameView {
  type: 'rate-playlist';
  settings: Omit<RateSettings, 'seed'>;
  /** Only shown once the game is over. */
  seed: string | null;
  pickerId: string | null;
  participants: string[];
  /** Submitted playlists by player (names and status only, never the songs). */
  entries: Record<string, PlaylistEntryView>;
  /** Single mode: the playlist being played. */
  playlist: PlaylistSummary | null;
  /** Turns mode: play order. */
  order: string[];
  phase: RatePhase;
  /** Songs that will be played in total (turns of players who left don't count). */
  totalRounds: number;
  /** Rounds played so far (never upcoming songs). */
  rounds: RateRoundView[];
  /** Running standings over revealed rounds. */
  scores: Record<string, number>;
  ranking: string[];
  /** During a reveal: the standings from before this song, to show what it changed. */
  previous: Standings | null;
  /** Streaks of 2+ still running over revealed songs (null when awards are off). */
  streaks: AwardsSummary['streaks'] | null;
}

function revealedCount(game: RateGame): number {
  const p = game.phase;
  if (p.kind === 'results') return game.rounds.length;
  if (p.kind === 'reveal') return p.index + 1;
  if (p.kind === 'playing') return p.index;
  return 0;
}

export function entryView(e: PlaylistEntry): PlaylistEntryView {
  if (e.status === 'ready') return { status: 'ready', playlist: e.playlist };
  if (e.status === 'error') return { status: 'error', error: e.error };
  return e.need === undefined
    ? { status: 'loading' }
    : { status: 'loading', matched: e.matched ?? 0, need: e.need };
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
  const settings: Omit<RateSettings, 'seed'> = { ...game.settings };
  delete (settings as Partial<RateSettings>).seed;
  const { scores, ranking } = standings(game, revealed);
  const single = game.pickerId ? game.entries[game.pickerId] : undefined;
  const awards = rateAwards(game, revealed);

  let number = 0;
  const rounds: RateRoundView[] = [];
  game.rounds.slice(0, visible).forEach((round, index) => {
    if (round.skipped) return;
    number++;
    const isRevealed = index < revealed;
    const entries = Object.entries(round.ratings);
    rounds.push({
      index,
      number,
      track: round.track,
      ownerId: round.ownerId,
      votedIds: entries.filter(([, r]) => r.score != null).map(([id]) => id),
      heartIds: entries.filter(([, r]) => r.heart).map(([id]) => id),
      mine: round.ratings[viewerId] ?? null,
      canRate: canRate(game, index, viewerId),
      unscoredId: unscoredRater(game, round),
      ratings: isRevealed
        ? Object.fromEntries(
            entries.filter(([, r]) => r.score != null).map(([id, r]) => [id, r.score as number]),
          )
        : null,
      mean: isRevealed ? roundMean(round, unscoredRater(game, round) ?? undefined) : null,
      points: isRevealed ? roundPoints(game, round) : null,
      awards: isRevealed && awards ? (awards.perRound[index] ?? []) : null,
    });
  });

  return {
    type: 'rate-playlist',
    settings,
    seed: p.kind === 'results' ? game.seed : null,
    pickerId: game.pickerId,
    participants: game.participants,
    entries: Object.fromEntries(Object.entries(game.entries).map(([id, e]) => [id, entryView(e)])),
    playlist: single?.status === 'ready' ? single.playlist : null,
    order: game.order,
    phase: p,
    totalRounds: game.rounds.filter((r) => !r.skipped).length,
    rounds,
    scores,
    ranking,
    previous: p.kind === 'reveal' ? standings(game, revealed - 1) : null,
    streaks: awards?.streaks ?? null,
  };
}
