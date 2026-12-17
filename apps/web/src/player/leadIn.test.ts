import { describe, expect, it } from 'vitest';
import { leadInTicks } from './leadIn';

describe('leadInTicks', () => {
  it('clicks once per whole second before the song starts', () => {
    // The usual 2.5 s lead-in: clicks at 2 s and 1 s before the start.
    expect(leadInTicks(10_000, 7_500)).toEqual([8_000, 9_000]);
  });
  it('skips clicks already past, and has none once the song is under a second away', () => {
    expect(leadInTicks(10_000, 8_200)).toEqual([9_000]);
    expect(leadInTicks(10_000, 9_400)).toEqual([]);
    expect(leadInTicks(10_000, 12_000)).toEqual([]);
  });
});
