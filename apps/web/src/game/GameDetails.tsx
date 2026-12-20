import type { LobbyView } from '@aux-royale/shared';
import { MODES } from './modes';

/** The chosen game's settings, readable by everyone, so players can ask the host for changes. */
export function GameDetails({ lobby }: { lobby: LobbyView }) {
  return (
    <dl className="game-details">
      {MODES[lobby.gameType].details(lobby).map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
