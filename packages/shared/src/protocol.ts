import { z } from 'zod';
import { GAME_TYPES, PROTOCOL_VERSION } from './constants';
import type { RateGameView } from './games/rate';
import type { WhoGameView } from './games/who';
import type { BracketGameView } from './games/bracket';
import type { FrequencyGameView } from './games/frequency';
import { PLAYER_COLORS, type LobbyErrorCode, type LobbyView } from './lobby';
import { AVATAR_PARTS } from './avatar';

const avatarPart = (n: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(n - 1);
export const AvatarSchema = z.object({
  base: avatarPart(AVATAR_PARTS.base),
  eyes: avatarPart(AVATAR_PARTS.eyes),
  mouth: avatarPart(AVATAR_PARTS.mouth),
  extra: avatarPart(AVATAR_PARTS.extra),
});

/** Hard cap on an incoming WebSocket frame, checked before JSON parsing. */
/** Limit for messages from players; keeps a misbehaving client from flooding a lobby. */
export const MAX_MESSAGE_BYTES = 4096;
/**
 * Limit for messages from the server. Lobby updates grow with every song played (tracks,
 * artwork, ratings), so they need far more room than player messages.
 */
export const MAX_SERVER_MESSAGE_BYTES = 1024 * 1024;

const id = z.string().min(1).max(64);

export const ClientMessage = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('hello'),
    protocol: z.number().int(),
    name: z.string().max(100),
    session: z.object({ playerId: id, token: id }).optional(),
    /** One-time proof that this client created the lobby (from POST /api/lobby). */
    hostClaim: id.optional(),
    /** Preferred color from the device profile; the server picks one if it's missing. */
    color: z.enum(PLAYER_COLORS).optional(),
    /** Avatar from the device profile; the server picks one if it's missing. */
    avatar: AvatarSchema.optional(),
  }),
  z.object({ t: z.literal('setColor'), color: z.enum(PLAYER_COLORS) }),
  z.object({ t: z.literal('setAvatar'), avatar: AvatarSchema }),
  z.object({ t: z.literal('rename'), name: z.string().max(100) }),
  z.object({ t: z.literal('kick'), playerId: id }),
  z.object({ t: z.literal('transferHost'), playerId: id }),
  z.object({ t: z.literal('leave') }),
  z.object({ t: z.literal('ping'), clientTime: z.number() }),
  /**
   * TV mode: watch the lobby without a seat (instead of hello). Needs the key the host sees in the
   * lobby, or `resume` from an earlier `watching` to come back after a drop.
   */
  z.object({
    t: z.literal('watch'),
    protocol: z.number().int(),
    key: z.string().max(16).optional(),
    resume: id.optional(),
  }),
  z.object({
    t: z.literal('updateSettings'),
    gameType: z.enum(GAME_TYPES).optional(),
    rate: z
      .object({
        playlistMode: z.enum(['single', 'turns']),
        pickerMode: z.enum(['host', 'player', 'random']),
        pickerId: id.nullable(),
        songCount: z.number().int(),
        turnsPerPlayer: z.number().int(),
        clipSeconds: z.number().int(),
        scoring: z.enum(['consensus', 'top-ratings']),
        awards: z.boolean(),
        seed: z.string().max(64),
      })
      .partial()
      .optional(),
    who: z
      .object({
        picksPerPlayer: z.number().int(),
        minPlayed: z.number().int(),
        clipSeconds: z.number().int(),
        revealUnplayed: z.boolean(),
        revealAt: z.enum(['song', 'end']),
        seed: z.string().max(64),
      })
      .partial()
      .optional(),
    bracket: z
      .object({
        source: z.enum(['playlist', 'picks']),
        songsPerPlayer: z.number().int(),
        clipSeconds: z.number().int(),
        seed: z.string().max(64),
      })
      .partial()
      .optional(),
    frequency: z
      .object({
        source: z.enum(['judge', 'player', 'random']),
        pickerId: id.nullable(),
        turnsPerPlayer: z.number().int(),
        clipSeconds: z.number().int(),
        seed: z.string().max(64),
      })
      .partial()
      .optional(),
  }),
  z.object({ t: z.literal('startGame') }),
  z.object({ t: z.literal('endGame') }),
  z.object({ t: z.literal('submitPlaylist'), url: z.string().max(500) }),
  z.object({ t: z.literal('rate'), index: z.number().int().min(0), score: z.number().int() }),
  z.object({ t: z.literal('heart'), index: z.number().int().min(0), on: z.boolean() }),
  z.object({ t: z.literal('skip') }),
  /** A Spotify track link or URI (search results send `spotify:track:<id>`). */
  z.object({ t: z.literal('addPick'), url: z.string().max(500) }),
  z.object({ t: z.literal('removePick'), trackId: id }),
  z.object({ t: z.literal('lockIn'), locked: z.boolean() }),
  z.object({ t: z.literal('vote'), index: z.number().int().min(0), guessId: id }),
  z.object({
    t: z.literal('bracketVote'),
    match: z.number().int().min(0),
    side: z.enum(['a', 'b']),
  }),
  z.object({
    t: z.literal('placeSong'),
    round: z.number().int().min(0),
    song: z.number().int().min(0),
    spot: z.number().int().min(0),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

const LobbyViewSchema = z.object({
  code: z.string(),
  you: z.string(),
  hostId: z.string().nullable(),
  gameType: z.enum(GAME_TYPES),
  rateSettings: z.object({
    playlistMode: z.enum(['single', 'turns']),
    pickerMode: z.enum(['host', 'player', 'random']),
    pickerId: z.string().nullable(),
    songCount: z.number(),
    turnsPerPlayer: z.number(),
    clipSeconds: z.number(),
    scoring: z.enum(['consensus', 'top-ratings']),
    awards: z.boolean(),
    seed: z.string(),
  }),
  whoSettings: z.object({
    picksPerPlayer: z.number(),
    minPlayed: z.number(),
    clipSeconds: z.number(),
    revealUnplayed: z.boolean(),
    revealAt: z.enum(['song', 'end']),
    seed: z.string(),
  }),
  bracketSettings: z.object({
    source: z.enum(['playlist', 'picks']),
    songsPerPlayer: z.number(),
    clipSeconds: z.number(),
    seed: z.string(),
  }),
  frequencySettings: z.object({
    source: z.enum(['judge', 'player', 'random']),
    pickerId: z.string().nullable(),
    turnsPerPlayer: z.number(),
    clipSeconds: z.number(),
    seed: z.string(),
  }),
  // The game view is large and produced only by our own server: check the shape loosely.
  game: z
    .custom<RateGameView | WhoGameView | BracketGameView | FrequencyGameView>(
      (v) => typeof v === 'object',
    )
    .nullable(),
  tvOn: z.boolean(),
  tvKey: z.string().nullable(),
  players: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      color: z.enum(PLAYER_COLORS),
      avatar: AvatarSchema,
      connected: z.boolean(),
      isHost: z.boolean(),
    }),
  ),
}) satisfies z.ZodType<LobbyView>;

