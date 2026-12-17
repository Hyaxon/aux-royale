import { describe, expect, it } from 'vitest';
import { isAvatar } from './avatar';
import { rot13 } from './nameFilter';
import {
  createLobby,
  freeColor,
  PLAYER_COLORS,
  HIDDEN_SEED,
  HOST_GRACE_MS,
  isLobbyIdle,
  LOBBY_IDLE_MS,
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
    expect(normalizeName('Ri\u200bley\u202e')).toBe('Riley'); // zero-width space, RTL override
    expect(normalizeName('Bob\u0000\n')).toBe('Bob');
    expect(normalizeName('Ze\u0301\u0301\u0301\u0301\u0301')).toBe('Zé\u0301\u0301'); // no accent towers
    expect(normalizeName('Cafe\u0301')).toBe('Café'); // composed
    expect(normalizeName('🎧'.repeat(20))).toBe('🎧'.repeat(20)); // emoji count once
    expect(normalizeName('👩\u200d🎤')).toBe('👩\u200d🎤'); // joined emoji stay joined
    expect(normalizeName('\u200b\u200b')).toBeNull();
    expect(applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: '   ' })).toBe(
      'invalid_name',
    );
    expect(
      applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: 'x'.repeat(21) }),
    ).toBe('invalid_name');
    expect(applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: 'B' })).toBe(
      'name_taken',
    );
    // Really offensive names are refused on join and rename (words written ROT13 here).
    const bad = `DJ ${rot13('shpx')}`;
    expect(applyErr(s, { type: 'join', playerId: 'd', sessionToken: 't', name: bad })).toBe(
      'invalid_name',
    );
    expect(applyErr(s, { type: 'rename', playerId: 'a', name: bad })).toBe('invalid_name');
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

  it('removes away players after 10 seconds, the host included', () => {
    expect(SEAT_TIMEOUT_MS).toBe(10_000);
    let s = disconnectAt(threePlayers(), 'b', 50_000);
    s = disconnectAt(s, 'c', 50_000);
    s = disconnectAt(s, 'a', 50_000);
    expect(nextDeadline(s)).toBe(50_000 + SEAT_TIMEOUT_MS);
    expect(at(s, 50_000 + SEAT_TIMEOUT_MS - 1).hostId).toBe('a');
    const gone = at(s, 50_000 + SEAT_TIMEOUT_MS);
    expect(gone.players).toEqual([]);
    expect(gone.hostId).toBeNull();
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

describe('game settings and lifecycle', () => {
  it('lets only the host change settings and hides a custom seed from others', () => {
    const s = threePlayers();
    expect(applyErr(s, { type: 'updateSettings', by: 'b', rate: { songCount: 5 } })).toBe(
      'not_host',
    );
    const set = apply(s, { type: 'updateSettings', by: 'a', rate: { songCount: 5, seed: 'abc' } });
    expect(set.rateSettings.songCount).toBe(5);
    expect(projectLobby(set, 'a').rateSettings.seed).toBe('abc');
    expect(projectLobby(set, 'b').rateSettings.seed).toBe(HIDDEN_SEED);
  });

  it('starts a game, locks settings while it runs, and returns to the lobby on endGame', () => {
    let s = apply(threePlayers(), { type: 'startGame', by: 'a', generatedSeed: 'gen' });
    expect(s.game?.phase.kind).toBe('choosing');
    expect(applyErr(s, { type: 'updateSettings', by: 'a', rate: { songCount: 2 } })).toBe(
      'game_error',
    );
    expect(applyErr(s, { type: 'startGame', by: 'a', generatedSeed: 'x' })).toBe('game_error');
    const view = projectLobby(s, 'b').game;
    expect(view?.type === 'rate-playlist' && view.pickerId).toBe('a');
    s = apply(s, { type: 'endGame', by: 'a' });
    expect(s.game).toBeNull();
  });

  it('starts Who Picked It? and routes its actions to that game only', () => {
    let s = apply(threePlayers(), {
      type: 'updateSettings',
      by: 'a',
      gameType: 'who-picked',
      who: { picksPerPlayer: 2, seed: 'shh' },
    });
    expect(projectLobby(s, 'b').whoSettings.seed).toBe(HIDDEN_SEED);
    s = apply(s, { type: 'startGame', by: 'a', generatedSeed: 'x' });
    expect(s.game?.type).toBe('who-picked');
    expect(s.game?.phase.kind).toBe('submitting');
    expect(applyErr(s, { type: 'rate', by: 'a', index: 0, score: 5 })).toBe('game_error');
    expect(applyErr(s, { type: 'skip', by: 'a' })).toBe('game_error'); // nobody has picked yet
  });

  it('includes game deadlines in nextDeadline', () => {
    let s = apply(threePlayers(), { type: 'startGame', by: 'a', generatedSeed: 'gen' });
    const url = 'https://open.spotify.com/playlist/1Fh8wz098qGKlPmFZurvTw';
    s = apply(s, { type: 'submitPlaylist', by: 'a', url });
    const r = reduceLobby(
      s,
      {
        type: 'playlistLoaded',
        playerId: 'a',
        url,
        playlist: {
          source: 'spotify',
          id: 'p',
          name: 'P',
          totalItems: 30,
          truncated: false,
          tracks: Array.from({ length: 30 }, (_, i) => ({
            source: 'spotify' as const,
            id: `t${i}`,
            title: 'T',
            artists: [],
            durationMs: 1000,
          })),
        },
      },
      { now: 0 },
    );
    if (!r.ok) throw new Error(r.error.message);
    const phase = r.state.game!.phase;
    expect(phase.kind).toBe('playing');
    if (phase.kind === 'playing') expect(nextDeadline(r.state)).toBe(phase.endsAt);
  });
});

describe('idle lobbies', () => {
  const at = (now: number) => ({ now });

  it('records activity on player actions but not on ticks', () => {
    let s = createLobby('ABCD', at(0));
    let r = reduceLobby(s, { type: 'join', playerId: 'a', sessionToken: 't', name: 'A' }, at(500));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(s.lastActiveAt).toBe(500);
    r = reduceLobby(s, { type: 'tick' }, at(9_000));
    expect(r.ok && r.state.lastActiveAt).toBe(500);
  });

  it('counts as idle only when nobody is connected and the limit has passed', () => {
    let s = createLobby('ABCD', at(0));
    expect(nextDeadline(s)).toBe(LOBBY_IDLE_MS);
    expect(isLobbyIdle(s, LOBBY_IDLE_MS - 1)).toBe(false);
    expect(isLobbyIdle(s, LOBBY_IDLE_MS)).toBe(true);

    const r = reduceLobby(s, { type: 'join', playerId: 'a', sessionToken: 't', name: 'A' }, at(10));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(isLobbyIdle(s, 10 * LOBBY_IDLE_MS)).toBe(false); // someone is here

    const gone = reduceLobby(s, { type: 'disconnect', playerId: 'a' }, at(20));
    if (!gone.ok) throw new Error();
    expect(isLobbyIdle(gone.state, 20 + LOBBY_IDLE_MS)).toBe(true);
    expect(nextDeadline(gone.state)).toBe(20 + SEAT_TIMEOUT_MS); // seat expiry comes first
  });
});

describe('player colors', () => {
  it('hands out unused colors in order, honors a preference, and allows sharing', () => {
    let s = createLobby('ABCD', ctx());
    s = apply(s, { type: 'join', playerId: 'a', sessionToken: 'ta', name: 'Alice' });
    s = apply(s, { type: 'join', playerId: 'b', sessionToken: 'tb', name: 'Bob', color: 'green' });
    s = apply(s, { type: 'join', playerId: 'c', sessionToken: 'tc', name: 'Carol' });
    expect(s.players.map((p) => p.color)).toEqual(['green', 'green', 'blue']);
    s = apply(s, { type: 'setColor', playerId: 'a', color: 'pink' });
    expect(projectLobby(s, 'b').players.map((p) => p.color)).toEqual(['pink', 'green', 'blue']);
  });

  it('reuses colors once all are taken', () => {
    const players = PLAYER_COLORS.map((color) => ({ color }));
    expect(freeColor(players)).toBe(PLAYER_COLORS[0]);
    expect(freeColor(players.slice(1))).toBe(PLAYER_COLORS[0]);
  });
});

describe('player avatars', () => {
  it('keeps a valid avatar from joining, gives others a default, and lets players change theirs', () => {
    const mine = { base: 3, eyes: 2, mouth: 1, extra: 4 };
    let s = createLobby('ABCD', ctx());
    s = apply(s, { type: 'join', playerId: 'a', sessionToken: 'ta', name: 'Alice', avatar: mine });
    s = apply(s, {
      type: 'join',
      playerId: 'b',
      sessionToken: 'tb',
      name: 'Bob',
      avatar: { base: 99, eyes: 0, mouth: 0, extra: 0 },
    });
    expect(s.players[0]!.avatar).toEqual(mine);
    expect(isAvatar(s.players[1]!.avatar)).toBe(true);
    s = apply(s, { type: 'setAvatar', playerId: 'b', avatar: mine });
    expect(projectLobby(s, 'a').players[1]!.avatar).toEqual(mine);
    applyErr(s, {
      type: 'setAvatar',
      playerId: 'b',
      avatar: { base: -1, eyes: 0, mouth: 0, extra: 0 },
    });
  });
});

describe('Battle of the Bangers in a lobby', () => {
  it('starts from its settings and routes picks and votes to the bracket', () => {
    let s = threePlayers();
    s = apply(s, {
      type: 'updateSettings',
      by: 'a',
      gameType: 'bracket',
      bracket: { songsPerPlayer: 1, seed: 'fixed' },
    });
    expect(s.bracketSettings).toMatchObject({ songsPerPlayer: 1, seed: 'fixed' });
    s = apply(s, { type: 'startGame', by: 'a', generatedSeed: 'gen' });
    expect(s.game?.type).toBe('bracket');
    for (const id of ['a', 'b', 'c']) {
      const track = {
        source: 'spotify' as const,
        id: `t-${id}`,
        title: id,
        artists: ['x'],
        durationMs: 1000,
      };
      s = apply(s, { type: 'addPick', by: id, track });
      s = apply(s, { type: 'lockIn', by: id, locked: true });
    }
    const g = s.game;
    if (g?.type !== 'bracket' || g.phase.kind !== 'playing')
      throw new Error('bracket should be playing');
    s = apply(s, { type: 'bracketVote', by: 'b', match: g.phase.match, side: 'a' });
    // Who Picked It?'s vote doesn't apply here.
    expect(applyErr(s, { type: 'vote', by: 'b', index: 0, guessId: 'a' })).toBe('game_error');
    const view = projectLobby(s, 'b');
    expect(view.game?.type).toBe('bracket');
    expect(view.bracketSettings.songsPerPlayer).toBe(1);
  });
});
