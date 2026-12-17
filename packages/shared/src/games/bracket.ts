import { isSongList, NOT_A_LIST, parseMusicLink } from '../music/links';
import type { Playlist, Track } from '../music/types';
import { createRng, normalizeSeed } from '../rng';
import {
  CLIP_SECONDS_OPTIONS,
  clipMs,
  entryView,
  START_LEAD_MS,
  summarize,
  type PlaylistEntry,
  type PlaylistEntryView,
  type RateContext,
} from './rate';

/**
 * Battle of the Bangers: everyone's songs go into a single-elimination bracket. Each match plays
 * song A, then song B, then everyone votes for the one that advances (votes can come early and
 * change until voting closes). Ties go to a seeded coin flip. The last song standing is the
 * lobby's champion. Who brought each song stays secret until the champion screen.
 */

/* ------------------------------------------------------------------------------------------------
 * Settings
 * --------------------------------------------------------------------------------------------- */

/** Where songs come from: X drawn at random from each player's playlist, or X picked by hand. */
export type BracketSource = 'playlist' | 'picks';

export interface BracketSettings {
  source: BracketSource;
  songsPerPlayer: number;
  clipSeconds: number;
  /** Empty: the server picks a random seed when the game starts. */
  seed: string;
}

export const BRACKET_SONGS_MIN = 1;
export const BRACKET_SONGS_MAX = 8;
/** Voting stays open this long after song B, unless everyone has voted. */
export const VOTE_MS = 12_000;
/** How long a match result shows before the next match. */
export const MATCH_RESULT_MS = 5_000;

export const DEFAULT_BRACKET_SETTINGS: BracketSettings = {
  source: 'picks',
  songsPerPlayer: 4,
  clipSeconds: 15,
  seed: '',
};

const clampInt = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback;

