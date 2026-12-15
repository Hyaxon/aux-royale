import { describe, expect, it } from 'vitest';
import { isPreview } from './spotifyEmbed';

describe('isPreview', () => {
  it('spots a short clip of a longer song', () => {
    expect(isPreview(29_800, 215_000)).toBe(true);
    expect(isPreview(30_000, 180_000)).toBe(true);
  });

  it('is not fooled by full songs, short songs or an embed that has not loaded yet', () => {
    expect(isPreview(215_000, 215_000)).toBe(false);
    expect(isPreview(28_000, 28_000)).toBe(false); // a genuinely short track
    expect(isPreview(0, 215_000)).toBe(false);
  });
});
