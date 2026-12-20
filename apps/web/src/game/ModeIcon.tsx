import type { ReactNode } from 'react';
import type { GameType } from '@aux-royale/shared';

/** Line icons on a 24×24 grid. */
const ICONS: Record<GameType, ReactNode> = {
  // Ratings of different heights.
  'rate-playlist': <path d="M5 19v-5M10 19V9M15 19v-7M20 19V5" />,
  // A question mark.
  'who-picked': <path d="M8 9a4 4 0 1 1 6 3.5c-1.4.8-2 1.5-2 3M12 19.5v.01" />,
  // Two into one.
  bracket: <path d="M4 6h6v12H4M10 12h10" />,
  // A ranked list, longest first.
  'know-your-friends': <path d="M4 6h16M4 12h11M4 18h6" />,
};

/** A game's icon in a square the size of playlist artwork. Decorative: its name is next to it. */
export function ModeIcon({ type }: { type: GameType }) {
  return (
    <span className="mode-icon" aria-hidden>
      <svg viewBox="0 0 24 24" focusable="false">
        {ICONS[type]}
      </svg>
    </span>
  );
}
