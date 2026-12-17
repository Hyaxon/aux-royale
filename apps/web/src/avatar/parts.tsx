/* eslint-disable react-refresh/only-export-components -- a data module of artwork, not a page component */
/**
 * Avatar artwork, drawn in code on a 100×100 canvas. Flat 2D shapes with a mock-3D finish: each
 * body is one smooth outline (generated from a polar function, so there are no seams or corners),
 * filled with a soft gradient and given light and dark rims by a filter in AvatarArt.
 * Faces are simple flat ovals with a small shine. Accessories are simple, mostly one color.
 */
import type { ReactNode } from 'react';

type Pt = [number, number];

export interface Anchors {
  /** Center x of the body and the face. */
  cx: number;
  /** Top and bottom of the body above/below the center line. */
  top: number;
  bottom: number;
  /** Face center and scale. */
  fy: number;
  fs: number;
  /** Half the body's width at eye level. */
  half: number;
}

export interface Fills {
  body: string;
  acc: string;
  gold: string;
}

export interface BasePart {
  name: string;
  anchors: Anchors;
  draw: (fill: string) => ReactNode;
}

export interface FacePart {
  name: string;
  draw: () => ReactNode;
}

export interface ExtraPart {
  name: string;
  draw: (a: Anchors, f: Fills) => ReactNode;
}

/* ----------------------------------------------------------------------------------------------
 * Smooth outlines
 * -------------------------------------------------------------------------------------------- */

