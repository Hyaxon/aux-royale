export const PROTOCOL_VERSION = 1;

export const GAME_TYPES = ['rate-playlist', 'who-picked'] as const;
export type GameType = (typeof GAME_TYPES)[number];

/** Clamp an integer into an inclusive range. Small pure helper to prove the toolchain. */
export function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
