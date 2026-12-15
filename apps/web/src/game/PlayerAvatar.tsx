import { createContext, useContext, type ReactNode } from 'react';
import type { LobbyView, PlayerColor } from '@aux-royale/shared';
import { AvatarArt } from '../avatar/AvatarArt';

type Players = LobbyView['players'];
const PlayersContext = createContext<Players>([]);

export function PlayersProvider({ players, children }: { players: Players; children: ReactNode }) {
  return <PlayersContext.Provider value={players}>{children}</PlayersContext.Provider>;
}

const initial = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?';

/**
 * The player's avatar (or, for someone who left, a colored square with their initial). Decorative: the name is always shown next to
 * it, and the initial is drawn by CSS so it doesn't change the row's text.
 */
export function PlayerAvatar({ id }: { id: string }) {
  const p = useContext(PlayersContext).find((x) => x.id === id);
  if (p?.avatar) {
    return (
      <span className={`avatar has-art c-${p.color}`} aria-hidden>
        <AvatarArt avatar={p.avatar} color={p.color} size="100%" />
      </span>
    );
  }
  return <Swatch color={p?.color} letter={p ? initial(p.name) : ''} />;
}

/** A status dot in the player's color (used where a dot marks "done"). */
export function PlayerDot({ id }: { id: string }) {
  const p = useContext(PlayersContext).find((x) => x.id === id);
  return <span className={`dot ${p ? `c-${p.color}` : 'c-none'}`} aria-hidden />;
}

export function Swatch({
  color,
  letter = '',
}: {
  color: PlayerColor | undefined;
  letter?: string;
}) {
  return (
    <span
      className={`avatar ${color ? `c-${color}` : 'c-none'}`}
      data-initial={letter}
      aria-hidden
    />
  );
}
