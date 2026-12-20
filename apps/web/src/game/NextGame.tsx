import type { ClientMessage, LobbyView } from '@aux-royale/shared';
import { GamePicker } from './GamePicker';
import { MODES, startProblem } from './modes';

/** Under the results, for the host: go again, switch to another game, or head back to the lobby. */
export function NextGame({
  lobby,
  send,
}: {
  lobby: LobbyView;
  send: (msg: ClientMessage) => void;
}) {
  const mode = MODES[lobby.gameType];
  const problem = startProblem(lobby);
  const again = lobby.game?.type === lobby.gameType;
  return (
    <section className="card next-game" aria-labelledby="next-game">
      <h2 id="next-game">Next game</h2>
      <GamePicker lobby={lobby} send={send} label="Next game" />
      <p className={problem ? 'start-note problem' : 'start-note'} role="status">
        {problem ?? mode.summary(lobby).join(' · ')}
      </p>
      <div className="host-actions">
        <button
          className="btn primary"
          disabled={problem !== null}
          onClick={() => send({ t: 'startGame' })}
        >
          {again ? 'Play again' : `Play ${mode.name}`}
        </button>
        <button className="btn" onClick={() => send({ t: 'endGame' })}>
          Back to lobby
        </button>
      </div>
    </section>
  );
}
