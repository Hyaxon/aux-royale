import { useRef, useState } from 'react';
import { GAME_TYPES, type ClientMessage, type LobbyView } from '@aux-royale/shared';
import { GameRow } from './GameRow';

/**
 * The host's game picker: the current game, and the others in a list that opens on demand, so it
 * takes the same room however many games there are. Each game keeps its own settings.
 */
export function GamePicker({
  lobby,
  send,
}: {
  lobby: LobbyView;
  send: (msg: ClientMessage) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    current.current?.focus();
  };
  return (
    <div
      className="game-picker"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') close();
      }}
    >
      <GameRow
        ref={current}
        type={lobby.gameType}
        action={
          open ? (
            'Close'
          ) : (
            <>
              Change<span className="sr-only"> game</span>
            </>
          )
        }
        expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <ul className="game-list" aria-label="Other games">
          {GAME_TYPES.filter((type) => type !== lobby.gameType).map((type) => (
            <li key={type}>
              <GameRow
                type={type}
                onClick={() => {
                  send({ t: 'updateSettings', gameType: type });
                  close();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
