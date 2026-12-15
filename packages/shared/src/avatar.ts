/**
 * A player's avatar, built from preset parts (no uploads, so nothing to moderate). Each part is an
 * index into a list of artwork the client draws; the body takes the player's color.
 * The web app's part lists must have exactly these lengths (a test checks).
 */
export const AVATAR_PARTS = { base: 10, eyes: 9, mouth: 8, extra: 12 } as const;
export type AvatarPart = keyof typeof AVATAR_PARTS;
export type Avatar = Record<AvatarPart, number>;
export const AVATAR_PART_NAMES = Object.keys(AVATAR_PARTS) as AvatarPart[];

export function isAvatar(x: unknown): x is Avatar {
  if (typeof x !== 'object' || x === null) return false;
  const a = x as Record<string, unknown>;
  return AVATAR_PART_NAMES.every((k) => {
    const v = a[k];
    return Number.isInteger(v) && (v as number) >= 0 && (v as number) < AVATAR_PARTS[k];
  });
}

/** Step one part forward or back, wrapping around. */
export function cycleAvatar(a: Avatar, part: AvatarPart, step: 1 | -1): Avatar {
  const n = AVATAR_PARTS[part];
  return { ...a, [part]: (a[part] + step + n) % n };
}

/**
 * A varied avatar for the n-th player (used when someone joins without one). Pure and
 * deterministic: steps through the parts at different rates so neighbors look different.
 */
export function defaultAvatar(n: number): Avatar {
  return {
    base: (n * 3) % AVATAR_PARTS.base,
    eyes: (n * 2) % AVATAR_PARTS.eyes,
    mouth: 1 + (n % (AVATAR_PARTS.mouth - 1)),
    extra: 0,
  };
}

/** A random avatar from any `random()` in [0, 1) (the client passes Math.random). */
export function randomAvatar(random: () => number): Avatar {
  const pick = (k: AvatarPart) => Math.floor(random() * AVATAR_PARTS[k]);
  return { base: pick('base'), eyes: pick('eyes'), mouth: pick('mouth'), extra: pick('extra') };
}
