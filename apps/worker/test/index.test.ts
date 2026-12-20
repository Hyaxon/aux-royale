import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import {
  HOST_GRACE_MS,
  LOBBY_IDLE_MS,
  normalizeLobbyCode,
  type LobbyState,
  type ServerMessage,
} from '@aux-royale/shared';
import type { Lobby } from '../src/lobby';
import { afterEach, describe, expect, it } from 'vitest';

const BASE = 'https://example.com';
const open: { close(): void }[] = [];
afterEach(() => {
  for (const c of open.splice(0)) c.close();
});

async function createLobbyWithClaim(): Promise<{ code: string; hostClaim: string }> {
  const res = await SELF.fetch(`${BASE}/api/lobby`, { method: 'POST' });
  expect(res.status).toBe(201);
  return (await res.json()) as { code: string; hostClaim: string };
}
const createLobby = async () => (await createLobbyWithClaim()).code;

/** Connect a test client that queues incoming server messages. */
async function connect(code: string) {
  const res = await SELF.fetch(`${BASE}/api/lobby/${code}/ws`, {
    headers: { Upgrade: 'websocket' },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const queue: ServerMessage[] = [];
  const waiters: ((m: ServerMessage) => void)[] = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data as string) as ServerMessage;
    const w = waiters.shift();
    if (w) w(m);
    else queue.push(m);
  });
  ws.accept();
  const client = {
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: () =>
      queue.length
        ? Promise.resolve(queue.shift()!)
        : new Promise<ServerMessage>((r) => waiters.push(r)),
    close: () => {
      try {
        ws.close(1000);
      } catch {
        /* already closed */
      }
    },
  };
  open.push(client);
  return client;
}

async function join(
  code: string,
  name: string,
  session?: { playerId: string; token: string },
  hostClaim?: string,
) {
  const c = await connect(code);
  c.send({
    t: 'hello',
    protocol: 1,
    name,
    ...(session && { session }),
    ...(hostClaim && { hostClaim }),
  });
  const welcome = await c.next();
  if (welcome.t !== 'welcome') throw new Error(`expected welcome, got ${JSON.stringify(welcome)}`);
  return { ...c, welcome };
}

describe('HTTP routes', () => {
  it('serves /api/health', async () => {
    const res = await SELF.fetch(`${BASE}/api/health`);
    expect(await res.json()).toEqual({ ok: true, protocol: 1 });
  });

  it('creates lobbies with readable codes', async () => {
    const code = await createLobby();
    expect(normalizeLobbyCode(code)).toBe(code);
  });

  it('rejects wrong methods, bad codes and unknown routes', async () => {
    expect((await SELF.fetch(`${BASE}/api/lobby`)).status).toBe(405);
    expect((await SELF.fetch(`${BASE}/api/lobby/0OIL1/ws`)).status).toBe(400);
    expect((await SELF.fetch(`${BASE}/api/nope`)).status).toBe(404);
    expect((await SELF.fetch(`${BASE}/api/lobby/ABCDE/ws`)).status).toBe(426);
  });
});

