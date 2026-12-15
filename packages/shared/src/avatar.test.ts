import { describe, expect, it } from 'vitest';
import { AVATAR_PARTS, cycleAvatar, defaultAvatar, isAvatar, randomAvatar } from './avatar';
import { createRng } from './rng';

describe('avatars', () => {
  it('accepts only in-range whole-number parts', () => {
    expect(isAvatar({ base: 0, eyes: 0, mouth: 0, extra: 0 })).toBe(true);
    expect(isAvatar({ base: AVATAR_PARTS.base, eyes: 0, mouth: 0, extra: 0 })).toBe(false);
    expect(isAvatar({ base: 1.5, eyes: 0, mouth: 0, extra: 0 })).toBe(false);
    expect(isAvatar({ base: 0, eyes: 0, mouth: 0 })).toBe(false);
    expect(isAvatar('nope')).toBe(false);
  });

  it('cycles parts with wraparound', () => {
    const a = { base: 0, eyes: 0, mouth: 0, extra: 0 };
    expect(cycleAvatar(a, 'base', -1).base).toBe(AVATAR_PARTS.base - 1);
    expect(cycleAvatar(cycleAvatar(a, 'extra', -1), 'extra', 1)).toEqual(a);
  });

  it('makes valid defaults and random avatars, with variety between players', () => {
    const defaults = Array.from({ length: 8 }, (_, i) => defaultAvatar(i));
    defaults.forEach((a) => expect(isAvatar(a)).toBe(true));
    expect(new Set(defaults.map((a) => a.base)).size).toBeGreaterThan(4);
    const rng = createRng('seed');
    const rand = () => rng.next();
    for (let i = 0; i < 50; i++) expect(isAvatar(randomAvatar(rand))).toBe(true);
  });
});
