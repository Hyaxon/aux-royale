import type { LobbyView } from '@aux-royale/shared';

/** What a player is up to right now. `done` and `waiting` drive the colors; `idle` is neutral. */
export interface PlayerStatus {
  label: string;
  tone: 'done' | 'waiting' | 'idle';
}

export interface ScoreRow {
  id: string;
  /** Score as shown (already formatted). */
  score: string;
  /** Points just earned on the revealed song, shown next to the score. */
  delta?: string;
  status?: PlayerStatus;
}

/** Away or gone: shown instead of anything else, since they can't act. */
export function presenceStatus(lobby: LobbyView, id: string): PlayerStatus | undefined {
  const p = lobby.players.find((x) => x.id === id);
  if (!p) return { label: 'Left', tone: 'idle' };
  if (!p.connected) return { label: 'Away', tone: 'idle' };
  return undefined;
}
