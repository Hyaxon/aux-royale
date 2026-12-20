import { defaultAvatar, isAvatar, type Avatar } from './avatar';
import { GAME_TYPES, type GameType } from './constants';
import {
  DEFAULT_RATE_SETTINGS,
  mergeRateSettings,
  projectRate,
  rateDeadline,
  reduceRate,
  startRateGame,
  tickRate,
  type RateAction,
  type RateContext,
  type RateGame,
  type RateGameView,
  type RateSettings,
} from './games/rate';
import {
  bracketDeadline,
  DEFAULT_BRACKET_SETTINGS,
  mergeBracketSettings,
  projectBracket,
  reduceBracket,
  startBracketGame,
  tickBracket,
  type BracketAction,
  type BracketGame,
  type BracketGameView,
  type BracketSettings,
} from './games/bracket';
import {
  DEFAULT_FREQUENCY_SETTINGS,
  frequencyDeadline,
  mergeFrequencySettings,
  projectFrequency,
  reduceFrequency,
  startFrequencyGame,
  tickFrequency,
  type FrequencyAction,
  type FrequencyGame,
  type FrequencyGameView,
  type FrequencySettings,
} from './games/frequency';
import { isNameAllowed, NAME_NOT_ALLOWED } from './nameFilter';
import {
  DEFAULT_WHO_SETTINGS,
  mergeWhoSettings,
  projectWho,
  reduceWho,
  startWhoGame,
  tickWho,
  whoDeadline,
  type WhoAction,
  type WhoGame,
  type WhoGameView,
  type WhoSettings,
} from './games/who';

export const MAX_PLAYERS = 12;
/**
 * The viewer id for TV mode: a screen that watches without a seat. It's never a player, so
 * projecting the lobby for it gives exactly what everyone can see (no picks, no unrevealed votes).
 */
export const SPECTATOR_ID = 'spectator';
/** TV mode screens allowed per lobby. */
export const MAX_SPECTATORS = 4;
/** Placeholder non-hosts see instead of a custom seed. */
export const HIDDEN_SEED = '••••••';
export const NAME_MAX_LENGTH = 20;
/** How long a disconnected player's seat is held before they are removed. */
export const SEAT_TIMEOUT_MS = 10_000;
/** How long a disconnected host keeps the crown before it passes on (same as the seat today). */
export const HOST_GRACE_MS = SEAT_TIMEOUT_MS;
/** A lobby nobody is connected to is deleted after this long without activity. */
export const LOBBY_IDLE_MS = 15 * 60_000;

/** Player colors, in the order they're handed out. Names, not hex: the client picks the shade. */
export const PLAYER_COLORS = [
  'green',
  'blue',
  'orange',
  'pink',
  'purple',
  'yellow',
  'teal',
  'red',
] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];
export const isPlayerColor = (c: unknown): c is PlayerColor =>
  (PLAYER_COLORS as readonly unknown[]).includes(c);

/** The first color nobody is using yet (colors repeat once they've all been taken). */
export function freeColor(players: { color: PlayerColor }[]): PlayerColor {
  return (
    PLAYER_COLORS.find((c) => !players.some((p) => p.color === c)) ??
    PLAYER_COLORS[players.length % PLAYER_COLORS.length]!
  );
}

export interface Player {
  id: string;
  name: string;
  /** Shown next to the name for everyone. Players may share a color. */
  color: PlayerColor;
  /** Built from preset parts; the body takes `color`. */
  avatar: Avatar;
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
  /** Time of the last player action (joins, leaves, ratings…); ticks don't count. */
  lastActiveAt: number;
  hostId: string | null;
  /** Join order is significant: it decides host succession. */
  players: Player[];
  gameType: GameType;
  rateSettings: RateSettings;
  whoSettings: WhoSettings;
  bracketSettings: BracketSettings;
  frequencySettings: FrequencySettings;
  /** The game in progress (or finished, showing results); null in the lobby. */
  game: RateGame | WhoGame | BracketGame | FrequencyGame | null;
}

