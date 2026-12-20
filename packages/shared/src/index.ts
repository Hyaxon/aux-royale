export * from './constants';
export * from './lobby';
export * from './protocol';

/** Clamp an integer into an inclusive range. */
export function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
export * from './music/links';
export * from './music/types';
export * from './rng';
export * from './standings';
export * from './games/awards';
export * from './games/rate';
export * from './games/who';
export * from './games/bracket';
export * from './games/frequency';
export * from './avatar';
export { isNameAllowed, NAME_NOT_ALLOWED } from './nameFilter';