/** A closed, smooth path through points (Catmull-Rom as cubic Béziers). */
function smoothPath(pts: Pt[]): string {
  const n = pts.length;
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % n]!;
    const p3 = pts[(i + 2) % n]!;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d}Z`;
}

interface PolarOpts {
  sx?: number;
  sy?: number;
  /** Adjust a point in unit space (u right, v up) before scaling. */
  post?: (p: Pt) => Pt;
  /** Face offset from the center (in units of R) and scale. */
  face?: { y: number; s: number };
}

/** A body outline r(θ)·R around (cx, cy), with its anchors measured from the outline. */
function polar(
  name: string,
  r: (t: number) => number,
  { sx = 1, sy = 1, post, face = { y: 0, s: 1 } }: PolarOpts = {},
): BasePart {
  const cx = 50;
  const cy = 58;
  const R = 33;
  const pts: Pt[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (i / 96) * Math.PI * 2;
    const k = r(t);
    let p: Pt = [Math.cos(t) * k * sx, Math.sin(t) * k * sy];
    if (post) p = post(p);
    pts.push([cx + p[0] * R, cy - p[1] * R]);
  }
  const near = (axis: 0 | 1, at: number, tol: number) =>
    pts.filter((p) => Math.abs(p[axis] - at) < tol);
  const ys = near(0, cx, 5).map((p) => p[1]);
  const fy = cy + face.y * R;
  const half = Math.max(...near(1, fy - 3, 4).map((p) => Math.abs(p[0] - cx)));
  const d = smoothPath(pts);
  return {
    name,
    anchors: { cx, top: Math.min(...ys), bottom: Math.max(...ys), fy, fs: face.s, half },
    draw: (fill) => <path d={d} fill={fill} />,
  };
}

const lobes =
  (n: number, a: number, phase = Math.PI / 2) =>
  (t: number) =>
    1 + a * Math.cos(n * (t - phase));
/** Round bumps with soft notches between them, like a cloud. */
const scallops =
  (n: number, a: number, phase = Math.PI / 2) =>
  (t: number) =>
    1 - a + 2 * a * Math.sqrt(Math.cos((n * (t - phase)) / 2) ** 2 + 0.02);
const superellipse = (n: number) => (t: number) =>
  (Math.abs(Math.cos(t)) ** n + Math.abs(Math.sin(t)) ** n) ** (-1 / n);

/* ----------------------------------------------------------------------------------------------
 * Bodies
 * -------------------------------------------------------------------------------------------- */

const NOTE_D = (() => {
  // An eighth note: head, stem and flag, as one outline drawn in pieces.
  return {
    head: { cx: 41, cy: 72, rx: 19, ry: 14.5 },
    stem: 'M55.5 70 V22',
    flag: 'M55.5 22 C64 26 72 32 70 46',
  };
})();

export const BASES: BasePart[] = [
  polar('Orb', () => 0.98),
  polar('Cloud', scallops(6, 0.08), { sx: 0.95, sy: 0.92 }),
  polar('Clover', scallops(4, 0.13, Math.PI / 4), { sx: 0.9, sy: 0.9 }),
  polar('Star', lobes(5, 0.16), { sx: 0.95, sy: 0.95, face: { y: 0.04, s: 0.85 } }),
  polar('Squircle', superellipse(4), { sx: 0.84, sy: 0.8 }),
  polar('Pill', superellipse(2.6), { sx: 0.62, sy: 1.02, face: { y: -0.16, s: 0.85 } }),
  polar('Egg', () => 1, {
    sx: 0.78,
    sy: 1,
    post: ([u, v]) => [u * (1 - 0.14 * v), v],
    face: { y: 0.04, s: 0.92 },
  }),
  polar('Gumdrop', () => 1, {
    sx: 0.98,
    sy: 0.9,
    post: ([u, v]) => [u, (v < 0 ? v * 0.55 : v) - 0.12],
    face: { y: 0.04, s: 0.95 },
  }),
  polar('Blob', (t) => 1 + 0.07 * Math.cos(3 * t + 0.6) + 0.05 * Math.sin(2 * t), {
    sx: 0.95,
    sy: 0.9,
  }),
  {
    name: 'Note',
    anchors: { cx: 41, top: 57.5, bottom: 86.5, fy: 73, fs: 0.68, half: 18 },
    draw: (fill) => (
      <>
        <path d={NOTE_D.stem} stroke={fill} strokeWidth="8" strokeLinecap="round" fill="none" />
        <path d={NOTE_D.flag} stroke={fill} strokeWidth="7" strokeLinecap="round" fill="none" />
        <ellipse
          cx={NOTE_D.head.cx}
          cy={NOTE_D.head.cy}
          rx={NOTE_D.head.rx}
          ry={NOTE_D.head.ry}
          transform={`rotate(-20 ${NOTE_D.head.cx} ${NOTE_D.head.cy})`}
          fill={fill}
        />
      </>
    ),
  },
];

/* ----------------------------------------------------------------------------------------------
 * Faces: drawn around (0, 0), eyes at (±9.5, -3), mouth at y = 8. AvatarArt scales them.
 * -------------------------------------------------------------------------------------------- */

const INK = '#18161a';
const EX = 9.5;
const EY = -3;
const line = { fill: 'none', stroke: INK, strokeWidth: 2.6, strokeLinecap: 'round' as const };

/** A flat oval eye with a small shine. */
const Eye = ({
  x,
  y = EY,
  w = 3.6,
  h = 4.8,
}: {
  x: number;
  y?: number;
  w?: number;
  h?: number;
}) => (
  <>
    <ellipse cx={x} cy={y} rx={w} ry={h} fill={INK} />
    <circle cx={x - w * 0.32} cy={y - h * 0.42} r={Math.max(0.9, w * 0.32)} fill="#fff" />
  </>
);

const lidUp = (x: number) => `M${x - 4} ${EY + 1.2} Q${x} ${EY - 4} ${x + 4} ${EY + 1.2}`;
const lidDown = (x: number) => `M${x - 4} ${EY - 1} Q${x} ${EY + 3.6} ${x + 4} ${EY - 1}`;

export const EYES: FacePart[] = [
  {
    name: 'Ovals',
    draw: () => (
      <>
        <Eye x={-EX} />
        <Eye x={EX} />
      </>
    ),
  },
  {
    name: 'Dots',
    draw: () => (
      <>
        <Eye x={-EX - 1} w={2.6} h={2.8} />
        <Eye x={EX + 1} w={2.6} h={2.8} />
      </>
    ),
  },
  {
    name: 'Big',
    draw: () => (
      <>
        <Eye x={-EX - 1} w={4.8} h={6.2} />
        <Eye x={EX + 1} w={4.8} h={6.2} />
      </>
    ),
  },
  {
    name: 'Happy',
    draw: () => (
      <>
        <path d={lidUp(-EX)} {...line} />
        <path d={lidUp(EX)} {...line} />
      </>
    ),
  },
  {
    name: 'Sleepy',
    draw: () => (
      <>
        <path d={lidDown(-EX)} {...line} />
        <path d={lidDown(EX)} {...line} />
      </>
    ),
  },
  {
    name: 'Wink',
    draw: () => (
      <>
        <Eye x={-EX} />
        <path d={lidUp(EX)} {...line} />
      </>
    ),
  },
  {
    name: 'Wide',
    draw: () => (
      <>
        <Eye x={-EX - 5} w={3.3} h={4.4} />
        <Eye x={EX + 5} w={3.3} h={4.4} />
      </>
    ),
  },
  { name: 'Cyclops', draw: () => <Eye x={0} y={EY - 1} w={6} h={7.4} /> },
  // Added later: keep new eyes at the end so saved avatars keep theirs.
  {
    name: 'Plain',
    draw: () => (
      <>
        <circle cx={-EX} cy={EY} r={2.7} fill={INK} />
        <circle cx={EX} cy={EY} r={2.7} fill={INK} />
      </>
    ),
  },
  {
    name: 'X X',
    draw: () => (
      <>
        {[-EX, EX].map((x) => (
          <path
            key={x}
            d={`M${x - 3} ${EY - 3} L${x + 3} ${EY + 3} M${x + 3} ${EY - 3} L${x - 3} ${EY + 3}`}
            {...line}
          />
        ))}
      </>
    ),
  },
  {
    name: 'Dashes',
    draw: () => (
      <>
        <path d={`M${-EX - 3.5} ${EY} H${-EX + 3.5}`} {...line} />
        <path d={`M${EX - 3.5} ${EY} H${EX + 3.5}`} {...line} />
      </>
    ),
  },
  {
    name: 'Squint',
    draw: () => (
      <>
        <path
          d={`M${-EX - 3} ${EY - 3.5} L${-EX + 3} ${EY} L${-EX - 3} ${EY + 3.5}`}
          {...line}
          strokeLinejoin="round"
        />
        <path
          d={`M${EX + 3} ${EY - 3.5} L${EX - 3} ${EY} L${EX + 3} ${EY + 3.5}`}
          {...line}
          strokeLinejoin="round"
        />
      </>
    ),
  },
  {
    name: 'Rings',
    draw: () => (
      <>
        <circle cx={-EX} cy={EY} r={3.6} {...line} strokeWidth={2.3} />
        <circle cx={EX} cy={EY} r={3.6} {...line} strokeWidth={2.3} />
      </>
    ),
  },
  {
    name: 'Hearts',
    draw: () => (
      <>
        {[-EX, EX].map((x) => (
          <path
            key={x}
            d={`M${x} ${EY + 3.6} C${x - 6.5} ${EY - 0.6} ${x - 3.6} ${EY - 5.6} ${x} ${EY - 2.4} C${x + 3.6} ${EY - 5.6} ${x + 6.5} ${EY - 0.6} ${x} ${EY + 3.6} Z`}
            fill="#e5486b"
            stroke="#e5486b"
            strokeWidth={0.8}
            strokeLinejoin="round"
          />
        ))}
      </>
    ),
  },
  {
    name: 'Stars',
    draw: () => (
      <>
        {[-EX, EX].map((x) => (
          <path
            key={x}
            d={starPath(x, EY, 4.4, 1.9)}
            fill={INK}
            stroke={INK}
            strokeWidth={1.1}
            strokeLinejoin="round"
          />
        ))}
      </>
    ),
  },
  {
    name: 'Side-eye',
    draw: () => (
      <>
        {[-EX, EX].map((x) => (
          <g key={x}>
            <circle cx={x + 1.6} cy={EY + 0.6} r={2.4} fill={INK} />
            <path d={`M${x - 4} ${EY - 1.6} H${x + 4}`} {...line} strokeWidth={2.2} />
          </g>
        ))}
      </>
    ),
  },
];

/** A five-pointed star centered on (cx, cy). */
function starPath(cx: number, cy: number, outer: number, inner: number): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${pts.join(' L')} Z`;
}