export function mergeBracketSettings(
  prev: BracketSettings,
  patch: Partial<BracketSettings>,
): BracketSettings {
  const next = { ...prev };
  if (patch.source === 'playlist' || patch.source === 'picks') next.source = patch.source;
  if (patch.songsPerPlayer !== undefined) {
    next.songsPerPlayer = clampInt(
      patch.songsPerPlayer,
      BRACKET_SONGS_MIN,
      BRACKET_SONGS_MAX,
      prev.songsPerPlayer,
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
 * State
 * --------------------------------------------------------------------------------------------- */

export type Side = 'a' | 'b';

export interface BracketSong {
  track: Track;
  /** Who brought it. Secret until the champion screen. */
  ownerId: string;
}

export interface BracketMatch {
  /** 0 for the first round. */
  round: number;
  /** Position within the round. */
  slot: number;
  /** Indexes into `songs`. `b` is null for a bye (A advances without playing). */
  a: number;
  b: number | null;
  votes: Record<string, Side>;
  winner: Side | null;
  /** The votes tied and a coin flip decided it. */
  coinFlip: boolean;
}

export type BracketPhase =
  | { kind: 'collecting' }
  | { kind: 'playing'; match: number; side: Side; startsAt: number; endsAt: number }
  | { kind: 'voting'; match: number; until: number }
  | { kind: 'decided'; match: number; until: number }
  | { kind: 'results' };

export interface BracketGame {
  type: 'bracket';
  settings: BracketSettings;
  seed: string;
  participants: string[];
  /** Playlist source: each player's playlist and the songs drawn from it. */
  entries: Record<string, PlaylistEntry>;
  /** Picks source: each player's songs, and who has locked in. */
  picks: Record<string, Track[]>;
  lockedIn: string[];
  /** Every song in the bracket, set when the bracket starts. */
  songs: BracketSong[];
  /** All matches so far, round by round; later rounds are added as earlier ones finish. */
  matches: BracketMatch[];
  /** Rounds in the whole bracket. */
  totalRounds: number;
  phase: BracketPhase;
}

export type BracketAction =
  | { type: 'submitPlaylist'; by: string; url: string }
  /** Server-only: a submitted playlist finished loading. */
  | { type: 'playlistLoaded'; playerId: string; url: string; playlist: Playlist }
  | { type: 'playlistFailed'; playerId: string; url: string; message: string }
  | { type: 'playlistProgress'; playerId: string; url: string; matched: number; need: number }
  /** Server-only, after resolving the track from Spotify. */
  | { type: 'addPick'; by: string; track: Track }
  | { type: 'removePick'; by: string; trackId: string }
  | { type: 'lockIn'; by: string; locked: boolean }
  | { type: 'bracketVote'; by: string; match: number; side: Side }
  /** Host: start with the songs so far / skip ahead in a match. */
  | { type: 'skip'; by: string };

export type BracketResult = { ok: true; game: BracketGame } | { ok: false; message: string };
const fail = (message: string): BracketResult => ({ ok: false, message });
const ok = (game: BracketGame): BracketResult => ({ ok: true, game });

export function startBracketGame(
  settings: BracketSettings,
  ctx: { presentIds: string[]; generatedSeed: string },
): BracketResult {
  if (ctx.presentIds.length < 2) return fail('Battle of the Bangers needs at least two players.');
  return ok({
    type: 'bracket',
    settings,
    seed: settings.seed || ctx.generatedSeed,
    participants: [...ctx.presentIds],
    entries: {},
    picks: {},
    lockedIn: [],
    songs: [],
    matches: [],
    totalRounds: 0,
    phase: { kind: 'collecting' },
  });
}

/* ------------------------------------------------------------------------------------------------
 * Collecting songs
 * --------------------------------------------------------------------------------------------- */

/** Each player's songs so far: drawn from their playlist, or picked. */
function collected(game: BracketGame): Record<string, Track[]> {
  if (game.settings.source === 'picks') return game.picks;
  const out: Record<string, Track[]> = {};
  for (const [id, e] of Object.entries(game.entries)) {
    if (e.status === 'ready') out[id] = e.candidates;
  }
  return out;
}

/** Whether a player is done: playlist loaded, or picks locked in. */
function isReady(game: BracketGame, id: string): boolean {
  return game.settings.source === 'picks'
    ? game.lockedIn.includes(id)
    : game.entries[id]?.status === 'ready';
}

/**
 * Every song, in player order. Songs are unique per player already (picks refuse a song someone
 * else has, playlist draws skip them); dropping repeats here is only a safety net.
 */
function songPool(game: BracketGame): BracketSong[] {
  const seen = new Set<string>();
  const out: BracketSong[] = [];
  const all = collected(game);
  for (const id of game.participants) {
    for (const track of all[id] ?? []) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      out.push({ track, ownerId: id });
    }
  }
  return out;
}

function maybeBegin(game: BracketGame, ctx: RateContext): BracketGame {
  if (game.phase.kind !== 'collecting') return game;
  const present = game.participants.filter((id) => ctx.presentIds.includes(id));
  if (present.length === 0 || !present.every((id) => isReady(game, id))) return game;
  return songPool(game).length >= 2 ? begin(game, ctx.now) : game;
}

/* ------------------------------------------------------------------------------------------------
 * The bracket
 * --------------------------------------------------------------------------------------------- */

/**
 * Pair songs so nobody's songs meet each other, when that's possible: repeatedly take a song
 * from the owner with the most songs left and pair it with one from the owner with the next
 * most (ties broken by the seed). That never gets stuck while no owner holds more than half
 * the songs; past that, the leftover songs of one owner have to meet. Pairs come out shuffled.
 */
export function pairAvoidingOwners(
  songs: readonly number[],
  ownerOf: (song: number) => string,
  rng: { shuffle<T>(items: readonly T[]): T[] },
): [number, number][] {
  const byOwner = new Map<string, number[]>();
  for (const song of rng.shuffle(songs)) {
    const owner = ownerOf(song);
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), song]);
  }
  const pairs: [number, number][] = [];
  for (;;) {
    // Most songs left first; shuffled order breaks ties.
    const owners = rng
      .shuffle([...byOwner.keys()])
      .sort((x, y) => byOwner.get(y)!.length - byOwner.get(x)!.length);
    if (owners.length === 0) break;
    const first = byOwner.get(owners[0]!)!;
    const otherOwner = owners[1];
    const second = otherOwner ? byOwner.get(otherOwner)! : first;
    const a = first.pop()!;
    const b = second.pop();
    if (b === undefined) break; // an odd one out can't happen: rounds hold an even count
    pairs.push([a, b]);
    for (const o of [owners[0]!, otherOwner]) {
      if (o && byOwner.get(o)!.length === 0) byOwner.delete(o);
    }
  }
  return rng.shuffle(pairs);
}

/**
 * Round one. With a count that isn't a power of two, some songs get byes: they skip round one.
 * Byes go to owners with the most songs first, which keeps everyone else's songs pairable.
 */
