import {
  DEFAULT_RATE_SETTINGS,
  DEFAULT_BRACKET_SETTINGS,
  DEFAULT_FREQUENCY_SETTINGS,
  DEFAULT_WHO_SETTINGS,
} from '@aux-royale/shared';
import { describe, expect, it } from 'vitest';
import {
  backoffDelay,
  hostClaimKey,
  LobbyConnection,
  sessionKey,
  type ConnectionStatus,
} from './lobbyConnection';

class FakeSocket {
  readyState = 0;
  sent: unknown[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  constructor(public url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  // Test helpers
  serverOpen() {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverSend(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  serverClose(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const lobby = {
  code: 'ABCDE',
  you: 'p1',
  hostId: 'p1',
  gameType: 'rate-playlist',
  rateSettings: DEFAULT_RATE_SETTINGS,
  whoSettings: DEFAULT_WHO_SETTINGS,
  bracketSettings: DEFAULT_BRACKET_SETTINGS,
  frequencySettings: DEFAULT_FREQUENCY_SETTINGS,
  game: null,
  tvOn: false,
  tvKey: null,
  players: [],
};
const welcome = { t: 'welcome', protocol: 1, playerId: 'p1', sessionToken: 'tok', lobby };

function setup() {
  const sockets: FakeSocket[] = [];
  const statuses: ConnectionStatus[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const store = new Map<string, string>();
  const conn = new LobbyConnection({
    code: 'ABCDE',
    name: 'Alice',
    baseUrl: 'ws://test',
    onMessage: () => {},
    onStatus: (s) => statuses.push(s),
    createSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    random: () => 0.5,
    schedule: (fn, ms) => timers.push({ fn, ms }),
  });
  return { conn, sockets, statuses, timers, store };
}

describe('LobbyConnection', () => {
  it('says hello, stores the session, and resumes it after a drop', () => {
    const { conn, sockets, timers, store, statuses } = setup();
    conn.connect();
    sockets[0]!.serverOpen();
    expect(sockets[0]!.url).toBe('ws://test/api/lobby/ABCDE/ws');
    expect(sockets[0]!.sent[0]).toEqual({ t: 'hello', protocol: 1, name: 'Alice' });
    sockets[0]!.serverSend(welcome);
    expect(JSON.parse(store.get(sessionKey('ABCDE'))!)).toEqual({ playerId: 'p1', token: 'tok' });

    sockets[0]!.serverClose(1006);
    expect(statuses.at(-1)).toMatchObject({ kind: 'reconnecting', attempt: 1 });
    timers.shift()!.fn();
    sockets[1]!.serverOpen();
    expect(sockets[1]!.sent[0]).toEqual({
      t: 'hello',
      protocol: 1,
      name: 'Alice',
      session: { playerId: 'p1', token: 'tok' },
    });
  });

  it('backs off exponentially, capped, and resets after a welcome', () => {
    const { conn, sockets, timers } = setup();
    conn.connect();
    for (let i = 0; i < 3; i++) {
      sockets.at(-1)!.serverClose(1006);
      timers.at(-1)!.fn();
    }
    expect(timers.map((t) => t.ms)).toEqual([375, 750, 1500]);
    sockets.at(-1)!.serverOpen();
    sockets.at(-1)!.serverSend(welcome);
    sockets.at(-1)!.serverClose(1006);
    expect(timers.at(-1)!.ms).toBe(375);
    expect(backoffDelay(30, () => 1)).toBe(15_000);
  });

  it('stops for good when kicked or the lobby is gone, and forgets the session', () => {
    for (const [code, reason] of [
      [4001, 'kicked'],
      [4404, 'no_such_lobby'],
    ] as const) {
      const { conn, sockets, timers, store, statuses } = setup();
      conn.connect();
      sockets[0]!.serverOpen();
      sockets[0]!.serverSend(welcome);
      sockets[0]!.serverClose(code);
      expect(statuses.at(-1)).toEqual({ kind: 'closed', reason });
      expect(timers).toHaveLength(0);
      expect(store.has(sessionKey('ABCDE'))).toBe(false);
    }
  });

  it('leave() sends leave and does not reconnect', () => {
    const { conn, sockets, timers, statuses } = setup();
    conn.connect();
    sockets[0]!.serverOpen();
    conn.leave();
    expect(sockets[0]!.sent.at(-1)).toEqual({ t: 'leave' });
    sockets[0]!.serverClose(1000);
    expect(timers).toHaveLength(0);
    expect(statuses.at(-1)).toEqual({ kind: 'closed', reason: 'left' });
  });

  it('sends a stored host claim once and then forgets it', () => {
    const { conn, sockets, store } = setup();
    store.set(hostClaimKey('ABCDE'), 'claim-1');
    conn.connect();
    sockets[0]!.serverOpen();
    expect(sockets[0]!.sent[0]).toMatchObject({ t: 'hello', hostClaim: 'claim-1' });
    sockets[0]!.serverSend(welcome);
    expect(store.has(hostClaimKey('ABCDE'))).toBe(false);
  });

  it('estimates the server clock offset from pings', () => {
    const { conn, sockets, timers } = setup();
    conn.connect();
    sockets[0]!.serverOpen();
    sockets[0]!.serverSend(welcome);
    const ping = sockets[0]!.sent.at(-1) as { t: string; clientTime: number };
    expect(ping.t).toBe('ping');
    // Server clock is 5s ahead; reply arrives immediately.
    sockets[0]!.serverSend({
      t: 'pong',
      clientTime: ping.clientTime,
      serverTime: ping.clientTime + 5000,
    });
    expect(Math.abs(conn.serverNow() - (Date.now() + 5000))).toBeLessThan(50);
    expect(timers.at(-1)!.ms).toBe(250); // next ping scheduled
  });
});
