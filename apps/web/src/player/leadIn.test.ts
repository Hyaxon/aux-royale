import { describe, expect, it } from 'vitest';
import { leadInTicks } from './leadIn';

describe('leadInTicks', () => {
  it('clicks for every number of the countdown, timed to when it appears', () => {
    // The usual 2.5 s lead-in shows 3 (now), 2 (2 s before), 1 (1 s before).
    expect(leadInTicks(10_000, 7_500)).toEqual([7_500, 8_000, 9_000]);
  });
  it('starts from whatever number is showing when sound comes on', () => {
    expect(leadInTicks(10_000, 8_200)).toEqual([8_200, 9_000]);
    expect(leadInTicks(10_000, 9_400)).toEqual([9_400]);
    // A boundary 10 ms away merges into the click for now.
    expect(leadInTicks(10_000, 7_990)).toEqual([7_990, 9_000]);
  });
  it('is silent once the song has started', () => {
    expect(leadInTicks(10_000, 10_000)).toEqual([]);
    expect(leadInTicks(10_000, 12_000)).toEqual([]);
  });
});