describe('Lobby durable object', () => {
  it('tells clients when a lobby does not exist', async () => {
    const c = await connect('ZZZZZ');
    expect(await c.next()).toMatchObject({ t: 'error', code: 'no_such_lobby' });
  });

  it('requires hello before other messages and validates input', async () => {
    const c = await connect(await createLobby());
    c.send({ t: 'leave' });
    expect(await c.next()).toMatchObject({ t: 'error', code: 'not_joined' });
    c.send({ t: 'bogus' });
    expect(await c.next()).toMatchObject({ t: 'error', code: 'bad_message' });
    c.send({ t: 'ping', clientTime: 5 });
    expect(await c.next()).toMatchObject({ t: 'pong', clientTime: 5 });
  });

  it('joins players, makes the first host and broadcasts updates', async () => {
    const code = await createLobby();
    const a = await join(code, 'Alice');
    expect(a.welcome.lobby.hostId).toBe(a.welcome.playerId);
    expect(a.welcome.sessionToken).toBeTruthy();

    const b = await join(code, 'Bob');
    expect(b.welcome.lobby.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    const update = await a.next();
    expect(update).toMatchObject({ t: 'lobby' });
    if (update.t === 'lobby') expect(update.lobby.players).toHaveLength(2);
    expect(JSON.stringify(update)).not.toContain(b.welcome.sessionToken);
  });

  it('rejects duplicate names', async () => {
    const code = await createLobby();
    await join(code, 'Alice');
    const c = await connect(code);
    c.send({ t: 'hello', protocol: 1, name: 'alice' });
    expect(await c.next()).toMatchObject({ t: 'error', code: 'name_taken' });
  });

  it('keeps the seat on disconnect and restores it with the session token', async () => {
    const code = await createLobby();
    const a = await join(code, 'Alice');
    const b = await join(code, 'Bob');
    await a.next(); // Bob joined

    b.close();
    const away = await a.next();
    if (away.t !== 'lobby') throw new Error('expected lobby update');
    expect(away.lobby.players.find((p) => p.name === 'Bob')?.connected).toBe(false);

    const b2 = await join(code, 'ignored', {
      playerId: b.welcome.playerId,
      token: b.welcome.sessionToken,
    });
    expect(b2.welcome.playerId).toBe(b.welcome.playerId);
    expect(b2.welcome.lobby.players.find((p) => p.name === 'Bob')?.connected).toBe(true);
  });

  it('lets the host kick a player', async () => {
    const code = await createLobby();
    const a = await join(code, 'Alice');
    const b = await join(code, 'Bob');
    await a.next();
    a.send({ t: 'kick', playerId: b.welcome.playerId });
    expect(await b.next()).toEqual({ t: 'kicked' });
    const after = await a.next();
    if (after.t !== 'lobby') throw new Error('expected lobby update');
    expect(after.lobby.players.map((p) => p.name)).toEqual(['Alice']);
  });
});

describe('host migration', () => {
  it('schedules an alarm when the host drops and hands over after the grace period', async () => {
    const code = await createLobby();
    const a = await join(code, 'Alice');
    const b = await join(code, 'Bob');
    await a.next();
    a.close();
    const away = await b.next();
    if (away.t !== 'lobby') throw new Error('expected lobby update');
    expect(away.lobby.hostId).toBe(a.welcome.playerId);

    const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
    await runInDurableObject(stub, async (instance: Lobby, state) => {
      expect(await state.storage.getAlarm()).not.toBeNull();
      // Pretend the grace period has passed.
      const s = (await state.storage.get<LobbyState>('lobby'))!;
      const host = s.players.find((p) => p.id === s.hostId)!;
      host.disconnectedAt = host.disconnectedAt! - HOST_GRACE_MS;
      await state.storage.put('lobby', s);
      (instance as unknown as { state: LobbyState }).state = s;
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const handedOver = await b.next();
    if (handedOver.t !== 'lobby') throw new Error('expected lobby update');
    expect(handedOver.lobby.hostId).toBe(b.welcome.playerId);
  });
});

describe('host claim', () => {
  it('makes the creator host even if someone else joined first, and only once', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const early = await join(code, 'Riley');
    expect(early.welcome.lobby.hostId).toBe(early.welcome.playerId);

    const creator = await join(code, 'Sam', undefined, hostClaim);
    expect(creator.welcome.lobby.hostId).toBe(creator.welcome.playerId);

    const replay = await join(code, 'Jordan', undefined, hostClaim);
    expect(replay.welcome.lobby.hostId).toBe(creator.welcome.playerId);
  });

  it('ignores a wrong claim', async () => {
    const { code } = await createLobbyWithClaim();
    const a = await join(code, 'Alice');
    const b = await join(code, 'Bob', undefined, 'not-the-claim');
    expect(b.welcome.lobby.hostId).toBe(a.welcome.playerId);
  });
});

describe('Rate the Playlist over the socket', () => {
  /** Read messages until one matches. */
  async function until(
    c: Awaited<ReturnType<typeof join>>,
    pred: (m: ServerMessage) => boolean,
  ): Promise<ServerMessage> {
    for (;;) {
      const m = await c.next();
      if (pred(m)) return m;
    }
  }
  const lobbyOf = (m: ServerMessage) => (m.t === 'lobby' || m.t === 'welcome' ? m.lobby : null);
  const rateOf = (m: ServerMessage) => {
    const g = lobbyOf(m)?.game;
    return g?.type === 'rate-playlist' ? g : null;
  };
  const whoOf = (m: ServerMessage) => {
    const g = lobbyOf(m)?.game;
    return g?.type === 'who-picked' ? g : null;
  };

  it('host configures and starts; picker submits; load failures come back as a friendly error', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const host = await join(code, 'Alice', undefined, hostClaim);
    const guest = await join(code, 'Bob');
    await until(host, (m) => (lobbyOf(m)?.players.length ?? 0) === 2);

    guest.send({ t: 'startGame' });
    expect(await until(guest, (m) => m.t === 'error')).toMatchObject({ code: 'not_host' });

    host.send({ t: 'updateSettings', rate: { songCount: 5, seed: 'secret' } });
    const updated = await until(guest, (m) => lobbyOf(m)?.rateSettings.songCount === 5);
    expect(lobbyOf(updated)?.rateSettings.seed).not.toBe('secret');

    host.send({ t: 'startGame' });
    const started = await until(guest, (m) => lobbyOf(m)?.game?.phase.kind === 'choosing');
    expect(rateOf(started)?.pickerId).toBe(host.welcome.playerId);

    host.send({
      t: 'submitPlaylist',
      url: 'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
    });
    const failed = await until(
      host,
      (m) => rateOf(m)?.entries[host.welcome.playerId]?.status === 'error',
    );
    expect(rateOf(failed)?.entries[host.welcome.playerId]).toMatchObject({
      error: expect.stringMatching(/YouTube/),
    });
    expect(lobbyOf(failed)?.game?.phase.kind).toBe('choosing');

    host.send({ t: 'endGame' });
    await until(guest, (m) => lobbyOf(m)?.game === null);
  });

  it('Who Picked It?: starts, rejects bad song links politely, and keeps picks private', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const host = await join(code, 'Alice', undefined, hostClaim);
    const guest = await join(code, 'Bob');
    await until(host, (m) => (lobbyOf(m)?.players.length ?? 0) === 2);

    host.send({ t: 'updateSettings', gameType: 'who-picked', who: { picksPerPlayer: 2 } });
    await until(guest, (m) => lobbyOf(m)?.whoSettings.picksPerPlayer === 2);
    host.send({ t: 'startGame' });
    const started = await until(guest, (m) => whoOf(m)?.phase.kind === 'submitting');
    expect(whoOf(started)?.myPicks).toEqual([]);

    // A playlist link isn't a song; resolved before it reaches the game.
    guest.send({ t: 'addPick', url: 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw' });
    expect(await until(guest, (m) => m.t === 'error')).toMatchObject({
      code: 'game_error',
      message: expect.stringMatching(/playlist/i),
    });

    guest.send({ t: 'lockIn', locked: true });
    expect(await until(guest, (m) => m.t === 'error')).toMatchObject({
      message: expect.stringMatching(/2 more/),
    });
    host.send({ t: 'skip' });
    expect(await until(host, (m) => m.t === 'error')).toMatchObject({
      message: expect.stringMatching(/Nobody/),
    });
  });
});

describe('idle cleanup', () => {
  it('deletes a lobby nobody has been in for a while, and the code works again', async () => {
    const { code } = await createLobbyWithClaim();
    const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
    await runInDurableObject(stub, async (instance: Lobby, state) => {
      expect(await state.storage.getAlarm()).not.toBeNull();
      // Pretend nothing has happened for longer than the idle limit.
      const s = (await state.storage.get<LobbyState>('lobby'))!;
      s.lastActiveAt -= LOBBY_IDLE_MS;
      await state.storage.put('lobby', s);
      (instance as unknown as { state: LobbyState }).state = s;
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await runInDurableObject(stub, async (_instance: Lobby, state) => {
      expect(await state.storage.get('lobby')).toBeUndefined();
      expect(await state.storage.getAlarm()).toBeNull();
    });
    // Joining now fails like any unknown code…
    const ws = await connect(code);
    const msg = await ws.next();
    expect(msg).toMatchObject({ t: 'error', code: 'no_such_lobby' });
    // …and the same code can be handed out again.
    expect(await stub.initialize(code)).toEqual(expect.any(String));
  });

  it('keeps a lobby while someone is connected', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const host = await join(code, 'Alice', undefined, hostClaim);
    const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
    await runInDurableObject(stub, async (instance: Lobby) => {
      const s = (instance as unknown as { state: LobbyState }).state;
      s.lastActiveAt -= LOBBY_IDLE_MS * 2;
    });
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, async (_i: Lobby, state) => {
      expect(await state.storage.get('lobby')).toBeDefined();
    });
    host.close();
  });
});

describe('message limits', () => {
  it('tells a client that floods the socket to slow down', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const a = await join(code, 'Alice', undefined, hostClaim);
    for (let i = 0; i < 40; i++) a.send({ t: 'ping', clientTime: i });
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      const m = await a.next();
      seen.push(m.t === 'error' ? m.code : m.t);
      if (m.t === 'error') break;
    }
    expect(seen).toContain('rate_limited');
  });
});

