import {
  isAvatar,
  isPlayerColor,
  parseServerMessage,
  PROTOCOL_VERSION,
  type Avatar,
  type ClientMessage,
  type ServerMessage,
} from '@aux-royale/shared';

export type ConnectionStatus =
  | { kind: 'connecting'; attempt: number }
  | { kind: 'open' }
  | { kind: 'reconnecting'; attempt: number; inMs: number }
  /** Terminal: we will not reconnect. */
  | {
      kind: 'closed';
      reason: 'no_such_lobby' | 'kicked' | 'replaced' | 'protocol' | 'left' | 'tv_denied';
    };

interface StoredSession {
  playerId: string;
  token: string;
}

/** The slice of the browser WebSocket we use, so tests can supply a fake. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
}

export interface LobbyConnectionOptions {
  code: string;
  name: string;
  /**
   * TV mode: watch without a seat (sends `watch`, never `hello`), using the host's TV key. Empty
   * when this TV was let in before and is only coming back.
   */
  tvKey?: string | null;
  onMessage: (msg: ServerMessage) => void;
  onStatus: (status: ConnectionStatus) => void;
  /** Injected for tests. */
  createSocket?: (url: string) => SocketLike;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  baseUrl?: string;
  random?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
}

const TERMINAL_CLOSE: Record<number, Extract<ConnectionStatus, { kind: 'closed' }>['reason']> = {
  4404: 'no_such_lobby',
  4001: 'kicked',
  4002: 'replaced',
  4400: 'protocol',
  4403: 'tv_denied',
};
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 15_000;

/** Lets a TV that the host let in come back after a dropped connection or a reload. */
export const tvSessionKey = (code: string) => `aux:tv:${code}`;
export const sessionKey = (code: string) => `aux:session:${code}`;
/** One-time host claim saved by whoever created the lobby on this device. */
export const hostClaimKey = (code: string) => `aux:hostClaim:${code}`;

/** Exponential backoff with "full jitter". */
export function backoffDelay(attempt: number, random: () => number): number {
  const cap = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  return Math.round(cap / 2 + (random() * cap) / 2);
}

/**
 * A lobby WebSocket that survives flaky mobile connections: it stores the seat's session token
 * per lobby and keeps reconnecting with backoff until the server says the seat is gone.
 */
export class LobbyConnection {
  private socket: SocketLike | null = null;
  private attempt = 0;
  /** serverTime ≈ Date.now() + clockOffset, from the lowest-latency ping so far. */
  private clockOffset = 0;
  private bestRtt = Infinity;
  private pingsLeft = 0;
  private stopped = false;
  private readonly opts: Required<Omit<LobbyConnectionOptions, 'baseUrl'>> & { baseUrl: string };

  constructor(options: LobbyConnectionOptions) {
    this.opts = {
      createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
      storage: globalThis.localStorage,
      baseUrl: globalThis.location
        ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
        : '',
      random: Math.random,
      schedule: (fn, ms) => setTimeout(fn, ms),
      tvKey: null,
      ...options,
    };
  }

  /** Current time on the server's clock (ms since epoch). */
  serverNow(): number {
    return Date.now() + this.clockOffset;
  }

  connect(): void {
    this.stopped = false;
    this.open();
  }

