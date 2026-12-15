import type { PlayerColor } from '@aux-royale/shared';

/** Part names shown in the avatar builder, in the same order as the 3D parts in render3d.ts. */
export const PART_NAMES = {
  base: ['Orb', 'Cloud', 'Clover', 'Star', 'Squircle', 'Pill', 'Egg', 'Gumdrop', 'Blob', 'Note'],
  eyes: [
    'Ovals',
    'Dots',
    'Big',
    'Happy',
    'Sleepy',
    'Wink',
    'Wide',
    'Cyclops',
    'Plain',
    'X X',
    'Dashes',
    'Squint',
    'Rings',
    'Hearts',
    'Stars',
    'Side-eye',
  ],
  mouth: ['None', 'Smile', 'Open', 'Oh', 'Cat', 'Smirk'],
  extra: [
    'None',
    'Headphones',
    'Bow tie',
    'Bowler',
    'Beanie',
    'Beret',
    'Crown',
    'Party hat',
    'Halo',
    'Glasses',
    'Shades',
    'Music note',
    'Notes',
    'Flower',
    'Blush',
  ],
};

/** Player colors as hex, for the 3D renderer (keep in step with the .c-* classes in index.css). */
export const PLAYER_HEX: Record<PlayerColor, string> = {
  green: '#1fc85a',
  blue: '#5ba4ff',
  orange: '#ff9f43',
  pink: '#ff7ac0',
  purple: '#b39dff',
  yellow: '#f5c451',
  teal: '#2dd4bf',
  red: '#ff7b7b',
};
