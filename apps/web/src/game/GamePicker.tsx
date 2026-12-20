import { GAME_TYPES, type ClientMessage, type LobbyView } from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { ModeArt } from './ModeArt';
import { MODES } from './modes';

/** The host's game tiles. One tap switches; each game keeps its own settings. */
export function GamePicker({
  lobby,
  send,
  label = 'Game',
}: {
  lobby: LobbyView;
  send: (msg: ClientMessage) => void;
  label?: string;
}) {
  return (
    <div className="game-picker" role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys}>
      {GAME_TYPES.map((type) => {
        const on = type === lobby.gameType;
        return (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={rovingTabIndex(on, true, false)}
            onClick={() => send({ t: 'updateSettings', gameType: type })}
          >
            <ModeArt type={type} />
            <span className="tile-name">{MODES[type].name}</span>
          </button>
        );
      })}
    </div>
  );
}