const MY = 8;

export const MOUTHS: FacePart[] = [
  { name: 'None', draw: () => null },
  {
    name: 'Smile',
    draw: () => <path d={`M-4.5 ${MY - 1} Q0 ${MY + 3.6} 4.5 ${MY - 1}`} {...line} />,
  },
  {
    name: 'Open',
    draw: () => (
      <>
        <path
          d={`M-4.5 ${MY - 1.5} H4.5 Q4.5 ${MY + 4.5} 0 ${MY + 4.5} Q-4.5 ${MY + 4.5} -4.5 ${MY - 1.5} Z`}
          fill={INK}
          strokeLinejoin="round"
          stroke={INK}
          strokeWidth="1.5"
        />
        <path
          d={`M-2.6 ${MY + 3} Q0 ${MY + 1} 2.6 ${MY + 3} Q1.6 ${MY + 4.6} 0 ${MY + 4.6} Q-1.6 ${MY + 4.6} -2.6 ${MY + 3} Z`}
          fill="#ff7f9a"
        />
      </>
    ),
  },
  { name: 'Oh', draw: () => <ellipse cx="0" cy={MY + 0.5} rx="2.3" ry="2.9" fill={INK} /> },
  {
    name: 'Cat',
    draw: () => (
      <path
        d={`M-5 ${MY - 1} Q-2.5 ${MY + 2.5} 0 ${MY - 0.5} Q2.5 ${MY + 2.5} 5 ${MY - 1}`}
        {...line}
      />
    ),
  },
  {
    name: 'Smirk',
    draw: () => <path d={`M-4 ${MY + 0.5} Q1 ${MY + 1.5} 4.5 ${MY - 2}`} {...line} />,
  },
];