  send(msg: ClientMessage): boolean {
    if (this.socket?.readyState !== 1) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  /** Disconnect without giving up the seat (e.g. the page is closing). */
  close(): void {
    this.stopped = true;
    try {
      this.socket?.close(1000);
    } catch {
      /* already closed */
    }
    this.socket = null;
  }

  /** Leave the lobby for good: frees the seat and forgets the session. */
  leave(): void {
    this.send({ t: 'leave' });
    this.stop('left');
  }

  private stop(reason: Extract<ConnectionStatus, { kind: 'closed' }>['reason']) {
    this.stopped = true;
    if (reason !== 'replaced') this.opts.storage.removeItem(sessionKey(this.opts.code));
    if (reason === 'tv_denied') this.opts.storage.removeItem(tvSessionKey(this.opts.code));
    try {
      this.socket?.close(1000);
    } catch {
      /* already closed */
    }
    this.socket = null;
    this.opts.onStatus({ kind: 'closed', reason });
  }

  private open() {
    const { code, baseUrl, createSocket, onStatus } = this.opts;
    onStatus({ kind: 'connecting', attempt: this.attempt });
    const socket = createSocket(`${baseUrl}/api/lobby/${code}/ws`);
    this.socket = socket;

    socket.onopen = () => {
      if (this.opts.tvKey !== null) {
        const resume = this.opts.storage.getItem(tvSessionKey(this.opts.code));
        this.send({
          t: 'watch',
          protocol: PROTOCOL_VERSION,
          key: this.opts.tvKey,
          ...(resume && { resume }),
        });
        return;
      }
      const session = this.loadSession();
      const hostClaim = this.opts.storage.getItem(hostClaimKey(this.opts.code));
      const color = this.opts.storage.getItem('aux:color');
      const avatar = readAvatar(this.opts.storage.getItem('aux:avatar'));
      this.send({
        t: 'hello',
        protocol: PROTOCOL_VERSION,
        name: this.opts.name,
        ...(session && { session: { playerId: session.playerId, token: session.token } }),
        ...(hostClaim && { hostClaim }),
        ...(isPlayerColor(color) && { color }),
        ...(avatar && { avatar }),
      });
    };

    socket.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      const parsed = parseServerMessage(ev.data);
      if (!parsed.ok) {
        console.warn(`Ignored a server message: ${parsed.error}`);
        return;
      }
      const msg = parsed.message;
      if (msg.t === 'pong') {
        this.onPong(msg.clientTime, msg.serverTime);
        return;
      }
      if (msg.t === 'watching') {
        this.attempt = 0;
        this.bestRtt = Infinity;
        this.pingsLeft = 5;
        this.ping();
        this.opts.storage.setItem(tvSessionKey(this.opts.code), msg.resume);
        onStatus({ kind: 'open' });
      }
      if (msg.t === 'welcome') {
        this.attempt = 0;
        this.bestRtt = Infinity;
        this.pingsLeft = 5;
        this.ping();
        this.saveSession({ playerId: msg.playerId, token: msg.sessionToken });
        this.opts.storage.removeItem(hostClaimKey(this.opts.code)); // single use
        onStatus({ kind: 'open' });
      }
      this.opts.onMessage(msg);
    };

    socket.onclose = (ev) => {
      if (socket !== this.socket || this.stopped) return;
      const terminal = TERMINAL_CLOSE[ev.code];
      if (terminal) return this.stop(terminal);
      const inMs = backoffDelay(this.attempt, this.opts.random);
      this.attempt += 1;
      onStatus({ kind: 'reconnecting', attempt: this.attempt, inMs });
      this.opts.schedule(() => {
        if (!this.stopped) this.open();
      }, inMs);
    };
  }

  private ping() {
    this.send({ t: 'ping', clientTime: Date.now() });
  }

  /** NTP-style estimate: assume the server replied halfway through the round trip. */
  private onPong(clientTime: number, serverTime: number) {
    const now = Date.now();
    const rtt = now - clientTime;
    if (rtt >= 0 && rtt < this.bestRtt) {
      this.bestRtt = rtt;
      this.clockOffset = serverTime - (clientTime + rtt / 2);
    }
    if (--this.pingsLeft > 0) this.opts.schedule(() => this.ping(), 250);
  }

  private loadSession(): StoredSession | null {
    try {
      const raw = this.opts.storage.getItem(sessionKey(this.opts.code));
      return raw ? (JSON.parse(raw) as StoredSession) : null;
    } catch {
      return null;
    }
  }

  private saveSession(session: StoredSession) {
    this.opts.storage.setItem(sessionKey(this.opts.code), JSON.stringify(session));
  }
}

/** The saved avatar, if it's valid (bad or old data is simply not sent). */
function readAvatar(raw: string | null): Avatar | undefined {
  try {
    const a: unknown = raw ? JSON.parse(raw) : undefined;
    return isAvatar(a) ? a : undefined;
  } catch {
    return undefined;
  }
}
