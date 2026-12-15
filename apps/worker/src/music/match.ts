import type { Track } from '@aux-royale/shared';

/**
 * Matching YouTube videos to Spotify tracks. Video titles are messy ("Artist - Song (Official
 * Video) [HD]"), so we pull out a song title and an artist hint, search Spotify, and keep a result
 * only when both the title and an artist clearly agree. A missed song is better than a wrong one.
 */

export interface VideoHint {
  title: string;
  artist: string;
}

/** Bracketed bits that describe the upload rather than the song. */
const NOISE =
  /\b(official|video|audio|lyrics?|lyric video|visuali[sz]er|music video|mv|hd|hq|4k|8k|remaster(ed)?|explicit|clean|live performance|performance video|color coded|full song|with lyrics)\b/i;

const DASHES = /\s+[-–—|]\s+/;

/** Strip "(Official Video)", "[Lyrics]", "| Topic" and similar from a video title. */
export function cleanTitle(raw: string): string {
  let t = raw.replace(/[([{]([^)\]}]*)[)\]}]/g, (whole, inner: string) =>
    NOISE.test(inner) ? ' ' : whole,
  );
  // Trailing "| Something" usually names a show or channel.
  t = t.replace(/\s+\|\s+.*$/, '');
  t = t.replace(/\s+(official\s+)?(music\s+)?video\s*$/i, '');
  return t
    .replace(/\s+/g, ' ')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

/** "Artist - Topic", "ArtistVEVO", "Artist Official" → "Artist". */
export function channelArtist(channel: string): string {
  return channel
    .replace(/\s+-\s+topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+(official|music)$/i, '')
    .trim();
}

/** Work out the song and an artist hint from a video's title and channel. */
export function videoHint(title: string, channel: string): VideoHint {
  const clean = cleanTitle(title);
  const parts = clean.split(DASHES);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { artist: channelArtist(channel), title: clean };
}

/** Lowercase, no accents, no "feat." credits, no brackets, letters and digits only. */
export function norm(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/\b(feat|ft|featuring)\b\.?.*$/, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Spotify adds suffixes like "Song - 2011 Remaster" or "Song - Radio Edit". */
const baseTitle = (s: string) => norm(s.split(DASHES)[0] ?? s);

export function isConfidentMatch(hint: VideoHint, track: Track): boolean {
  const want = norm(hint.title);
  const got = baseTitle(track.title);
  if (!want || !got) return false;
  if (want !== got) return false;
  const artist = norm(hint.artist);
  if (!artist) return false;
  return track.artists.some((a) => {
    const n = norm(a);
    return n.length > 0 && (artist.includes(n) || n.includes(artist));
  });
}

/** Search text for a hint. */
export const searchQuery = (hint: VideoHint) => `${hint.title} ${hint.artist}`.trim();
