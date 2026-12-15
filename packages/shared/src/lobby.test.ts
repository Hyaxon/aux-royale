import { describe, expect, it } from 'vitest';
import {
  createLobby,
  HOST_GRACE_MS,
  nextDeadline,
  SEAT_TIMEOUT_MS,
  MAX_PLAYERS,
  normalizeName,
  projectLobby,
  reduceLobby,
  type LobbyAction,
  type LobbyState,
} from './lobby';

let clock = 1000;
const ctx = () => ({ now: clock++ });

function apply(state: LobbyState, action: LobbyAction): LobbyState {
  const r = reduceLobby(state, action, ctx());
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
}
function applyErr(state: LobbyState, action: LobbyAction) {
  const r = reduceLobby(state, action, ctx());
  if (r.ok) throw new Error('expected failure');
  return r.error.code;
}
const join = (s: LobbyState, id: string, name = id) =>
  apply(s, { type: 'join', playerId: id, sessionToken: `tok-${id}`, name });

/** Lobby with players a (host), b, c. */
const threePlayers = () => join(join(join(createLobby('ABCD', ctx()), 'a'), 'b'), 'c');

describe('join', () => {
  it('makes the first player host and keeps join order', () => {
    const s = threePlayers();
    expect(s.hostId).toBe('a');
    expect(s.players.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(s.players.every((p) => p.connected)).toBe(true);
  });

  it('normalizes names and rejects bad or duplicate ones', () => {
    const s = threePlayers();
    expect(normalizeName('  Jordan   Lee  ')).toBe('Jordan Lee');
    expect(applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: '   ' })).toBe(
      'invalid_name',
    );
    expect(
      applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: 'x'.repeat(21) }),
    ).toBe('invalid_name');
    expect(applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: 'B' })).toBe(
      'name_taken',
    );
  });

  it('enforces the player cap', () => {
    let s = createLobby('ABCD', ctx());
    for (let i = 0; i < MAX_PLAYERS; i++) s = join(s, `p${i}`);
    expect(applyErr(s, { type: 'join', playerId: 'x', sessionToken: 't', name: 'x' })).toBe(
      'lobby_full',
    );
  });
});

describe('connection state', () => {
  it('tracks disconnect and reconnect without removing the player', () => {
    let s = apply(threePlayers(), { type: 'disconnect', playerId: 'b' });
    const b = s.players.find((p) => p.id === 'b')!;
    expect(b.connected).toBe(false);
    expect(b.disconnectedAt).toBeTypeOf('number');
    s = apply(s, { type: 'reconnect', playerId: 'b' });
    expect(s.players.find((p) => p.id === 'b')).toMatchObject({ connected: true });
    expect(s.players.find((p) => p.id === 'b')!.disconnectedAt).toBeUndefined();
  });
});

describe('leave & host succession', () => {
  it('passes host to the earliest-joined connected player', () => {
    let s = apply(threePlayers(), { type: 'disconnect', playerId: 'b' });
    s = apply(s, { type: 'leave', playerId: 'a' });
    expect(s.hostId).toBe('c');
  });

  it('falls back to a disconnected player, then to nobody', () => {
    let s = apply(threePlayers(), { type: 'disconnect', playerId: 'b' });
    s = apply(s, { type: 'disconnect', playerId: 'c' });
    s = apply(s, { type: 'leave', playerId: 'a' });
    expect(s.hostId).toBe('b');
    s = apply(apply(s, { type: 'leave', playerId: 'b' }), { type: 'leave', playerId: 'c' });
    expect(s.hostId).toBeNull();
    expect(s.players).toEqual([]);
  });

  it('keeps the host when a non-host leaves', () => {
    expect(apply(threePlayers(), { type: 'leave', playerId: 'c' }).hostId).toBe('a');
  });
});

describe('rename', () => {
  it('allows changing case of your own name but not taking another', () => {
    const s = threePlayers();
    expect(apply(s, { type: 'rename', playerId: 'b', name: 'B' }).players[1]!.name).toBe('B');
    expect(applyErr(s, { type: 'rename', playerId: 'b', name: 'C' })).toBe('name_taken');
  });
});

describe('host-only actions', () => {
  it('lets the host kick and transfer host', () => {
    const s = threePlayers();
    expect(apply(s, { type: 'kick', by: 'a', target: 'b' }).players.map((p) => p.id)).toEqual([
      'a',
      'c',
    ]);
    expect(apply(s, { type: 'transferHost', by: 'a', target: 'c' }).hostId).toBe('c');
  });

  it('rejects non-hosts, self-targeting and unknown players', () => {
    const s = threePlayers();
    expect(applyErr(s, { type: 'kick', by: 'b', target: 'c' })).toBe('not_host');
    expect(applyErr(s, { type: 'transferHost', by: 'a', target: 'a' })).toBe('invalid_target');
    expect(applyErr(s, { type: 'kick', by: 'a', target: 'zzz' })).toBe('no_such_player');
  });
});

describe('projectLobby', () => {
  it('never exposes session tokens', () => {
    const view = projectLobby(threePlayers(), 'b');
    expect(JSON.stringify(view)).not.toContain('tok-');
    expect(view.you).toBe('b');
    expect(view.players.map((p) => p.isHost)).toEqual([true, false, false]);
  });
});

describe('tick: host grace and seat expiry', () => {
  const at = (s: LobbyState, now: number) => {
    const r = reduceLobby(s, { type: 'tick' }, { now });
    if (!r.ok) throw new Error(r.error.code);
    return r.state;
  };
  const disconnectAt = (s: LobbyState, id: string, now: number) => {
    const r = reduceLobby(s, { type: 'disconnect', playerId: id }, { now });
    if (!r.ok) throw new Error(r.error.code);
    return r.state;
  };

  it('keeps the host during the grace period, then hands over', () => {
    const s = disconnectAt(threePlayers(), 'a', 50_000);
    expect(nextDeadline(s)).toBe(50_000 + HOST_GRACE_MS);
    expect(at(s, 50_000 + HOST_GRACE_MS - 1).hostId).toBe('a');
    expect(at(s, 50_000 + HOST_GRACE_MS).hostId).toBe('b');
  });

  it('does not hand over if nobody else is online', () => {
    let s = disconnectAt(threePlayers(), 'b', 50_000);
    s = disconnectAt(s, 'c', 50_000);
    s = disconnectAt(s, 'a', 50_000);
    expect(at(s, 50_000 + HOST_GRACE_MS).hostId).toBe('a');
    expect(nextDeadline(s)).toBe(50_000 + SEAT_TIMEOUT_MS);
  });

  it('removes players whose seat timed out', () => {
    const s = disconnectAt(threePlayers(), 'c', 50_000);
    expect(at(s, 50_000 + SEAT_TIMEOUT_MS - 1).players).toHaveLength(3);
    expect(at(s, 50_000 + SEAT_TIMEOUT_MS).players.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('has no deadline when everyone is connected', () => {
    expect(nextDeadline(threePlayers())).toBeNull();
  });
});

describe('claimHost', () => {
  it('makes the claiming player host', () => {
    expect(apply(threePlayers(), { type: 'claimHost', playerId: 'c' }).hostId).toBe('c');
  });
  it('rejects unknown players', () => {
    expect(applyErr(threePlayers(), { type: 'claimHost', playerId: 'zzz' })).toBe('no_such_player');
  });
});