export function buildFirstRound(owners: readonly string[], seed: string) {
  const n = owners.length;
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, n)));
  const rng = createRng(seed, 'bracket');
  const byeCount = size - n;
  // Hand out byes one at a time to whoever has the most songs still unplaced.
  const left = new Map<string, number[]>();
  for (const song of rng.shuffle([...Array(n).keys()])) {
    left.set(owners[song]!, [...(left.get(owners[song]!) ?? []), song]);
  }
  const byes: number[] = [];
  for (let i = 0; i < byeCount; i++) {
    const top = rng
      .shuffle([...left.keys()])
      .sort((x, y) => left.get(y)!.length - left.get(x)!.length)[0]!;
    byes.push(left.get(top)!.pop()!);
    if (left.get(top)!.length === 0) left.delete(top);
  }
  const playing = [...left.values()].flat();
  const pairs = pairAvoidingOwners(playing, (s) => owners[s]!, rng);
  const matches: BracketMatch[] = [
    ...pairs.map(([a, b]) => ({ a, b: b as number | null })),
    ...byes.map((a) => ({ a, b: null })),
  ].map(({ a, b }, slot) => ({
    round: 0,
    slot,
    a,
    b,
    votes: {},
    winner: b === null ? ('a' as const) : null,
    coinFlip: false,
  }));
  return { matches, totalRounds: Math.log2(size) };
}

function begin(game: BracketGame, now: number): BracketGame {
  const songs = songPool(game);
  const { matches, totalRounds } = buildFirstRound(
    songs.map((s) => s.ownerId),
    game.seed,
  );
  return next({ ...game, songs, matches, totalRounds }, now);
}

const winnerSong = (m: BracketMatch) => (m.winner === 'b' ? m.b! : m.a);

/**
 * Add the next round once the current one is decided; null when the final is done. Each round is
 * paired afresh from the winners, again keeping an owner's songs apart where possible.
 */
function withNextRound(game: BracketGame): BracketGame | null {
  const last = game.matches.at(-1)!;
  const round = game.matches.filter((m) => m.round === last.round);
  if (round.some((m) => m.winner === null)) return game;
  if (round.length === 1) return null; // that was the final
  const rng = createRng(game.seed, 'round', last.round + 1);
  const pairs = pairAvoidingOwners(round.map(winnerSong), (s) => game.songs[s]!.ownerId, rng);
  const added: BracketMatch[] = pairs.map(([a, b], slot) => ({
    round: last.round + 1,
    slot,
    a,
    b,
    votes: {},
    winner: null,
    coinFlip: false,
  }));
  return { ...game, matches: [...game.matches, ...added] };
}

/** Start the next undecided match, adding rounds as needed, or crown the champion. */
function next(game: BracketGame, now: number): BracketGame {
  let g = game;
  for (;;) {
    const index = g.matches.findIndex((m) => m.winner === null);
    if (index >= 0) return play(g, index, 'a', now);
    const more = withNextRound(g);
    if (!more) return { ...g, phase: { kind: 'results' } };
    g = more;
  }
}

function play(game: BracketGame, match: number, side: Side, now: number): BracketGame {
  const m = game.matches[match]!;
  const track = game.songs[side === 'a' ? m.a : m.b!]!.track;
  const startsAt = now + START_LEAD_MS;
  return {
    ...game,
    phase: {
      kind: 'playing',
      match,
      side,
      startsAt,
      endsAt: startsAt + clipMs(game.settings.clipSeconds, track),
    },
  };
}

/** Everyone present has voted on the current match. */
function allVoted(game: BracketGame, match: number, ctx: RateContext): boolean {
  const voters = game.participants.filter((id) => ctx.connectedIds.includes(id));
  const votes = game.matches[match]!.votes;
  return voters.length > 0 && voters.every((id) => id in votes);
}

/**
 * Whether both songs in a match already played in an earlier match. The first round always plays
 * in full; later matches between songs everyone has heard can end as soon as everyone votes. A
 * song that had a bye hasn't played yet, so its first match plays in full too.
 */
export function bothHeard(game: Pick<BracketGame, 'matches'>, match: number): boolean {
  const m = game.matches[match]!;
  if (m.b === null) return false;
  const played = (song: number) =>
    game.matches.slice(0, match).some((x) => x.b !== null && (x.a === song || x.b === song));
  return played(m.a) && played(m.b);
}

