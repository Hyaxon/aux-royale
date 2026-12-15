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
/** Placeholder non-hosts see instead of a custom seed. */
export const HIDDEN_SEED = '••••••';
export const NAME_MAX_LENGTH = 20;
/** How long a disconnected host keeps the crown before it passes on. */
export const HOST_GRACE_MS = 30_000;
/** How long a disconnected player's seat is held before they are removed. */
export const SEAT_TIMEOUT_MS = 10 * 60_000;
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
  /** Secret used to resume this player's seat after a disconnect. Never sent to other clients. */
  sessionToken: string;
  connected: boolean;
  joinedAt: number;
  /** When the player last went offline; undefined while connected. */
  disconnectedAt?: number;
  /** Their Spotify player only gets previews (not logged in, or the browser hides the login). */
  previewOnly?: boolean;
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
  /** The game in progress (or finished, showing results); null in the lobby. */
  game: RateGame | WhoGame | null;
}

export type LobbyAction =
  | { type: 'join'; playerId: string; sessionToken: string; name: string; color?: PlayerColor }
  | { type: 'reconnect'; playerId: string }
  | { type: 'disconnect'; playerId: string }
  | { type: 'leave'; playerId: string }
  | { type: 'rename'; playerId: string; name: string }
  | { type: 'setColor'; playerId: string; color: PlayerColor }
  | { type: 'setAudio'; playerId: string; previewOnly: boolean }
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
    }
  /** `generatedSeed` comes from the server's CSPRNG; used if the host didn't set a seed. */
  | { type: 'startGame'; by: string; generatedSeed: string }
  /** Host: abandon the game or leave the results screen. */
  | { type: 'endGame'; by: string }
  | RateAction
  | WhoAction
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
export interface LobbyView {
  code: string;
  you: string;
  hostId: string | null;
  gameType: GameType;
  rateSettings: RateSettings;
  whoSettings: WhoSettings;
  game: RateGameView | WhoGameView | null;
  players: {
    id: string;
    name: string;
    color: PlayerColor;
    connected: boolean;
    isHost: boolean;
    previewOnly: boolean;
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
  const result = reduce(state, action, ctx);
  if (!result.ok) return result;
  const next = capToPreviews(result.state);
  if (action.type === 'tick') return { ok: true, state: next };
  return { ok: true, state: { ...next, lastActiveAt: ctx.now } };
}

/** Spotify's preview clip length. Rounds never outlast it while someone can only hear previews. */
export const PREVIEW_CAP_MS = 30_000;

/** Whether any connected player in the lobby is stuck on Spotify previews. */
export const anyonePreviewOnly = (state: LobbyState) =>
  state.players.some((p) => p.connected && p.previewOnly);

/**
 * While anyone connected only gets previews, cut the playing round to the preview's length, so
 * nobody sits through silence once their clip runs out. Applies to the round in progress too.
 */
function capToPreviews(state: LobbyState): LobbyState {
  const phase = state.game?.phase;
  if (!state.game || phase?.kind !== 'playing' || !anyonePreviewOnly(state)) return state;
  const cap = phase.startsAt + PREVIEW_CAP_MS;
  if (phase.endsAt <= cap) return state;
  return { ...state, game: { ...state.game, phase: { ...phase, endsAt: cap } } } as LobbyState;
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

    case 'setAudio': {
      if (!findPlayer(state, action.playerId)) return fail('no_such_player', 'Unknown player.');
      return ok(updatePlayer(state, action.playerId, { previewOnly: action.previewOnly }));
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
      });
    }

    case 'startGame': {
      if (state.hostId !== action.by) return fail('not_host', 'Only the host can start the game.');
      if (state.game && state.game.phase.kind !== 'results') {
        return fail('game_error', 'A game is already running.');
      }
      const presentIds = state.players.map((p) => p.id);
      const started =
        state.gameType === 'who-picked'
          ? startWhoGame(state.whoSettings, { presentIds, generatedSeed: action.generatedSeed })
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
    case 'rate':
    case 'heart': {
      if (state.game?.type !== 'rate-playlist') return fail('game_error', 'No game is running.');
      const result = reduceRate(state.game, action, rateContext(state, ctx.now));
      if (!result.ok) return fail('game_error', result.message);
      return ok({ ...state, game: result.game });
    }

    case 'addPick':
    case 'removePick':
    case 'lockIn':
    case 'vote': {
      if (state.game?.type !== 'who-picked') return fail('game_error', 'No game is running.');
      const result = reduceWho(state.game, action, rateContext(state, ctx.now));
      if (!result.ok) return fail('game_error', result.message);
      return ok({ ...state, game: result.game });
    }

    case 'skip': {
      if (!state.game) return fail('game_error', 'No game is running.');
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
      const game = s.game.type === 'who-picked' ? tickWho(s.game, gctx) : tickRate(s.game, gctx);
      return ok({ ...s, game });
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
    const t = state.game.type === 'who-picked' ? whoDeadline(state.game) : rateDeadline(state.game);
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
export function projectLobby(state: LobbyState, viewerId: string): LobbyView {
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
    game: !state.game
      ? null
      : state.game.type === 'who-picked'
        ? projectWho(state.game, viewerId)
        : projectRate(state.game, viewerId),
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      connected: p.connected,
      isHost: p.id === state.hostId,
      previewOnly: !!p.previewOnly,
    })),
  };
}