export type LobbyAction =
  | {
      type: 'join';
      playerId: string;
      sessionToken: string;
      name: string;
      color?: PlayerColor;
      avatar?: Avatar;
    }
  | { type: 'reconnect'; playerId: string }
  | { type: 'disconnect'; playerId: string }
  | { type: 'leave'; playerId: string }
  | { type: 'rename'; playerId: string; name: string }
  | { type: 'setColor'; playerId: string; color: PlayerColor }
  | { type: 'setAvatar'; playerId: string; avatar: Avatar }
  | { type: 'kick'; by: string; target: string }
  | { type: 'transferHost'; by: string; target: string }
  /** Server-only: the lobby's creator proved it with their host claim. */
  | { type: 'claimHost'; playerId: string }
  | {
      type: 'updateSettings';
      by: string;
      gameType?: GameType;
      rate?: Partial<RateSettings>;
      who?: Partial<WhoSettings>;
      bracket?: Partial<BracketSettings>;
      frequency?: Partial<FrequencySettings>;
    }
  /** `generatedSeed` comes from the server's CSPRNG; used if the host didn't set a seed. */
  | { type: 'startGame'; by: string; generatedSeed: string }
  /** Host: abandon the game or leave the results screen. */
  | { type: 'endGame'; by: string }
  | RateAction
  | WhoAction
  | BracketAction
  | FrequencyAction
  /** Time passed: apply host hand-off, seat expiry and game deadlines. */
  | { type: 'tick' };

export type LobbyErrorCode =
  | 'lobby_full'
  | 'invalid_name'
  | 'name_taken'
  | 'not_host'
  | 'no_such_player'
  | 'invalid_target'
  | 'game_error';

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
/** What the server knows about TVs: not part of the lobby's own state. */
export interface TvInfo {
  on: boolean;
  key: string | null;
}

export interface LobbyView {
  code: string;
  you: string;
  hostId: string | null;
  gameType: GameType;
  rateSettings: RateSettings;
  whoSettings: WhoSettings;
  bracketSettings: BracketSettings;
  frequencySettings: FrequencySettings;
  game: RateGameView | WhoGameView | BracketGameView | FrequencyGameView | null;
  /** A TV is showing this lobby: it plays the music, so players' devices become controllers. */
  tvOn: boolean;
  /** Starts TV mode. Only the host gets it, and only in the lobby. */
  tvKey: string | null;
  players: {
    id: string;
    name: string;
    color: PlayerColor;
    avatar: Avatar;
    connected: boolean;
    isHost: boolean;
  }[];
}

export function createLobby(code: string, ctx: ReducerContext): LobbyState {
  return {
    code,
    createdAt: ctx.now,
    lastActiveAt: ctx.now,
    hostId: null,
    players: [],
    gameType: GAME_TYPES[0],
    rateSettings: DEFAULT_RATE_SETTINGS,
    whoSettings: DEFAULT_WHO_SETTINGS,
    bracketSettings: DEFAULT_BRACKET_SETTINGS,
    frequencySettings: DEFAULT_FREQUENCY_SETTINGS,
    game: null,
  };
}

/** Trim and collapse whitespace. Returns null if the name is unusable. */
/**
 * Tidy a nickname: Unicode-normalized, no control or invisible formatting characters (zero-width
 * spaces, right-to-left overrides), no towers of stacked accents, single spaces. Length counts
 * characters as people see them, not UTF-16 units, so emoji don't eat the budget twice.
 */
