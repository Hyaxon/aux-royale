import { describe, expect, it } from 'vitest';
import { standingsChange } from './standings';

describe('standingsChange', () => {
  it('gives points gained and places moved', () => {
    const change = standingsChange(
      { scores: { a: 5, b: 4, c: 1 }, ranking: ['a', 'b', 'c'] },
      { scores: { a: 5, b: 6, c: 8.3 }, ranking: ['c', 'b', 'a'] },
    );
    expect(change).toEqual({
      a: { points: 0, places: -2 },
      b: { points: 2, places: 0 },
      c: { points: 7.3, places: 2 },
    });
  });

  it('moves nobody on the first song to score', () => {
    const change = standingsChange(
      { scores: { a: 0, b: 0 }, ranking: ['a', 'b'] },
      { scores: { a: 0, b: 3 }, ranking: ['b', 'a'] },
    );
    expect(change.b).toEqual({ points: 3, places: 0 });
    expect(change.a).toEqual({ points: 0, places: 0 });
  });
});
