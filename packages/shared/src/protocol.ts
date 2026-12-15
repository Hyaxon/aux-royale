import { z } from 'zod';
import { GAME_TYPES, PROTOCOL_VERSION } from './constants';
import type { LobbyErrorCode, LobbyView } from './lobby';

/** Hard cap on an incoming WebSocket frame, checked before JSON parsing. */
export const MAX_MESSAGE_BYTES = 4096;

const id = z.string().min(1).max(64);

export const ClientMessage = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('hello'),
    protocol: z.number().int(),
    name: z.string().max(100),
    session: z.object({ playerId: id, token: id }).optional(),
    /** One-time proof that this client created the lobby (from POST /api/lobby). */
    hostClaim: id.optional(),
  }),
  z.object({ t: z.literal('rename'), name: z.string().max(100) }),
  z.object({ t: z.literal('kick'), playerId: id }),
  z.object({ t: z.literal('transferHost'), playerId: id }),
  z.object({ t: z.literal('leave') }),
  z.object({ t: z.literal('ping'), clientTime: z.number() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

const LobbyViewSchema = z.object({
  code: z.string(),
  you: z.string(),
  hostId: z.string().nullable(),
  gameType: z.enum(GAME_TYPES),
  players: z.array(
    z.object({ id: z.string(), name: z.string(), connected: z.boolean(), isHost: z.boolean() }),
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
  z.object({ t: z.literal('lobby'), lobby: LobbyViewSchema }),
  z.object({ t: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({ t: z.literal('pong'), clientTime: z.number(), serverTime: z.number() }),
  z.object({ t: z.literal('kicked') }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export type ProtocolErrorCode =
  LobbyErrorCode | 'bad_message' | 'protocol_mismatch' | 'not_joined' | 'no_such_lobby';

export type ParseResult<T> = { ok: true; message: T } | { ok: false; error: string };

function parseWith<T>(schema: z.ZodType<T>, raw: string): ParseResult<T> {
  if (raw.length > MAX_MESSAGE_BYTES) return { ok: false, error: 'Message too large.' };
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

export const parseClientMessage = (raw: string) => parseWith(ClientMessage, raw);
export const parseServerMessage = (raw: string) => parseWith(ServerMessage, raw);
