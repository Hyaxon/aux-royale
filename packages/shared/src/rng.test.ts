import { describe, expect, it } from 'vitest';
import { createRng, normalizeSeed, seedFromBytes, SEED_LENGTH } from './rng';

const take = (seed: string, n: number, ...labels: string[]) => {
  const r = createRng(seed, ...labels);
  return Array.from({ length: n }, () => r.next());
};

describe('createRng', () => {
  it('is deterministic per seed and differs across seeds and labels', () => {
    expect(take('party', 5)).toEqual(take('party', 5));
    expect(take('party', 5)).not.toEqual(take('party2', 5));
    expect(take('party', 5, 'draw')).not.toEqual(take('party', 5, 'order'));
  });

  it('pins the output for a known seed so draws stay stable across releases', () => {
    const r = createRng('aux');
    expect([r.int(1, 100), r.int(1, 100), r.int(1, 100)]).toMatchInlineSnapshot(`
      [
        96,
        19,
        16,
      ]
    `);
  });

  it('produces floats in [0, 1) with a roughly uniform spread', () => {
    const r = createRng('spread');
    const buckets = Array(10).fill(0);
    for (let i = 0; i < 20_000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      buckets[Math.floor(x * 10)]++;
    }
    for (const b of buckets) expect(b).toBeGreaterThan(1_800);
  });

  it('int stays within inclusive bounds and hits both ends', () => {
    const r = createRng('bounds');
    const seen = new Set<number>();
    for (let i = 0; i < 2_000; i++) seen.add(r.int(3, 6));
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
    expect(() => r.int(5, 4)).toThrow(RangeError);
  });

  it('shuffle returns a permutation without mutating the input', () => {
    const input = Array.from({ length: 50 }, (_, i) => i);
    const out = createRng('s').shuffle(input);
    expect(out).not.toEqual(input);
    expect([...out].sort((a, b) => a - b)).toEqual(input);
    expect(input[0]).toBe(0);
  });

  it('sample returns k distinct items and clamps k', () => {
    const items = Array.from({ length: 30 }, (_, i) => `song${i}`);
    const r = createRng('sample');
    const s = r.sample(items, 10);
    expect(new Set(s).size).toBe(10);
    expect(s.every((x) => items.includes(x))).toBe(true);
    expect(r.sample(items, 99)).toHaveLength(30);
    expect(r.sample(items, -1)).toEqual([]);
    expect(createRng('x').sample(items, 5)).toEqual(createRng('x').sample(items, 5));
  });

  it('pick handles empty arrays', () => {
    expect(createRng('p').pick([])).toBeUndefined();
    expect(['a', 'b']).toContain(createRng('p').pick(['a', 'b']));
  });
});

describe('seeds', () => {
  it('formats random bytes into a readable seed', () => {
    const seed = seedFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
    expect(seed).toHaveLength(SEED_LENGTH);
    expect(seed).toMatch(/^[a-z2-9]+$/);
  });

  it('normalizes host-entered seeds', () => {
    expect(normalizeSeed('  Friday Night ')).toBe('friday night');
    expect(normalizeSeed('   ')).toBeNull();
    expect(normalizeSeed('x'.repeat(33))).toBeNull();
  });
});