/** The key the host sees, read from the lobby itself. */
const tvKey = (code: string) =>
  runInDurableObject(
    env.LOBBY.get(env.LOBBY.idFromName(code)),
    (l: Lobby) => (l as unknown as { tv: { key: string } }).tv.key,
  );

describe('TV mode (watching without a seat)', () => {
  it('only starts with the host’s key, from the lobby, and can come back mid-game', async () => {
    const { code, hostClaim } = await createLobbyWithClaim();
    const alice = await join(code, 'Alice', undefined, hostClaim);
    const bob = await join(code, 'Bob');
    const key = await tvKey(code);
    // Only the host is told the key.
    const view = async (c: typeof alice) => {
      let m = await c.next();
      while (m.t !== 'lobby') m = await c.next();
      return m.lobby;
    };
    alice.send({ t: 'updateSettings', rate: { songCount: 5 } });
    expect((await view(bob)).tvKey).toBeNull();
    let seen = await view(alice);
    while (seen.rateSettings.songCount !== 5) seen = await view(alice);
    expect(seen.tvKey).toBe(key);

    const watch = async (extra: object) => {
      const tv = await connect(code);
      tv.send({ t: 'watch', protocol: 1, ...extra });
      return { tv, reply: await tv.next() };
    };
    const denied = { t: 'error', code: 'tv_denied' };
    expect((await watch({})).reply).toMatchObject(denied);
    expect((await watch({ key: 'WRONG' })).reply).toMatchObject(denied);
    const { tv, reply } = await watch({ key });
    if (reply.t !== 'watching') throw new Error('not let in');

    alice.send({ t: 'startGame' });
    while (!(await view(alice)).game);
    // Mid-game: not even with the key, unless this TV was already in.
    expect((await watch({ key })).reply).toMatchObject(denied);
    tv.close();
    expect((await watch({ resume: reply.resume })).reply).toMatchObject({ t: 'watching' });
    expect((await watch({ resume: 'made-up' })).reply).toMatchObject(denied);
  });

  it('sees the public lobby, follows updates, and can’t act', async () => {
    const code = await createLobby();
    const alice = await join(code, 'Alice');
    const tv = await connect(code);
    tv.send({ t: 'watch', protocol: 1, key: await tvKey(code) });
    const first = await tv.next();
    expect(first.t).toBe('watching');
    if (first.t !== 'watching') return;
    expect(first.lobby.you).toBe('spectator');
    expect(first.lobby.players.map((p) => p.name)).toEqual(['Alice']);
    // Not a player: the lobby still has one seat taken.
    await join(code, 'Bob');
    let update = await tv.next();
    while (update.t !== 'lobby' || update.lobby.players.length < 2) update = await tv.next();
    expect(update.lobby.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    // View-only: anything else is refused.
    tv.send({ t: 'rename', name: 'Mallory' });
    let err = await tv.next();
    while (err.t !== 'error') err = await tv.next();
    expect(err.message).toMatch(/TV mode only watches/);
    alice.send({ t: 'ping', clientTime: 1 });
  });

  it('tells players when a TV starts and stops watching', async () => {
    const code = await createLobby();
    const alice = await join(code, 'Alice');
    const tvOn = async (on: boolean) => {
      let m = await alice.next();
      while (m.t !== 'lobby' || m.lobby.tvOn !== on) m = await alice.next();
      return m.lobby.tvOn;
    };
    const watch = async () => {
      const tv = await connect(code);
      tv.send({ t: 'watch', protocol: 1, key: await tvKey(code) });
      expect(await tv.next()).toMatchObject({ t: 'watching', lobby: { tvOn: true } });
      return tv;
    };
    const tv = await watch();
    expect(await tvOn(true)).toBe(true);
    const second = await watch();
    // One of two leaving changes nothing; the last one does.
    tv.close();
    expect(await tvOn(true)).toBe(true);
    second.close();
    expect(await tvOn(false)).toBe(false);
  });

  it('allows only a few screens per lobby', async () => {
    const code = await createLobby();
    await join(code, 'Alice');
    for (let i = 0; i < 4; i++) {
      const tv = await connect(code);
      tv.send({ t: 'watch', protocol: 1, key: await tvKey(code) });
      expect((await tv.next()).t).toBe('watching');
    }
    const extra = await connect(code);
    extra.send({ t: 'watch', protocol: 1, key: await tvKey(code) });
    const res = await extra.next();
    expect(res).toMatchObject({ t: 'error', code: 'lobby_full' });
  });
});