export function tally(m: Pick<BracketMatch, 'votes'>): { a: number; b: number } {
  const t = { a: 0, b: 0 };
  for (const side of Object.values(m.votes)) t[side]++;
  return t;
}

/** Close voting: majority wins, a tie goes to a seeded coin flip. */
function decide(game: BracketGame, match: number, now: number): BracketGame {
  const m = game.matches[match]!;
  const t = tally(m);
  const coinFlip = t.a === t.b;
  const winner: Side = coinFlip
    ? createRng(game.seed, 'flip', m.round, m.slot).next() < 0.5
      ? 'a'
      : 'b'
    : t.a > t.b
      ? 'a'
      : 'b';
  const matches = game.matches.map((x, i) => (i === match ? { ...x, winner, coinFlip } : x));
  return { ...game, matches, phase: { kind: 'decided', match, until: now + MATCH_RESULT_MS } };
}

/** A song finished: on to song B, or to the vote (closing at once if everyone has voted). */
function afterSong(game: BracketGame, ctx: RateContext): BracketGame {
  const p = game.phase;
  if (p.kind !== 'playing') return game;
  if (p.side === 'a') return play(game, p.match, 'b', ctx.now);
  if (allVoted(game, p.match, ctx)) return decide(game, p.match, ctx.now);
  return { ...game, phase: { kind: 'voting', match: p.match, until: ctx.now + VOTE_MS } };
}

/* ------------------------------------------------------------------------------------------------
 * Reducer
 * --------------------------------------------------------------------------------------------- */

const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;

function tooShort(game: BracketGame, p: Playlist): string {
  const need = game.settings.songsPerPlayer;
  const what = p.kind === 'album' ? 'album' : 'playlist';
  if (p.source === 'youtube') {
    return `Only ${songs(p.tracks.length)} from that YouTube playlist could be found on Spotify, but you need ${need}. Try a Spotify playlist.`;
  }
  return `This ${what} has ${songs(p.tracks.length)}, but you need ${need}. Pick a longer one.`;
}

