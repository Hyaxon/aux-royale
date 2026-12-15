import { AVATAR_PARTS, PLAYER_COLORS } from '@aux-royale/shared';
import { describe, expect, it } from 'vitest';
import { PART_NAMES, PLAYER_HEX } from './partNames';

describe('avatar parts', () => {
  it('has a name for every part the server accepts', () => {
    for (const k of Object.keys(AVATAR_PARTS) as (keyof typeof AVATAR_PARTS)[]) {
      expect(PART_NAMES[k]).toHaveLength(AVATAR_PARTS[k]);
    }
  });
  it('has a hex value for every player color', () => {
    expect(Object.keys(PLAYER_HEX).sort()).toEqual([...PLAYER_COLORS].sort());
  });
});
