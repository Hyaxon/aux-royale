import { GAME_TYPES, type GameType } from './constants';

export const MAX_PLAYERS = 12;
export const NAME_MAX_LENGTH = 20;
/** How long a disconnected host keeps the crown before it passes on. */
export const HOST_GRACE_MS = 30_000;
/** How long a disconnected player's seat is held before they are removed. */
export const SEAT_TIMEOUT_MS = 10 * 60_000;

export interface Player {
  id: string;
  name: string;
  /** Secret used to resume this player's seat after a disconnect. Never sent to other clients. */
  sessionToken: string;
  connected: boolean;
  joinedAt: number;
  /** When the player last went offline; undefined while connected. */
  disconnectedAt?: number;
}

export interface LobbyState {
  code: string;
  createdAt: number;
  hostId: string | null;
  /** Join order is significant: it decides host succession. */
  players: Player[];
  gameType: GameType;
}

export type LobbyAction =
  | { type: 'join'; playerId: string; sessionToken: string; name: string }
  | { type: 'reconnect'; playerId: string }
  | { type: 'disconnect'; playerId: string }
  | { type: 'leave'; playerId: string }
  | { type: 'rename'; playerId: string; name: string }
  | { type: 'kick'; by: string; target: string }
  | { type: 'transferHost'; by: string; target: string }
  /** Server-only: the lobby's creator proved it with their host claim. */
  | { type: 'claimHost'; playerId: string }
  /** Time passed: apply host hand-off and seat expiry deadlines. */
  | { type: 'tick' };

export type LobbyErrorCode =
  'lobby_full' | 'invalid_name' | 'name_taken' | 'not_host' | 'no_such_player' | 'invalid_target';

export interface LobbyError {
  code: LobbyErrorCode;
  message: string;
}

export type LobbyResult = { ok: true; state: LobbyState } | { ok: false; error: LobbyError };

/** Context injected by the host environment so the reducer stays pure. */
export interface ReducerContext {
  now: number;
}

/** What one particular player is allowed to see. */
export interface LobbyView {
  code: string;
  you: string;
  hostId: string | null;
  gameType: GameType;
  players: { id: string; name: string; connected: boolean; isHost: boolean }[];
}

export function createLobby(code: string, ctx: ReducerContext): LobbyState {
  return { code, createdAt: ctx.now, hostId: null, players: [], gameType: GAME_TYPES[0] };
}

/** Trim and collapse whitespace. Returns null if the name is unusable. */
export function normalizeName(raw: string): string | null {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (name.length === 0 || name.length > NAME_MAX_LENGTH) return null;
  return name;
}

const fail = (code: LobbyErrorCode, message: string): LobbyResult => ({
  ok: false,
  error: { code, message },
});
const ok = (state: LobbyState): LobbyResult => ({ ok: true, state });

function findPlayer(state: LobbyState, id: string): Player | undefined {
  return state.players.find((p) => p.id === id);
}

function validateName(state: LobbyState, raw: string, selfId?: string): string | LobbyResult {
  const name = normalizeName(raw);
  if (!name) return fail('invalid_name', `Names must be 1-${NAME_MAX_LENGTH} characters.`);
  const taken = state.players.some(
    (p) => p.id !== selfId && p.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) return fail('name_taken', `Someone here is already called "${name}".`);
  return name;
}

/** Earliest-joined connected player, else earliest-joined player, else null. */
export function nextHost(players: Player[], excludeId?: string): string | null {
  const candidates = players.filter((p) => p.id !== excludeId);
  return (candidates.find((p) => p.connected) ?? candidates[0])?.id ?? null;
}

function removePlayer(state: LobbyState, id: string): LobbyState {
  const players = state.players.filter((p) => p.id !== id);
  const hostId = state.hostId === id ? nextHost(players) : state.hostId;
  return { ...state, players, hostId };
}

function updatePlayer(state: LobbyState, id: string, patch: Partial<Player>): LobbyState {
  return {
    ...state,
    players: state.players.map((p) => (p.id === id ? { ...p, ...patch } : p)),
  };
}

export function reduceLobby(
  state: LobbyState,
  action: LobbyAction,
  ctx: ReducerContext,
): LobbyResult {
  switch (action.type) {
    case 'join': {
      if (state.players.length >= MAX_PLAYERS) {
        return fail('lobby_full', `This lobby is full (${MAX_PLAYERS} players).`);
      }
      const name = validateName(state, action.name);
      if (typeof name !== 'string') return name;
      const player: Player = {
        id: action.playerId,
        name,
        sessionToken: action.sessionToken,
        connected: true,
        joinedAt: ctx.now,
      };
      return ok({
        ...state,
        players: [...state.players, player],
        hostId: state.hostId ?? player.id,
      });
    }

    case 'reconnect': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok(
        updatePlayer(state, action.playerId, { connected: true, disconnectedAt: undefined }),
      );
    }

    case 'disconnect': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok(
        updatePlayer(state, action.playerId, { connected: false, disconnectedAt: ctx.now }),
      );
    }

    case 'leave': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok(removePlayer(state, action.playerId));
    }

    case 'rename': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      const name = validateName(state, action.name, action.playerId);
      if (typeof name !== 'string') return name;
      return ok(updatePlayer(state, action.playerId, { name }));
    }

    case 'kick':
    case 'transferHost': {
      if (state.hostId !== action.by) return fail('not_host', 'Only the host can do that.');
      if (action.target === action.by) return fail('invalid_target', 'You cannot target yourself.');
      if (!findPlayer(state, action.target)) return fail('no_such_player', 'Unknown player.');
      return ok(
        action.type === 'kick'
          ? removePlayer(state, action.target)
          : { ...state, hostId: action.target },
      );
    }

    case 'claimHost': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok({ ...state, hostId: action.playerId });
    }

    case 'tick':
      return ok(applyDeadlines(state, ctx.now));
  }
}

function applyDeadlines(state: LobbyState, now: number): LobbyState {
  let s = state;
  for (const p of state.players) {
    if (
      !p.connected &&
      p.disconnectedAt !== undefined &&
      now - p.disconnectedAt >= SEAT_TIMEOUT_MS
    ) {
      s = removePlayer(s, p.id);
    }
  }
  const host = s.players.find((p) => p.id === s.hostId);
  if (host && !host.connected && now - (host.disconnectedAt ?? now) >= HOST_GRACE_MS) {
    const successor = s.players.find((p) => p.connected && p.id !== host.id);
    if (successor) s = { ...s, hostId: successor.id };
  }
  return s;
}

/**
 * The next time a `tick` would change something, or null if nothing is pending.
 * The server schedules an alarm for this moment.
 */
export function nextDeadline(state: LobbyState): number | null {
  const times: number[] = [];
  for (const p of state.players) {
    if (p.connected || p.disconnectedAt === undefined) continue;
    times.push(p.disconnectedAt + SEAT_TIMEOUT_MS);
    const someoneElseOnline = state.players.some((o) => o.connected && o.id !== p.id);
    if (p.id === state.hostId && someoneElseOnline) times.push(p.disconnectedAt + HOST_GRACE_MS);
  }
  return times.length ? Math.min(...times) : null;
}

/** Per-player view: strips secrets such as session tokens. */
export function projectLobby(state: LobbyState, viewerId: string): LobbyView {
  return {
    code: state.code,
    you: viewerId,
    hostId: state.hostId,
    gameType: state.gameType,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      isHost: p.id === state.hostId,
    })),
  };
}
