import { createLobby, DEFAULT_RATE_SETTINGS, type LobbyState } from '@aux-royale/shared';
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/lobby';

describe('migrate', () => {
  it('fills in settings added since the lobby was stored and keeps the rest', () => {
    const current = createLobby('ABCDE', { now: 1 });
    const oldSettings: Partial<LobbyState['rateSettings']> = {
      ...current.rateSettings,
      songCount: 7,
    };
    delete oldSettings.turnsPerPlayer;
    const old = { ...current, rateSettings: oldSettings } as unknown as LobbyState;
    const m = migrate(old);
    expect(m.rateSettings.songCount).toBe(7);
    expect(m.rateSettings.turnsPerPlayer).toBe(DEFAULT_RATE_SETTINGS.turnsPerPlayer);
    expect(m.code).toBe('ABCDE');
  });

  it('turns retired clip lengths (45s, 60s, Full) into 30s', () => {
    const current = createLobby('ABCDE', { now: 1 });
    const old = {
      ...current,
      rateSettings: { ...current.rateSettings, clipSeconds: 0 },
      whoSettings: { ...current.whoSettings, clipSeconds: 60 },
    } as LobbyState;
    const m = migrate(old);
    expect(m.rateSettings.clipSeconds).toBe(30);
    expect(m.whoSettings.clipSeconds).toBe(30);
    const kept = migrate({
      ...current,
      rateSettings: { ...current.rateSettings, clipSeconds: 15 },
    });
    expect(kept.rateSettings.clipSeconds).toBe(15);
  });

  it('drops a game stored in an older shape', () => {
    const old = {
      ...createLobby('ABCDE', { now: 1 }),
      game: { type: 'rate-playlist', phase: { kind: 'loading', url: 'x' } },
    } as unknown as LobbyState;
    expect(migrate(old).game).toBeNull();
  });
});

describe('migrate: player colors', () => {
  it('gives players stored before colors existed one each, in seat order', () => {
    const old = {
      ...createLobby('ABCD', { now: 1 }),
      players: [
        { id: 'a', name: 'Alice', sessionToken: 't', connected: true, joinedAt: 1 },
        { id: 'b', name: 'Bob', sessionToken: 't', connected: true, joinedAt: 2, color: 'teal' },
        { id: 'c', name: 'Carol', sessionToken: 't', connected: true, joinedAt: 3 },
      ],
    } as unknown as LobbyState;
    expect(migrate(old).players.map((p) => p.color)).toEqual(['green', 'teal', 'blue']);
  });
});
