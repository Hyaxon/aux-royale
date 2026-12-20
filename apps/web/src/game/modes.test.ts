import { describe, expect, it } from 'vitest';
import { createLobby, projectLobby, reduceLobby, type LobbyState } from '@aux-royale/shared';
import { startProblem } from './modes';

const ctx = { now: 0 };
function lobbyOf(...names: string[]): LobbyState {
  return names.reduce(
    (state, name) => {
      const r = reduceLobby(
        state,
        { type: 'join', playerId: name, sessionToken: `t-${name}`, name },
        ctx,
      );
      if (!r.ok) throw new Error(r.error.message);
      return r.state;
    },
    createLobby('ABCDE', ctx),
  );
}
const view = (s: LobbyState, patch: Partial<LobbyState> = {}) =>
  projectLobby({ ...s, ...patch }, s.hostId!);

describe('startProblem', () => {
  it('asks for a second player in games that need one', () => {
    for (const gameType of ['who-picked', 'bracket', 'know-your-friends'] as const) {
      expect(startProblem(view(lobbyOf('Alice'), { gameType }))).toMatch(/at least 2 players/);
      expect(startProblem(view(lobbyOf('Alice', 'Bob'), { gameType }))).toBeNull();
    }
    expect(startProblem(view(lobbyOf('Alice')))).toBeNull();
  });

  it('asks whose playlist to use, also once that player has left', () => {
    const s = lobbyOf('Alice', 'Bob');
    const pick = (pickerId: string | null) =>
      view(s, { rateSettings: { ...s.rateSettings, pickerMode: 'player', pickerId } });
    expect(startProblem(pick(null))).toMatch(/whose playlist/);
    expect(startProblem(pick('Carol'))).toMatch(/whose playlist/);
    expect(startProblem(pick('Bob'))).toBeNull();
  });
});