export const ServerMessage = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('welcome'),
    protocol: z.literal(PROTOCOL_VERSION),
    playerId: id,
    sessionToken: id,
    lobby: LobbyViewSchema,
  }),
  /** Reply to watch: the lobby as everyone can see it. */
  z.object({
    t: z.literal('watching'),
    protocol: z.literal(PROTOCOL_VERSION),
    resume: id,
    lobby: LobbyViewSchema,
  }),
  z.object({ t: z.literal('lobby'), lobby: LobbyViewSchema }),
  z.object({ t: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({ t: z.literal('pong'), clientTime: z.number(), serverTime: z.number() }),
  z.object({ t: z.literal('kicked') }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export type ProtocolErrorCode =
  | LobbyErrorCode
  | 'bad_message'
  | 'protocol_mismatch'
  | 'not_joined'
  | 'no_such_lobby'
  | 'rate_limited'
  | 'tv_denied';

export type ParseResult<T> = { ok: true; message: T } | { ok: false; error: string };

function parseWith<T>(schema: z.ZodType<T>, raw: string, maxLength: number): ParseResult<T> {
  if (raw.length > maxLength) return { ok: false, error: 'Message too large.' };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Message is not valid JSON.' };
  }
  const result = schema.safeParse(data);
  return result.success
    ? { ok: true, message: result.data }
    : { ok: false, error: 'Message does not match the protocol.' };
}

export const parseClientMessage = (raw: string) => parseWith(ClientMessage, raw, MAX_MESSAGE_BYTES);
export const parseServerMessage = (raw: string) =>
  parseWith(ServerMessage, raw, MAX_SERVER_MESSAGE_BYTES);
