import { describe, expect, it } from 'vitest';
import { clampInt, GAME_TYPES } from './index';

describe('clampInt', () => {
  it('clamps and truncates', () => {
    expect(clampInt(11.7, 1, 10)).toBe(10);
    expect(clampInt(-3, 1, 10)).toBe(1);
    expect(clampInt(5.9, 1, 10)).toBe(5);
  });
});

describe('GAME_TYPES', () => {
  it('lists every game mode', () => {
    expect(GAME_TYPES).toEqual(['rate-playlist', 'who-picked', 'bracket', 'know-your-friends']);
  });
});
