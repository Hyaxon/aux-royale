import { DurableObject } from 'cloudflare:workers';
import {
  createLobby,
  defaultAvatar,
  freeColor,
  friendsSongsToDraw,
  isAvatar,
  isPlayerColor,
  isLobbyIdle,
  MAX_SPECTATORS,
  nextDeadline,
  normalizeClipSeconds,
  parseClientMessage,
  parseMusicLink,
  projectLobby,
  PROTOCOL_VERSION,
  reduceLobby,
  seedFromBytes,
  SPECTATOR_ID,
  songsToDraw,
  type ClientMessage,
  type LobbyAction,
  type LobbyState,
  type ProtocolErrorCode,
  type ServerMessage,
  type TvInfo,
} from '@aux-royale/shared';
import { generateLobbyCode } from './codes';
import { loadPlaylist } from './music/playlistRoute';
import { loadTrack } from './music/trackRoutes';
import {
  firstStepSearches,
  isDone,
  jobPlaylist,
  runMatchStep,
  SEARCHES_PER_STEP,
  startMatchJob,
  stepSize,
  type MatchJob,
} from './music/youtubeMatch';
import { TokenBucket } from './rateLimit';

/** Survives hibernation via serializeAttachment. */
interface Attachment {
  playerId?: string;
  /** TV mode: watches without a seat. */
  spectator?: boolean;
}

const CLOSE = {
  NO_LOBBY: 4404,
  PROTOCOL: 4400,
  KICKED: 4001,
  REPLACED: 4002,
  TV_DENIED: 4403,
} as const;
const STORAGE_KEY = 'lobby';
/** Per-socket message limits: plenty for tapping ratings, not enough to flood a lobby. */
const MESSAGE_BURST = 20;
const MESSAGES_PER_SECOND = 10;
/** Messages that make the server call Spotify get a tighter budget. */
const LOOKUP_BURST = 4;
const LOOKUPS_PER_SECOND = 0.5;
const CLAIM_KEY = 'hostClaim';
/** YouTube playlists still being matched to Spotify, by player. */
const JOBS_KEY = 'youtubeJobs';
const TV_KEY = 'tv';
/** TVs remembered so they can come back after a drop. */
const TV_PASSES_KEPT = MAX_SPECTATORS * 2;
/** Pause between matching steps, so a lobby never spins. */
const STEP_DELAY_MS = 300;
/** The creator must connect within this window for their host claim to count. */
const HOST_CLAIM_TTL_MS = 10 * 60_000;

/** Who may show this lobby on a TV. */
interface TvAccess {
  /** Shown to the host only. Changes when the host does. */
  key: string;
  hostId: string | null;
  /** Passes of TVs that were let in. */
  passes: string[];
}

const newTvAccess = (hostId: string | null): TvAccess => ({
  key: generateLobbyCode(),
  hostId,
  passes: [],
});

interface HostClaim {
  token: string;
  expiresAt: number;
}

/**
 * One Durable Object per lobby code: the single authority for that lobby's state.
 * Uses the WebSocket Hibernation API so idle lobbies are evicted from memory and cost nothing;
 * state is persisted to SQLite-backed storage and each socket's player id to its attachment.
 */