export function reduceBracket(
  game: BracketGame,
  action: BracketAction,
  ctx: RateContext,
): BracketResult {
  const p = game.phase;
  const playlistMode = game.settings.source === 'playlist';
  switch (action.type) {
    case 'submitPlaylist': {
      if (p.kind !== 'collecting') return fail('The bracket has already started.');
      if (!playlistMode) return fail('This game uses picked songs, not playlists.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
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
      if (p.kind !== 'collecting' || entry?.status !== 'loading' || entry.url !== action.url) {
        return ok(game);
      }
      const updated = { ...entry, matched: action.matched, need: action.need };
      return ok({ ...game, entries: { ...game.entries, [action.playerId]: updated } });
    }

    case 'playlistFailed':
    case 'playlistLoaded': {
      const entry = game.entries[action.playerId];
      if (p.kind !== 'collecting' || entry?.url !== action.url) return ok(game);
      let updated: PlaylistEntry;
      if (action.type === 'playlistFailed') {
        updated = { status: 'error', url: action.url, error: action.message };
      } else if (action.playlist.tracks.length < game.settings.songsPerPlayer) {
        updated = { status: 'error', url: action.url, error: tooShort(game, action.playlist) };
      } else {
        // Skip songs already in someone else's draw: every song belongs to one player.
        const taken = new Set(
          Object.entries(game.entries).flatMap(([id, e]) =>
            id !== action.playerId && e.status === 'ready' ? e.candidates.map((t) => t.id) : [],
          ),
        );
        const free = action.playlist.tracks.filter((t) => !taken.has(t.id));
        if (free.length < game.settings.songsPerPlayer) {
          updated = {
            status: 'error',
            url: action.url,
            error: `Too many of this playlist’s songs are already in the bracket from other players. Pick another one.`,
          };
        } else {
          const rng = createRng(game.seed, 'draw', action.playerId);
          updated = {
            status: 'ready',
            url: action.url,
            playlist: summarize(action.playlist),
            candidates: rng.sample(free, game.settings.songsPerPlayer),
          };
        }
      }
      const g = { ...game, entries: { ...game.entries, [action.playerId]: updated } };
      return ok(maybeBegin(g, ctx));
    }

    case 'addPick': {
      if (p.kind !== 'collecting') return fail('Picking is over.');
      if (playlistMode) return fail('This game draws songs from playlists.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      if (game.lockedIn.includes(action.by)) return fail('Unlock your picks to change them.');
      const mine = game.picks[action.by] ?? [];
      if (mine.length >= game.settings.songsPerPlayer) {
        return fail(`You’ve picked ${mine.length} already. Remove one to swap it out.`);
      }
      if (mine.some((t) => t.id === action.track.id)) return fail('You already picked that one.');
      // Every song in the bracket belongs to one player. (Says someone has it, never who.)
      const taken = Object.entries(game.picks).some(
        ([id, list]) => id !== action.by && list.some((t) => t.id === action.track.id),
      );
      if (taken) return fail('Someone else already picked that one. Great minds.');
      return ok({ ...game, picks: { ...game.picks, [action.by]: [...mine, action.track] } });
    }

    case 'removePick': {
      if (p.kind !== 'collecting') return fail('Picking is over.');
      if (game.lockedIn.includes(action.by)) return fail('Unlock your picks to change them.');
      const mine = game.picks[action.by] ?? [];
      return ok({
        ...game,
        picks: { ...game.picks, [action.by]: mine.filter((t) => t.id !== action.trackId) },
      });
    }

    case 'lockIn': {
      if (p.kind !== 'collecting') return fail('Picking is over.');
      if (playlistMode) return fail('This game draws songs from playlists.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      const count = game.picks[action.by]?.length ?? 0;
      if (action.locked && count < game.settings.songsPerPlayer) {
        return fail(`Pick ${game.settings.songsPerPlayer - count} more first.`);
      }
      const others = game.lockedIn.filter((id) => id !== action.by);
      const g = { ...game, lockedIn: action.locked ? [...others, action.by] : others };
      return ok(maybeBegin(g, ctx));
    }

    case 'bracketVote': {
      const live =
        (p.kind === 'playing' || p.kind === 'voting') &&
        p.match === action.match &&
        game.matches[action.match]?.winner === null;
      if (!live) return fail('Voting on that match has closed.');
      if (!game.participants.includes(action.by))
        return fail('You joined after this game started.');
      const matches = game.matches.map((m, i) =>
        i === action.match ? { ...m, votes: { ...m.votes, [action.by]: action.side } } : m,
      );
      const g = { ...game, matches };
      // The last vote closes voting once song B is over, or straight away in a rematch of songs
      // everyone has already heard.
      if ((p.kind === 'voting' || bothHeard(g, action.match)) && allVoted(g, action.match, ctx)) {
        return ok(decide(g, action.match, ctx.now));
      }
      return ok(g);
    }

    case 'skip': {
      if (action.by !== ctx.hostId) return fail('Only the host can skip.');
      if (p.kind === 'collecting') {
        if (songPool(game).length < 2) return fail('The bracket needs at least two songs.');
        return ok(begin(game, ctx.now));
      }
      if (p.kind === 'playing') return ok(afterSong(game, ctx));
      if (p.kind === 'voting') return ok(decide(game, p.match, ctx.now));
      if (p.kind === 'decided') return ok(next(game, ctx.now));
      return fail('Nothing to skip right now.');
    }
  }
}

export function tickBracket(game: BracketGame, ctx: RateContext): BracketGame {
  let g = maybeBegin(game, ctx); // someone who wasn't ready may have left
  const p = g.phase;
  // A rematch of heard songs ends once everyone has voted (someone undecided may have left).
  if (p.kind === 'playing' && bothHeard(g, p.match) && allVoted(g, p.match, ctx)) {
    g = decide(g, p.match, ctx.now);
  } else if (p.kind === 'playing' && ctx.now >= p.endsAt) g = afterSong(g, ctx);
  else if (p.kind === 'voting' && (ctx.now >= p.until || allVoted(g, p.match, ctx))) {
    g = decide(g, p.match, ctx.now);
  } else if (p.kind === 'decided' && ctx.now >= p.until) g = next(g, ctx.now);
  return g;
}

export function bracketDeadline(game: BracketGame): number | null {
  const p = game.phase;
  if (p.kind === 'playing') return p.endsAt;
  if (p.kind === 'voting' || p.kind === 'decided') return p.until;
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Per-player view
 * --------------------------------------------------------------------------------------------- */

export interface BracketMatchView {
  round: number;
  slot: number;
  a: number;
  b: number | null;
  winner: Side | null;
  coinFlip: boolean;
  /** Who has voted (not which way) while voting is open. */
  votedIds: string[];
  myVote: Side | null;
  /** Vote counts, once decided. */
  tally: { a: number; b: number } | null;
  /** Both songs played before: the match ends as soon as everyone has voted. */
  quick: boolean;
}

export interface BracketGameView {
  type: 'bracket';
  settings: Omit<BracketSettings, 'seed'>;
  /** Only shown once the game is over. */
  seed: string | null;
  participants: string[];
  phase: BracketPhase;
  /** Collecting, playlist source: everyone's status; playlist details only for your own. */
  entries: Record<string, PlaylistEntryView>;
  /** Collecting, picks source. */
  myPicks: Track[];
  pickCounts: Record<string, number>;
  lockedIn: string[];
  /** Songs in the bracket (no owners until the end). */
  songs: Track[];
  matches: BracketMatchView[];
  totalRounds: number;
  /** At the end: the winning song, and who brought every song. */
  champion: number | null;
  owners: string[] | null;
  /**
   * At the end: +1 to a song's owner for every match it won (byes don't count), and everyone
   * best-first, with the champion's owner always first. Hidden until then, because live points
   * would give away whose song won.
   */
  points: Record<string, number> | null;
  ranking: string[] | null;
}

/** Match wins per owner, and the order: the champion's owner first, then points, then join order. */
export function bracketStandings(game: BracketGame): {
  points: Record<string, number>;
  ranking: string[];
} {
  const points: Record<string, number> = Object.fromEntries(game.participants.map((id) => [id, 0]));
  for (const m of game.matches) {
    if (m.b === null || m.winner === null) continue;
    const owner = game.songs[winnerSong(m)]!.ownerId;
    points[owner] = (points[owner] ?? 0) + 1;
  }
  const final = game.phase.kind === 'results' ? game.matches.at(-1) : undefined;
  const championOwner = final ? game.songs[winnerSong(final)]!.ownerId : null;
  // The champion's owner always takes first place; everyone else goes by points.
  const ranking = [...game.participants].sort(
    (x, y) =>
      Number(y === championOwner) - Number(x === championOwner) ||
      (points[y] ?? 0) - (points[x] ?? 0),
  );
  return { points, ranking };
}

export function projectBracket(game: BracketGame, viewerId: string): BracketGameView {
  const over = game.phase.kind === 'results';
  const settings: Omit<BracketSettings, 'seed'> = { ...game.settings };
  delete (settings as Partial<BracketSettings>).seed;
  const entries: Record<string, PlaylistEntryView> = {};
  for (const [id, e] of Object.entries(game.entries)) {
    // Other players' playlist names could give away whose songs are whose.
    const v = entryView(e);
    entries[id] =
      id === viewerId || v.status !== 'ready'
        ? v
        : {
            status: 'ready',
            playlist: { source: v.playlist.source, id: '', name: '', trackCount: 0 },
          };
  }
  const finalMatch = over ? game.matches.at(-1) : undefined;
  return {
    type: 'bracket',
    settings,
    seed: over ? game.seed : null,
    participants: game.participants,
    phase: game.phase,
    entries,
    myPicks: game.picks[viewerId] ?? [],
    pickCounts: Object.fromEntries(
      game.participants.map((id) => [id, game.picks[id]?.length ?? 0]),
    ),
    lockedIn: game.lockedIn,
    songs: game.songs.map((s) => s.track),
    matches: game.matches.map((m, i) => ({
      round: m.round,
      slot: m.slot,
      a: m.a,
      b: m.b,
      winner: m.winner,
      coinFlip: m.coinFlip,
      votedIds: Object.keys(m.votes),
      myVote: m.votes[viewerId] ?? null,
      tally: m.winner !== null && m.b !== null ? tally(m) : null,
      quick: bothHeard(game, i),
    })),
    totalRounds: game.totalRounds,
    champion: finalMatch ? winnerSong(finalMatch) : null,
    owners: over ? game.songs.map((s) => s.ownerId) : null,
    ...(over ? bracketStandings(game) : { points: null, ranking: null }),
  };
}

/** "Final", "Semifinal", "Quarterfinal", else "Round 2" (rounds counted from 0). */
export function roundName(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - 1 - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semifinal';
  if (fromEnd === 2) return 'Quarterfinal';
  return `Round ${round + 1}`;
}
