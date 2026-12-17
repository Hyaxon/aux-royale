/**
 * Deterministic randomness for the game engine. Never use Math.random in game logic:
 * every draw comes from a seed so a game can be reproduced (and a host-entered seed
 * always yields the same songs for the same playlist).
 */

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** One element, or undefined for an empty array. */
  pick<T>(items: readonly T[]): T | undefined;
  /** New array with the items in random order (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[];
  /** `k` distinct items in random order (k is clamped to the array length). */
  sample<T>(items: readonly T[], k: number): T[];
}

/** cyrb128: hashes a string into four 32-bit seeds. */
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32: small, fast, well-distributed 32-bit generator. */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/**
 * Create a generator from a seed. Extra labels derive independent streams from the same seed,
 * e.g. `createRng(seed, 'draw')` vs `createRng(seed, 'turn-order')`, so adding a new random
 * decision never changes the songs an existing seed draws.
 */
export function createRng(seed: string, ...labels: (string | number)[]): Rng {
  const next = sfc32(...cyrb128([seed, ...labels].join('\u0000')));
  for (let i = 0; i < 12; i++) next(); // warm up

  const int = (min: number, max: number) => {
    if (max < min) throw new RangeError(`int(${min}, ${max})`);
    return min + Math.floor(next() * (max - min + 1));
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };

  return {
    next,
    int,
    pick: (items) => (items.length ? items[int(0, items.length - 1)] : undefined),
    shuffle,
    sample: <T>(items: readonly T[], k: number): T[] => {
      const n = Math.max(0, Math.min(Math.floor(k), items.length));
      const out = [...items];
      // Partial Fisher-Yates: only the first n positions need settling.
      for (let i = 0; i < n; i++) {
        const j = int(i, out.length - 1);
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out.slice(0, n);
    },
  };
}

/** Readable seeds (no look-alike characters) for when the host doesn't choose one. */
export const SEED_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const SEED_LENGTH = 8;

/** Turn random bytes (from crypto.getRandomValues on the server) into a seed string. */
export function seedFromBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < SEED_LENGTH; i++)
    out += SEED_ALPHABET[(bytes[i] ?? 0) % SEED_ALPHABET.length];
  return out;
}

/** Host-entered seeds: trimmed, case-insensitive, 1-32 characters. */
export function normalizeSeed(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  return s.length >= 1 && s.length <= 32 ? s : null;
}