/* ----------------------------------------------------------------------------------------------
 * Extras. `a` gives the body's anchors; fills are gradient urls from AvatarArt.
 * -------------------------------------------------------------------------------------------- */

const eyeX = (a: Anchors, side: -1 | 1) => a.cx + side * EX * a.fs;
const eyeY = (a: Anchors) => a.fy + EY * a.fs;

export const EXTRAS: ExtraPart[] = [
  { name: 'None', draw: () => null },
  {
    name: 'Headphones',
    draw: (a, f) => {
      const w = a.half + 2;
      const y = eyeY(a) + 2;
      return (
        <>
          <path
            d={`M${a.cx - w} ${y} C${a.cx - w} ${a.top - 14} ${a.cx + w} ${a.top - 14} ${a.cx + w} ${y}`}
            fill="none"
            stroke={f.acc}
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <rect x={a.cx - w - 5} y={y - 8} width="10" height="16" rx="5" fill={f.acc} />
          <rect x={a.cx + w - 5} y={y - 8} width="10" height="16" rx="5" fill={f.acc} />
        </>
      );
    },
  },
  {
    name: 'Bow tie',
    draw: (a, f) => {
      const y = a.bottom - 7;
      const x = a.cx;
      return (
        <g fill={f.acc}>
          <path
            d={`M${x} ${y} C${x - 4} ${y - 7} ${x - 13} ${y - 7} ${x - 13} ${y} C${x - 13} ${y + 7} ${x - 4} ${y + 7} ${x} ${y} Z`}
          />
          <path
            d={`M${x} ${y} C${x + 4} ${y - 7} ${x + 13} ${y - 7} ${x + 13} ${y} C${x + 13} ${y + 7} ${x + 4} ${y + 7} ${x} ${y} Z`}
          />
          <circle cx={x} cy={y} r="3.2" />
        </g>
      );
    },
  },
  {
    name: 'Bowler',
    draw: (a, f) => (
      <g fill={f.acc}>
        <path
          d={`M${a.cx - 12} ${a.top + 2} C${a.cx - 12} ${a.top - 16} ${a.cx + 12} ${a.top - 16} ${a.cx + 12} ${a.top + 2} Z`}
        />
        <ellipse cx={a.cx} cy={a.top + 2} rx="19" ry="4" />
      </g>
    ),
  },
  {
    name: 'Beanie',
    draw: (a, f) => (
      <g fill={f.acc}>
        <circle cx={a.cx} cy={a.top - 13} r="4" />
        <path
          d={`M${a.cx - 17} ${a.top + 5} C${a.cx - 17} ${a.top - 16} ${a.cx + 17} ${a.top - 16} ${a.cx + 17} ${a.top + 5} Z`}
        />
        <rect x={a.cx - 19} y={a.top + 1} width="38" height="8" rx="4" />
      </g>
    ),
  },
  {
    name: 'Beret',
    draw: (a, f) => (
      <g fill={f.acc} transform={`rotate(-12 ${a.cx} ${a.top})`}>
        <ellipse cx={a.cx + 3} cy={a.top + 1} rx="19" ry="7" />
        <rect x={a.cx + 1.5} y={a.top - 10} width="3" height="5" rx="1.5" />
      </g>
    ),
  },
  {
    name: 'Crown',
    draw: (a, f) => {
      const y = a.top + 3;
      const x = a.cx;
      return (
        <g fill={f.gold}>
          <path
            d={`M${x - 14} ${y} L${x - 15} ${y - 14} L${x - 7} ${y - 7} L${x} ${y - 17} L${x + 7} ${y - 7} L${x + 15} ${y - 14} L${x + 14} ${y} Z`}
            stroke={f.gold}
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle cx={x - 15} cy={y - 15} r="2.4" />
          <circle cx={x} cy={y - 18} r="2.4" />
          <circle cx={x + 15} cy={y - 15} r="2.4" />
        </g>
      );
    },
  },
  {
    name: 'Party hat',
    draw: (a) => (
      <g transform={`rotate(12 ${a.cx} ${a.top})`}>
        <path
          d={`M${a.cx} ${a.top - 22} L${a.cx + 10} ${a.top + 3} Q${a.cx} ${a.top + 6} ${a.cx - 10} ${a.top + 3} Z`}
          fill="#ff8fb5"
          stroke="#ff8fb5"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <circle cx={a.cx} cy={a.top - 23} r="3.6" fill="#ffd45e" />
      </g>
    ),
  },
  {
    name: 'Halo',
    draw: (a, f) => (
      <ellipse
        cx={a.cx}
        cy={a.top - 8}
        rx="15"
        ry="4.2"
        fill="none"
        stroke={f.gold}
        strokeWidth="3.4"
      />
    ),
  },
  {
    name: 'Glasses',
    draw: (a, f) => {
      const r = 6.4 * a.fs;
      const y = eyeY(a);
      return (
        <g fill="none" stroke={f.acc} strokeWidth={2.2}>
          <circle cx={eyeX(a, -1)} cy={y} r={r} />
          <circle cx={eyeX(a, 1)} cy={y} r={r} />
          <path
            d={`M${eyeX(a, -1) + r} ${y - 0.5} Q${a.cx} ${y - 2.5} ${eyeX(a, 1) - r} ${y - 0.5}`}
          />
        </g>
      );
    },
  },
  {
    name: 'Shades',
    draw: (a) => {
      const y = eyeY(a);
      const w = 7.8 * a.fs;
      const h = 5.6 * a.fs;
      const lens = (x: number) =>
        `M${x - w} ${y - h} H${x + w} Q${x + w} ${y + h * 1.1} ${x} ${y + h * 1.1} Q${x - w} ${y + h * 1.1} ${x - w} ${y - h} Z`;
      return (
        <g fill={INK} stroke={INK} strokeWidth="1.5" strokeLinejoin="round">
          <path d={lens(eyeX(a, -1) - 0.5)} />
          <path d={lens(eyeX(a, 1) + 0.5)} />
          <path d={`M${eyeX(a, -1)} ${y - h + 0.6} H${eyeX(a, 1)}`} strokeWidth="2.2" />
          <path
            d={`M${eyeX(a, -1) - w * 0.5} ${y - h * 0.4} l2.4 0`}
            stroke="#fff"
            strokeOpacity="0.6"
            strokeLinecap="round"
          />
          <path
            d={`M${eyeX(a, 1) - w * 0.5} ${y - h * 0.4} l2.4 0`}
            stroke="#fff"
            strokeOpacity="0.6"
            strokeLinecap="round"
          />
        </g>
      );
    },
  },
  {
    name: 'Music note',
    draw: (a, f) => {
      const x = Math.min(88, a.cx + a.half + 4);
      const y = a.top + 8;
      return (
        <g fill={f.acc} stroke={f.acc} strokeLinecap="round">
          <ellipse
            cx={x - 4}
            cy={y}
            rx="4.6"
            ry="3.5"
            transform={`rotate(-20 ${x - 4} ${y})`}
            stroke="none"
          />
          <path
            d={`M${x} ${y - 1} V${y - 17} Q${x + 6} ${y - 14} ${x + 6} ${y - 8}`}
            fill="none"
            strokeWidth="2"
          />
        </g>
      );
    },
  },
  {
    name: 'Notes',
    draw: (a, f) => {
      const x = Math.min(80, a.cx + a.half - 4);
      const y = a.top + 4;
      return (
        <g fill={f.acc} stroke={f.acc} strokeLinecap="round" strokeLinejoin="round">
          <ellipse
            cx={x - 3.6}
            cy={y}
            rx="4"
            ry="3"
            transform={`rotate(-20 ${x - 3.6} ${y})`}
            stroke="none"
          />
          <ellipse
            cx={x + 8.4}
            cy={y - 3}
            rx="4"
            ry="3"
            transform={`rotate(-20 ${x + 8.4} ${y - 3})`}
            stroke="none"
          />
          <path
            d={`M${x} ${y - 1} V${y - 15} L${x + 12} ${y - 18} V${y - 4}`}
            fill="none"
            strokeWidth="2"
          />
          <path d={`M${x} ${y - 15} L${x + 12} ${y - 18}`} fill="none" strokeWidth="3.6" />
        </g>
      );
    },
  },
  {
    name: 'Flower',
    draw: (a) => {
      const x = a.cx + Math.min(a.half, 22) * 0.62;
      const y = a.top + 5;
      return (
        <g>
          {[0, 1, 2, 3, 4].map((i) => {
            const t = (i / 5) * Math.PI * 2 - Math.PI / 2;
            return (
              <circle
                key={i}
                cx={x + Math.cos(t) * 4.2}
                cy={y + Math.sin(t) * 4.2}
                r="3.6"
                fill="#ff8fb5"
              />
            );
          })}
          <circle cx={x} cy={y} r="2.8" fill="#ffd45e" />
        </g>
      );
    },
  },
  {
    name: 'Blush',
    draw: (a) => (
      <g fill="#ff7f9a" opacity="0.45">
        <ellipse
          cx={a.cx - (EX + 6) * a.fs}
          cy={a.fy + 3.5 * a.fs}
          rx={4.2 * a.fs}
          ry={2.4 * a.fs}
        />
        <ellipse
          cx={a.cx + (EX + 6) * a.fs}
          cy={a.fy + 3.5 * a.fs}
          rx={4.2 * a.fs}
          ry={2.4 * a.fs}
        />
      </g>
    ),
  },
];

/** Extras that sit on the face (drawn with it, after the volume shading). */
export const FACE_EXTRAS = new Set(['Glasses', 'Shades', 'Blush']);
