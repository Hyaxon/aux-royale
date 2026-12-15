import { useId } from 'react';
import type { Avatar, PlayerColor } from '@aux-royale/shared';
import { PLAYER_HEX } from './partNames';
import { BASES, EXTRAS, EYES, FACE_EXTRAS, MOUTHS } from './parts';

/** Mix two hex colors; t = 0 gives a, t = 1 gives b. */
function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i]! - v) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * A player's avatar: flat shapes with a mock-3D finish. A soft gradient gives the form, and a
 * filter adds a light rim on the top left and a dark rim on the bottom right, for any outline.
 */
export function AvatarArt({
  avatar,
  color,
  size,
}: {
  avatar: Avatar;
  color: PlayerColor;
  size?: number | string;
}) {
  const p = `av${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const hex = mix(PLAYER_HEX[color], '#808080', 0.12);
  const base = BASES[avatar.base] ?? BASES[0]!;
  const eyes = EYES[avatar.eyes] ?? EYES[0]!;
  const mouth = MOUTHS[avatar.mouth] ?? MOUTHS[0]!;
  const extra = EXTRAS[avatar.extra] ?? EXTRAS[0]!;
  const a = base.anchors;
  const fills = { body: `url(#${p}-b)`, acc: `url(#${p}-a)`, gold: `url(#${p}-g)` };
  const onFace = FACE_EXTRAS.has(extra.name);
  const grad = (id: string, hi: string, mid: string, lo: string, space?: boolean) => (
    <radialGradient
      id={`${p}-${id}`}
      {...(space
        ? // Bodies: one gradient across the canvas (works for any outline, even thin strokes).
          { gradientUnits: 'userSpaceOnUse', cx: 38, cy: 36, r: 62 }
        : { cx: 0.36, cy: 0.3, r: 0.8 })}
    >
      <stop offset="0" stopColor={hi} />
      <stop offset="0.55" stopColor={mid} />
      <stop offset="1" stopColor={lo} />
    </radialGradient>
  );
  const volume = (id: string, blur: number, shift: number) => (
    <filter id={`${p}-${id}`} x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation={blur} result="b" />
      <feOffset in="b" dx={-shift} dy={-shift} result="bd" />
      <feComposite in="SourceAlpha" in2="bd" operator="arithmetic" k2="1" k3="-1" result="rd" />
      <feFlood floodColor="#000" floodOpacity="0.22" />
      <feComposite in2="rd" operator="in" result="dark" />
      <feOffset in="b" dx={shift * 0.8} dy={shift * 0.8} result="bl" />
      <feComposite in="SourceAlpha" in2="bl" operator="arithmetic" k2="1" k3="-1" result="rl" />
      <feFlood floodColor="#fff" floodOpacity="0.3" />
      <feComposite in2="rl" operator="in" result="light" />
      <feMerge>
        <feMergeNode in="SourceGraphic" />
        <feMergeNode in="dark" />
        <feMergeNode in="light" />
      </feMerge>
    </filter>
  );
  return (
    <svg
      className="avatar-art"
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden
      focusable="false"
    >
      <defs>
        {grad('b', mix(hex, '#ffffff', 0.28), hex, mix(hex, '#000000', 0.2), true)}
        {grad('a', '#4a4a50', '#2c2c31', '#1c1c20')}
        {grad('g', '#ffe9a3', '#f2c14e', '#c9922a')}
        {volume('v', 5, 3.5)}
        {volume('vs', 1.6, 1.2)}
        <filter id={`${p}-sh`} x="-50%" y="-200%" width="200%" height="500%">
          <feGaussianBlur stdDeviation="2.4" />
        </filter>
      </defs>
      <ellipse
        cx={a.cx}
        cy={a.bottom + 3}
        rx={24}
        ry={3.6}
        fill="#000"
        opacity="0.35"
        filter={`url(#${p}-sh)`}
      />
      <g filter={`url(#${p}-v)`}>{base.draw(fills.body)}</g>
      <g transform={`translate(${a.cx} ${a.fy}) scale(${a.fs})`}>
        {eyes.draw()}
        {mouth.draw()}
      </g>
      {onFace ? extra.draw(a, fills) : <g filter={`url(#${p}-vs)`}>{extra.draw(a, fills)}</g>}
    </svg>
  );
}
