import type { ReactNode } from 'react';
import type { Avatar, GameType, PlayerColor } from '@aux-royale/shared';
import { AvatarArt } from '../avatar/AvatarArt';

/** A character in a scene: where it stands (percent of the scene) and what it looks like. */
interface Figure {
  avatar: Avatar;
  color: PlayerColor;
  x: number;
  y: number;
  width: number;
  /** Only the outline shows. */
  mystery?: boolean;
}

interface Scene {
  /** Drawn behind the characters, on a 160×100 canvas. Neutral (`currentColor`), with one green accent. */
  back: ReactNode;
  figures: Figure[];
  front?: ReactNode;
}

const SCENES: Record<GameType, Scene> = {
  // Someone listening closely next to a climbing row of ratings.
  'rate-playlist': {
    back: (
      <g fill="currentColor">
        {[18, 30, 24, 42, 58].map((h, i) => (
          <rect
            key={i}
            x={84 + i * 13}
            y={84 - h}
            width="9"
            height={h}
            rx="2"
            className={i === 4 ? 'accent' : undefined}
          />
        ))}
      </g>
    ),
    figures: [
      { avatar: { base: 6, eyes: 3, mouth: 1, extra: 1 }, color: 'green', x: 7, y: 16, width: 45 },
    ],
  },
  // Two players giving nothing away, and the one everybody is trying to place.
  'who-picked': {
    back: null,
    figures: [
      { avatar: { base: 4, eyes: 15, mouth: 5, extra: 0 }, color: 'pink', x: 4, y: 35, width: 33 },
      { avatar: { base: 2, eyes: 15, mouth: 4, extra: 4 }, color: 'blue', x: 63, y: 35, width: 33 },
      {
        avatar: { base: 3, eyes: 8, mouth: 0, extra: 0 },
        color: 'purple',
        x: 27,
        y: 11,
        width: 46,
        mystery: true,
      },
    ],
    front: (
      <text
        x="80"
        y="66"
        textAnchor="middle"
        fontSize="26"
        fontWeight="800"
        className="accent"
        fontFamily="inherit"
      >
        ?
      </text>
    ),
  },
  // Two contenders, and a bracket that leads to one crown.
  bracket: {
    back: (
      <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round">
        <path d="M34 42V31H126V42M80 31V24" />
        <path d="M70 21V9l5 5 5-7 5 7 5-5v12z" className="accent" stroke="none" />
      </g>
    ),
    figures: [
      {
        avatar: { base: 3, eyes: 11, mouth: 5, extra: 0 },
        color: 'orange',
        x: 3,
        y: 38,
        width: 37,
      },
      { avatar: { base: 1, eyes: 11, mouth: 2, extra: 0 }, color: 'teal', x: 60, y: 38, width: 37 },
    ],
  },
};

/** A game's picture: a small scene with the same characters players use. Purely decorative. */
export function ModeArt({ type }: { type: GameType }) {
  const { back, figures, front } = SCENES[type];
  return (
    <span className="mode-art" aria-hidden>
      <span className="scene">
        <svg viewBox="0 0 160 100" focusable="false">
          {back}
        </svg>
        {figures.map((f, i) => (
          <span
            key={i}
            className={f.mystery ? 'figure mystery' : 'figure'}
            style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%` }}
          >
            <AvatarArt avatar={f.avatar} color={f.color} size="100%" />
          </span>
        ))}
        {front && (
          <svg viewBox="0 0 160 100" focusable="false">
            {front}
          </svg>
        )}
      </span>
    </span>
  );
}