export class Lobby extends DurableObject<Env> {
  private state: LobbyState | undefined;
  private jobs: Record<string, MatchJob> = {};
  private tv: TvAccess = newTvAccess(null);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<LobbyState>(STORAGE_KEY);
      this.state = stored && migrate(stored);
      this.jobs = (await ctx.storage.get<Record<string, MatchJob>>(JOBS_KEY)) ?? {};
      const tv = await ctx.storage.get<TvAccess>(TV_KEY);
      if (tv) this.tv = tv;
      else if (this.state) await this.saveTv(newTvAccess(this.state.hostId));
    });
  }

  /**
   * RPC: claim this lobby for `code`. Returns a one-time host claim token for the creator,
   * or null if the lobby already exists.
   */
  async initialize(code: string): Promise<string | null> {
    if (this.state) return null;
    const now = Date.now();
    const claim: HostClaim = { token: crypto.randomUUID(), expiresAt: now + HOST_CLAIM_TTL_MS };
    await this.ctx.storage.put(CLAIM_KEY, claim);
    await this.commit(createLobby(code, { now }));
    return claim.token;
  }

  /** RPC: whether this lobby exists. Only looks, so link previews can ask without side effects. */
  isOpen(): boolean {
    return this.state !== undefined;
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({} satisfies Attachment);
    if (!this.state) {
      // Browsers can't read HTTP errors on a failed upgrade, so explain over the socket.
      this.sendError(server, 'no_such_lobby', 'That lobby does not exist or has expired.');
      server.close(CLOSE.NO_LOBBY, 'no_such_lobby');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return this.sendError(ws, 'bad_message', 'Text frames only.');
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) return this.sendError(ws, 'bad_message', parsed.error);
    const msg = parsed.message;
    if (!this.withinLimits(ws, msg.t)) {
      return this.sendError(ws, 'rate_limited', 'Slow down a little.');
    }

    if (msg.t === 'ping') {
      return this.send(ws, { t: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
    }
    if (!this.state) return this.sendError(ws, 'no_such_lobby', 'That lobby no longer exists.');
    if (msg.t === 'hello') return this.handleHello(ws, msg);
    if (msg.t === 'watch') return this.handleWatch(ws, msg);

    if (this.isSpectator(ws)) {
      return this.sendError(ws, 'not_joined', 'TV mode only watches. Join from a phone to play.');
    }
    const playerId = this.playerOf(ws);
    if (!playerId) return this.sendError(ws, 'not_joined', 'Say hello first.');
    if (msg.t === 'addPick') return this.handleAddPick(ws, playerId, msg.url);
    const action = toAction(msg, playerId);
    const result = reduceLobby(this.state, action, { now: Date.now() });
    if (!result.ok) return this.sendError(ws, result.error.code, result.error.message);
    await this.commit(result.state);

    if (action.type === 'kick') {
      for (const s of this.socketsOf(action.target)) {
        this.send(s, { t: 'kicked' });
        s.close(CLOSE.KICKED, 'kicked');
      }
    }
    if (action.type === 'leave') ws.close(1000, 'left');
    this.broadcast();

    const entry = playlistGame(result.state)?.entries[playerId];
    if (action.type === 'submitPlaylist' && entry?.status === 'loading') {
      this.ctx.waitUntil(this.loadGamePlaylist(playerId, entry.url));
    }
  }

  /**
   * Who Picked It? and Battle of the Bangers (pick-songs mode): look the song up on Spotify first,
   * so the game only ever holds real tracks (a client can't slip in made-up titles), then apply it
   * like any other action.
   */
  private async handleAddPick(ws: WebSocket, playerId: string, url: string) {
    const game = this.state?.game;
    const picking =
      (game?.type === 'who-picked' && game.phase.kind === 'submitting') ||
      (game?.type === 'bracket' &&
        game.phase.kind === 'collecting' &&
        game.settings.source === 'picks');
    if (!picking) return this.sendError(ws, 'game_error', 'Picking is over.');
    const found = await loadTrack(this.env, url).catch(() => null);
    if (!found?.ok) {
      return this.sendError(ws, 'game_error', found?.error.message ?? 'Couldn’t find that song.');
    }
    if (!this.state) return;
    const result = reduceLobby(
      this.state,
      { type: 'addPick', by: playerId, track: found.track },
      { now: Date.now() },
    );
    if (!result.ok) return this.sendError(ws, result.error.code, result.error.message);
    await this.commit(result.state);
    this.broadcast();
  }

  /** Fetch a submitted playlist, then feed the result back through the reducer. */
  private async loadGamePlaylist(playerId: string, url: string) {
    const link = parseMusicLink(url);
    if (link.ok && link.link.source === 'youtube') {
      return this.startYouTube(playerId, url, link.link.id);
    }
    const result = await loadPlaylist(this.env, url).catch((e: unknown) => {
      console.error('Playlist load crashed', e);
      return {
        ok: false as const,
        error: { code: 'upstream_error' as const, message: 'Couldn’t load that playlist.' },
      };
    });
    if (!this.state) return;
    const action: LobbyAction = result.ok
      ? { type: 'playlistLoaded', playerId, url, playlist: result.playlist }
      : { type: 'playlistFailed', playerId, url, message: result.error.message };
    const next = reduceLobby(this.state, action, { now: Date.now() });
    if (!next.ok) return;
    await this.commit(next.state);
    this.broadcast();
  }

  /** Read a YouTube playlist and match its first batch of songs; the alarm does the rest. */
  private async startYouTube(playerId: string, url: string, playlistId: string) {
    const game = playlistGame(this.state);
    if (!game) return;
    try {
      const started = await startMatchJob(this.env, {
        playerId,
        url,
        playlistId,
        need:
          game.type === 'bracket'
            ? game.settings.songsPerPlayer
            : game.type === 'know-your-friends'
              ? friendsSongsToDraw(game)
              : songsToDraw(game),
        seed: game.seed,
      });
      if (!started.ok) {
        return this.applyMusic({
          type: 'playlistFailed',
          playerId,
          url,
          message: started.error.message,
        });
      }
      const searches = stepSize(this.env, firstStepSearches(started.used));
      const job = await runMatchStep(this.env, started.job, searches);
      await this.afterStep(job);
    } catch (e) {
      console.error('YouTube matching crashed', e);
      await this.applyMusic({
        type: 'playlistFailed',
        playerId,
        url,
        message: 'Couldn’t load that playlist.',
      });
    }
  }

  /** Keep, finish or drop a matching job after a step. */
  private async afterStep(job: MatchJob) {
    const entry = playlistGame(this.state)?.entries[job.playerId];
    const current = entry?.status === 'loading' && entry.url === job.url;
    // The job for the player's current link wins; a stale one only ever removes itself.
    const stored = this.jobs[job.playerId];
    if (current && !isDone(job)) this.jobs[job.playerId] = job;
    else if (current || stored?.url === job.url) delete this.jobs[job.playerId];
    await this.ctx.storage.put(JOBS_KEY, this.jobs);
    if (!current) return;
    const { playerId, url } = job;
    await this.applyMusic(
      isDone(job)
        ? { type: 'playlistLoaded', playerId, url, playlist: jobPlaylist(job) }
        : { type: 'playlistProgress', playerId, url, matched: job.matched.length, need: job.need },
    );
  }

  private async applyMusic(action: LobbyAction) {
    if (!this.state) return;
    const next = reduceLobby(this.state, action, { now: Date.now() });
    if (!next.ok) return;
    await this.commit(next.state);
    this.broadcast();
  }

  /** One matching step for each waiting YouTube playlist, sharing this invocation's budget. */
  private async runMatchSteps() {
    const jobs = Object.values(this.jobs);
    const share = Math.max(5, Math.floor(SEARCHES_PER_STEP / jobs.length));
    let budget = SEARCHES_PER_STEP;
    for (const job of jobs) {
      if (budget <= 0) break;
      const searches = Math.min(share, budget);
      budget -= searches;
      try {
        await this.afterStep(await runMatchStep(this.env, job, stepSize(this.env, searches)));
      } catch (e) {
        console.error('YouTube matching step crashed', e);
      }
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // 1005/1006/1015 are reserved "no status"/"abnormal" codes and may not be sent.
    const sendable = code === 1000 || (code >= 3000 && code <= 4999);
    try {
      ws.close(sendable ? code : 1000, sendable ? reason : undefined);
    } catch {
      // Already closed.
    }
    await this.handleGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleGone(ws);
  }

  private async handleHello(ws: WebSocket, msg: Extract<ClientMessage, { t: 'hello' }>) {
    const state = this.state!;
    if (msg.protocol !== PROTOCOL_VERSION) {
      this.sendError(ws, 'protocol_mismatch', 'Please refresh to get the latest version.');
      ws.close(CLOSE.PROTOCOL, 'protocol_mismatch');
      return;
    }

    const existing = msg.session
      ? state.players.find(
          (p) => p.id === msg.session!.playerId && p.sessionToken === msg.session!.token,
        )
      : undefined;

    let playerId: string;
    let sessionToken: string;
    let action: LobbyAction;
    if (existing) {
      ({ id: playerId, sessionToken } = existing);
      action = { type: 'reconnect', playerId };
      // A newer tab/connection replaces older ones for the same seat.
      for (const s of this.socketsOf(playerId)) {
        if (s !== ws) s.close(CLOSE.REPLACED, 'replaced');
      }
    } else {
      playerId = crypto.randomUUID();
      sessionToken = crypto.randomUUID();
      action = {
        type: 'join',
        playerId,
        sessionToken,
        name: msg.name,
        ...(msg.color && { color: msg.color }),
        ...(msg.avatar && { avatar: msg.avatar }),
      };
    }

    let result = reduceLobby(state, action, { now: Date.now() });
    if (!result.ok) return this.sendError(ws, result.error.code, result.error.message);
    if (msg.hostClaim && (await this.redeemHostClaim(msg.hostClaim))) {
      const claimed = reduceLobby(
        result.state,
        { type: 'claimHost', playerId },
        { now: Date.now() },
      );
      if (claimed.ok) result = claimed;
    }
    await this.commit(result.state);
    ws.serializeAttachment({ playerId } satisfies Attachment);
    this.send(ws, {
      t: 'welcome',
      protocol: PROTOCOL_VERSION,
      playerId,
      sessionToken,
      lobby: projectLobby(result.state, playerId, this.tvInfo()),
    });
    this.broadcast(ws);
  }

  /** True once, for the creator's token, within the TTL. */
  private async redeemHostClaim(token: string): Promise<boolean> {
    const claim = await this.ctx.storage.get<HostClaim>(CLAIM_KEY);
    if (!claim || claim.token !== token || claim.expiresAt < Date.now()) return false;
    await this.ctx.storage.delete(CLAIM_KEY);
    return true;
  }

  private async handleGone(ws: WebSocket) {
    if (this.isSpectator(ws)) {
      ws.serializeAttachment({} satisfies Attachment);
      this.broadcast(ws); // the last TV leaving gives players their sound back
      return;
    }
    const playerId = this.playerOf(ws);
    if (!playerId || !this.state) return;
    ws.serializeAttachment({} satisfies Attachment);
    if (this.socketsOf(playerId).some((s) => s !== ws)) return; // still connected elsewhere
    const result = reduceLobby(this.state, { type: 'disconnect', playerId }, { now: Date.now() });
    if (!result.ok) return; // e.g. the player already left or was kicked
    await this.commit(result.state);
    this.broadcast(ws);
  }

  /** Alarm fires at the next host-grace or seat-expiry deadline. */
  override async alarm(): Promise<void> {
    if (!this.state) return;
    if (isLobbyIdle(this.state, Date.now())) return this.destroy();
    if (Object.keys(this.jobs).length > 0) await this.runMatchSteps();
    if (!this.state) return;
    const result = reduceLobby(this.state, { type: 'tick' }, { now: Date.now() });
    if (!result.ok) return;
    await this.commit(result.state);
    this.broadcast();
  }

  private readonly buckets = new WeakMap<WebSocket, { all: TokenBucket; lookups: TokenBucket }>();

  /** Best effort: buckets live in memory and reset if the object hibernates, which is fine. */
  private withinLimits(ws: WebSocket, type: ClientMessage['t']): boolean {
    const now = Date.now();
    let b = this.buckets.get(ws);
    if (!b) {
      b = {
        all: new TokenBucket(MESSAGE_BURST, MESSAGES_PER_SECOND, now),
        lookups: new TokenBucket(LOOKUP_BURST, LOOKUPS_PER_SECOND, now),
      };
      this.buckets.set(ws, b);
    }
    if (!b.all.take(now)) return false;
    if (type === 'addPick' || type === 'submitPlaylist') return b.lookups.take(now);
    return true;
  }

  /** Delete everything so the code can be used again. */
  private async destroy() {
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { t: 'error', code: 'no_such_lobby', message: 'This lobby closed.' });
      ws.close(CLOSE.NO_LOBBY, 'closed');
    }
    this.state = undefined;
    this.jobs = {};
    this.tv = newTvAccess(null);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private async saveTv(tv: TvAccess) {
    this.tv = tv;
    await this.ctx.storage.put(TV_KEY, tv);
  }

  private async commit(state: LobbyState) {
    this.state = state;
    // A former host's key stops working; TVs already in stay.
    if (state.hostId !== this.tv.hostId) {
      await this.saveTv({ ...newTvAccess(state.hostId), passes: this.tv.passes });
    }
    await this.ctx.storage.put(STORAGE_KEY, state);
    let deadline = nextDeadline(state);
    // Matching YouTube playlists continues on the alarm, soon.
    if (Object.keys(this.jobs).length > 0) {
      deadline = Math.min(deadline ?? Infinity, Date.now() + STEP_DELAY_MS);
    }
    if (deadline === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(deadline);
  }

  private playerOf(ws: WebSocket): string | undefined {
    return (ws.deserializeAttachment() as Attachment | null)?.playerId;
  }

  private socketsOf(playerId: string): WebSocket[] {
    return this.ctx.getWebSockets().filter((s) => this.playerOf(s) === playerId);
  }

  /** Send every joined socket its own projected view. */
  private broadcast(except?: WebSocket) {
    if (!this.state) return;
    const tv = this.tvInfo();
    let publicView: ReturnType<typeof projectLobby> | null = null;
    for (const s of this.ctx.getWebSockets()) {
      if (s === except) continue;
      if (this.isSpectator(s)) {
        publicView ??= projectLobby(this.state, SPECTATOR_ID, tv);
        this.send(s, { t: 'lobby', lobby: publicView });
        continue;
      }
      const id = this.playerOf(s);
      if (id) this.send(s, { t: 'lobby', lobby: projectLobby(this.state, id, tv) });
    }
  }

  /** (A TV that's closing is unmarked first, in handleGone.) */
  private tvInfo(): TvInfo {
    return { on: this.ctx.getWebSockets().some((s) => this.isSpectator(s)), key: this.tv.key };
  }

  private isSpectator(ws: WebSocket): boolean {
    return (ws.deserializeAttachment() as Attachment | null)?.spectator === true;
  }

  /** TV mode: watch without a seat. Never a player, voter or host; just the public view. */
  private async handleWatch(ws: WebSocket, msg: Extract<ClientMessage, { t: 'watch' }>) {
    if (!this.state) return;
    if (msg.protocol !== PROTOCOL_VERSION) {
      this.sendError(ws, 'bad_message', 'Please reload the page to get the latest version.');
      ws.close(CLOSE.PROTOCOL, 'protocol');
      return;
    }
    if (this.playerOf(ws)) return this.sendError(ws, 'bad_message', 'Already joined as a player.');
    // Only the host can start TV mode, and only from the lobby. Coming back is fine any time.
    const back = msg.resume !== undefined && this.tv.passes.includes(msg.resume);
    if (!back) {
      const denied = this.state.game
        ? 'TV mode starts from the lobby, before the game.'
        : msg.key !== this.tv.key
          ? 'Only the host can start TV mode. Check the TV code with them.'
          : null;
      if (denied) {
        this.sendError(ws, 'tv_denied', denied);
        ws.close(CLOSE.TV_DENIED, 'tv_denied');
        return;
      }
    }
    const screens = this.ctx.getWebSockets().filter((s) => s !== ws && this.isSpectator(s)).length;
    if (screens >= MAX_SPECTATORS) {
      return this.sendError(
        ws,
        'lobby_full',
        `This lobby already has ${MAX_SPECTATORS} TV screens.`,
      );
    }
    ws.serializeAttachment({ spectator: true } satisfies Attachment);
    const resume = back ? msg.resume! : crypto.randomUUID();
    if (!back) {
      await this.saveTv({
        ...this.tv,
        passes: [...this.tv.passes, resume].slice(-TV_PASSES_KEPT),
      });
    }
    this.send(ws, {
      t: 'watching',
      protocol: PROTOCOL_VERSION,
      resume,
      lobby: projectLobby(this.state, SPECTATOR_ID, this.tvInfo()),
    });
    // Players' devices go quiet and turn into controllers.
    this.broadcast(ws);
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket closing; the close handler will clean up.
    }
  }

  private sendError(ws: WebSocket, code: ProtocolErrorCode, message: string) {
    this.send(ws, { t: 'error', code, message });
  }
}

/** The running game, if it's one that players bring playlists to. */
function playlistGame(state: LobbyState | undefined) {
  const game = state?.game;
  return game && game.type !== 'who-picked' ? game : undefined;
}

function toAction(
  msg: Exclude<ClientMessage, { t: 'hello' | 'ping' | 'addPick' | 'watch' }>,
  playerId: string,
): LobbyAction {
  const by = playerId;
  switch (msg.t) {
    case 'updateSettings':
      return {
        type: 'updateSettings',
        by,
        ...(msg.gameType && { gameType: msg.gameType }),
        ...(msg.rate && { rate: msg.rate }),
        ...(msg.who && { who: msg.who }),
        ...(msg.bracket && { bracket: msg.bracket }),
        ...(msg.friends && { friends: msg.friends }),
      };
    case 'removePick':
      return { type: 'removePick', by, trackId: msg.trackId };
    case 'lockIn':
      return { type: 'lockIn', by, locked: msg.locked };
    case 'vote':
      return { type: 'vote', by, index: msg.index, guessId: msg.guessId };
    case 'bracketVote':
      return { type: 'bracketVote', by, match: msg.match, side: msg.side };
    case 'placeSong':
      return { type: 'placeSong', by, round: msg.round, song: msg.song, spot: msg.spot };
    case 'startGame':
      return {
        type: 'startGame',
        by,
        generatedSeed: seedFromBytes(crypto.getRandomValues(new Uint8Array(8))),
      };
    case 'endGame':
      return { type: 'endGame', by };
    case 'submitPlaylist':
      return { type: 'submitPlaylist', by, url: msg.url };
    case 'rate':
      return { type: 'rate', by, index: msg.index, score: msg.score };
    case 'heart':
      return { type: 'heart', by, index: msg.index, on: msg.on };
    case 'skip':
      return { type: 'skip', by };
    case 'rename':
      return { type: 'rename', playerId, name: msg.name };
    case 'setColor':
      return { type: 'setColor', playerId, color: msg.color };
    case 'setAvatar':
      return { type: 'setAvatar', playerId, avatar: msg.avatar };
    case 'kick':
      return { type: 'kick', by: playerId, target: msg.playerId };
    case 'transferHost':
      return { type: 'transferHost', by: playerId, target: msg.playerId };
    case 'leave':
      return { type: 'leave', playerId };
  }
}

/**
 * Fill in fields added since a lobby was stored. A game saved in an older shape is dropped
 * (the lobby returns to the waiting room) rather than risk running it with missing fields.
 */
export function migrate(stored: LobbyState): LobbyState {
  const base = createLobby(stored.code, { now: stored.createdAt });
  const g = stored.game;
  const current = g && (g.type === 'who-picked' || 'entries' in g);
  const game = current ? g : null;
  return {
    ...base,
    ...stored,
    // Lobbies stored before colors existed: hand them out in seat order.
    players: (stored.players ?? []).reduce<LobbyState['players']>(
      (acc, p) => [
        ...acc,
        {
          ...p,
          color: isPlayerColor(p.color) ? p.color : freeColor(acc),
          // ...and avatars, the same way.
          avatar: isAvatar(p.avatar) ? p.avatar : defaultAvatar(acc.length),
        },
      ],
      [],
    ),
    // Clip lengths past 30s were retired: anything no longer offered becomes the default.
    rateSettings: {
      ...base.rateSettings,
      ...stored.rateSettings,
      clipSeconds: normalizeClipSeconds(stored.rateSettings?.clipSeconds),
    },
    whoSettings: {
      ...base.whoSettings,
      ...stored.whoSettings,
      clipSeconds: normalizeClipSeconds(stored.whoSettings?.clipSeconds),
    },
    bracketSettings: { ...base.bracketSettings, ...stored.bracketSettings },
    friendsSettings: { ...base.friendsSettings, ...stored.friendsSettings },
    game,
  };
}
