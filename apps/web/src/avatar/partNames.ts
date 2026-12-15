import type { PlayerColor } from '@aux-royale/shared';

/** Part names shown in the avatar builder, in the same order as the 3D parts in render3d.ts. */
export const PART_NAMES = {
  base: ['Orb', 'Cube', 'Capsule', 'Blob', 'Cone', 'Star', 'Pebble', 'Cloud', 'Egg', 'Clover'],
  eyes: ['Dots', 'Big', 'Happy', 'Sleepy', 'Wink', 'Shocked', 'Fierce', 'Cyclops', 'Sparkle'],
  mouth: ['None', 'Smile', 'Grin', 'Oh', 'Flat', 'Cat', 'Tongue', 'Smirk'],
  extra: [
    'None',
    'Glasses',
    'Shades',
    'Headphones',
    'Crown',
    'Party hat',
    'Halo',
    'Horns',
    'Bow',
    'Blush',
    'Mustache',
    'Monocle',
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