export function normalizeName(raw: string): string | null {
  const name = raw
    .normalize('NFC')
    .replace(/(?!\u200d)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '') // keep the joiner inside emoji
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const length = [...name].length;
  if (length === 0 || length > NAME_MAX_LENGTH) return null;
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

/** Why a name can't be used (empty, too long, not allowed), or null when it's fine. */
export function nameProblem(raw: string): string | null {
  const name = normalizeName(raw);
  if (!name) return `Pick a name (up to ${NAME_MAX_LENGTH} characters).`;
  return isNameAllowed(name) ? null : NAME_NOT_ALLOWED;
}

function validateName(state: LobbyState, raw: string, selfId?: string): string | LobbyResult {
  const name = normalizeName(raw);
  if (!name) return fail('invalid_name', `Names must be 1-${NAME_MAX_LENGTH} characters.`);
  if (!isNameAllowed(name)) return fail('invalid_name', NAME_NOT_ALLOWED);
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
  const result = reduce(state, action, ctx);
  if (!result.ok || action.type === 'tick') return result;
  return { ok: true, state: { ...result.state, lastActiveAt: ctx.now } };
}

/**
 * Whether the lobby should be deleted: nobody connected and nothing has happened for
 * `LOBBY_IDLE_MS`. The server checks this on its alarm.
 */
export function isLobbyIdle(state: LobbyState, now: number): boolean {
  return !state.players.some((p) => p.connected) && now - state.lastActiveAt >= LOBBY_IDLE_MS;
}

function reduce(state: LobbyState, action: LobbyAction, ctx: ReducerContext): LobbyResult {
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
        color: action.color ?? freeColor(state.players),
        avatar:
          action.avatar && isAvatar(action.avatar)
            ? action.avatar
            : defaultAvatar(state.players.length),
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

    case 'setColor': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok(updatePlayer(state, action.playerId, { color: action.color }));
    }

    case 'setAvatar': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      if (!isAvatar(action.avatar)) return fail('invalid_target', 'That avatar isn’t available.');
      return ok(updatePlayer(state, action.playerId, { avatar: action.avatar }));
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

    case 'updateSettings': {
      if (state.hostId !== action.by) return fail('not_host', 'Only the host can change settings.');
      if (state.game && state.game.phase.kind !== 'results') {
        return fail('game_error', 'Settings are locked while a game is running.');
      }
      return ok({
        ...state,
        gameType: action.gameType ?? state.gameType,
        rateSettings: action.rate
          ? mergeRateSettings(state.rateSettings, action.rate)
          : state.rateSettings,
        whoSettings: action.who
          ? mergeWhoSettings(state.whoSettings, action.who)
          : state.whoSettings,
        bracketSettings: action.bracket
          ? mergeBracketSettings(state.bracketSettings, action.bracket)
          : state.bracketSettings,
        frequencySettings: action.frequency
          ? mergeFrequencySettings(state.frequencySettings, action.frequency)
          : state.frequencySettings,
      });
    }

    case 'startGame': {
      if (state.hostId !== action.by) return fail('not_host', 'Only the host can start the game.');
      if (state.game && state.game.phase.kind !== 'results') {
        return fail('game_error', 'A game is already running.');
      }
      const presentIds = state.players.map((p) => p.id);
      const started =
        state.gameType === 'bracket'
          ? startBracketGame(state.bracketSettings, {
              presentIds,
              generatedSeed: action.generatedSeed,
            })
          : state.gameType === 'who-picked'
            ? startWhoGame(state.whoSettings, { presentIds, generatedSeed: action.generatedSeed })
            : state.gameType === 'same-frequency'
              ? startFrequencyGame(state.frequencySettings, {
                  presentIds,
                  generatedSeed: action.generatedSeed,
                })
              : startRateGame(state.rateSettings, {
                  hostId: action.by,
                  presentIds,
                  generatedSeed: action.generatedSeed,
                });
      if (!started.ok) return fail('game_error', started.message);
      return ok({ ...state, game: started.game });
    }

    case 'endGame': {
      if (state.hostId !== action.by) return fail('not_host', 'Only the host can end the game.');
      return ok({ ...state, game: null });
    }

    case 'submitPlaylist':
    case 'playlistLoaded':
    case 'playlistFailed':
    case 'playlistProgress':
    case 'rate':
    case 'heart': {
      // Playlist actions also serve Battle of the Bangers' playlist mode.
      if (state.game?.type === 'bracket' && action.type !== 'rate' && action.type !== 'heart') {
        return applyBracket(state, action, ctx.now);
      }
      // ...and Same Frequency.
      if (
        state.game?.type === 'same-frequency' &&
        action.type !== 'rate' &&
        action.type !== 'heart'
      ) {
        return applyFrequency(state, action, ctx.now);
      }
      if (state.game?.type !== 'rate-playlist') return fail('game_error', 'No game is running.');
      const result = reduceRate(state.game, action, rateContext(state, ctx.now));
      if (!result.ok) return fail('game_error', result.message);
      return ok({ ...state, game: result.game });
    }

    case 'addPick':
    case 'removePick':
    case 'lockIn':
    case 'vote': {
      // Picking also serves Battle of the Bangers' pick-songs mode.
      if (state.game?.type === 'bracket' && action.type !== 'vote') {
        return applyBracket(state, action, ctx.now);
      }
      if (state.game?.type !== 'who-picked') return fail('game_error', 'No game is running.');
      const result = reduceWho(state.game, action, rateContext(state, ctx.now));
      if (!result.ok) return fail('game_error', result.message);
      return ok({ ...state, game: result.game });
    }

    case 'bracketVote':
      return applyBracket(state, action, ctx.now);

    case 'placeSong':
      return applyFrequency(state, action, ctx.now);

    case 'skip': {
      if (!state.game) return fail('game_error', 'No game is running.');
      if (state.game.type === 'same-frequency') return applyFrequency(state, action, ctx.now);
      if (state.game.type === 'bracket') return applyBracket(state, action, ctx.now);
      const gctx = rateContext(state, ctx.now);
      const result =
        state.game.type === 'who-picked'
          ? reduceWho(state.game, action, gctx)
          : reduceRate(state.game, action, gctx);
      if (!result.ok) return fail('game_error', result.message);
      return ok({ ...state, game: result.game });
    }

    case 'tick': {
      const s = applyDeadlines(state, ctx.now);
      if (!s.game) return ok(s);
      const gctx = rateContext(s, ctx.now);
      const game =
        s.game.type === 'bracket'
          ? tickBracket(s.game, gctx)
          : s.game.type === 'who-picked'
            ? tickWho(s.game, gctx)
            : s.game.type === 'same-frequency'
              ? tickFrequency(s.game, gctx)
              : tickRate(s.game, gctx);
      return ok({ ...s, game });
    }
    default: {
      const unhandled: never = action;
      return unhandled;
    }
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
/** Route an action to the running Battle of the Bangers game. */
function applyBracket(state: LobbyState, action: BracketAction, now: number): LobbyResult {
  if (state.game?.type !== 'bracket') return fail('game_error', 'No game is running.');
  const result = reduceBracket(state.game, action, rateContext(state, now));
  if (!result.ok) return fail('game_error', result.message);
  return ok({ ...state, game: result.game });
}

/** Route an action to the running Same Frequency game. */
function applyFrequency(state: LobbyState, action: FrequencyAction, now: number): LobbyResult {
  if (state.game?.type !== 'same-frequency') return fail('game_error', 'No game is running.');
  const result = reduceFrequency(state.game, action, rateContext(state, now));
  if (!result.ok) return fail('game_error', result.message);
  return ok({ ...state, game: result.game });
}

function rateContext(state: LobbyState, now: number): RateContext {
  return {
    now,
    hostId: state.hostId,
    presentIds: state.players.map((p) => p.id),
    connectedIds: state.players.filter((p) => p.connected).map((p) => p.id),
  };
}

export function nextDeadline(state: LobbyState): number | null {
  const times: number[] = [];
  if (!state.players.some((p) => p.connected)) times.push(state.lastActiveAt + LOBBY_IDLE_MS);
  if (state.game) {
    const t =
      state.game.type === 'bracket'
        ? bracketDeadline(state.game)
        : state.game.type === 'who-picked'
          ? whoDeadline(state.game)
          : state.game.type === 'same-frequency'
            ? frequencyDeadline(state.game)
            : rateDeadline(state.game);
    if (t !== null) times.push(t);
  }
  for (const p of state.players) {
    if (p.connected || p.disconnectedAt === undefined) continue;
    times.push(p.disconnectedAt + SEAT_TIMEOUT_MS);
    const someoneElseOnline = state.players.some((o) => o.connected && o.id !== p.id);
    if (p.id === state.hostId && someoneElseOnline) times.push(p.disconnectedAt + HOST_GRACE_MS);
  }
  return times.length ? Math.min(...times) : null;
}

/** Per-player view: strips secrets such as session tokens. */
export function projectLobby(
  state: LobbyState,
  viewerId: string,
  tv: TvInfo = { on: false, key: null },
): LobbyView {
  return {
    code: state.code,
    you: viewerId,
    hostId: state.hostId,
    gameType: state.gameType,
    // Only the host sees a custom seed before the game: anyone else could precompute the draw.
    rateSettings:
      viewerId === state.hostId || !state.rateSettings.seed
        ? state.rateSettings
        : { ...state.rateSettings, seed: HIDDEN_SEED },
    whoSettings:
      viewerId === state.hostId || !state.whoSettings.seed
        ? state.whoSettings
        : { ...state.whoSettings, seed: HIDDEN_SEED },
    bracketSettings:
      viewerId === state.hostId || !state.bracketSettings.seed
        ? state.bracketSettings
        : { ...state.bracketSettings, seed: HIDDEN_SEED },
    frequencySettings:
      viewerId === state.hostId || !state.frequencySettings.seed
        ? state.frequencySettings
        : { ...state.frequencySettings, seed: HIDDEN_SEED },
    game: !state.game
      ? null
      : state.game.type === 'bracket'
        ? projectBracket(state.game, viewerId)
        : state.game.type === 'who-picked'
          ? projectWho(state.game, viewerId)
          : state.game.type === 'same-frequency'
            ? projectFrequency(state.game, viewerId)
            : projectRate(state.game, viewerId),
    tvOn: tv.on,
    tvKey: viewerId === state.hostId && !state.game ? tv.key : null,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      avatar: p.avatar,
      connected: p.connected,
      isHost: p.id === state.hostId,
    })),
  };
}
