import { describe, expect, it } from 'vitest';
import { isSongList, musicLinkUrl, parseMusicLink } from './links';

const SP = '1Fh8wz098qGKlPmFZurvTw';
const YT = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';

const ok = (raw: string) => {
  const r = parseMusicLink(raw);
  if (!r.ok) throw new Error(`${raw}: ${r.error}`);
  return r.link;
};
const err = (raw: string) => {
  const r = parseMusicLink(raw);
  if (r.ok) throw new Error(`${raw} should fail`);
  return r.error;
};

describe('parseMusicLink: Spotify albums', () => {
  it.each([
    `https://open.spotify.com/album/${SP}?si=abc`,
    `https://open.spotify.com/intl-fr/album/${SP}`,
    `spotify:album:${SP}`,
  ])('album: %s', (raw) => {
    expect(ok(raw)).toEqual({ source: 'spotify', kind: 'album', id: SP });
  });

  it('counts albums and playlists as song lists, but not tracks', () => {
    expect(isSongList(ok(`spotify:album:${SP}`))).toBe(true);
    expect(isSongList(ok(`spotify:playlist:${SP}`))).toBe(true);
    expect(isSongList(ok(`spotify:track:${SP}`))).toBe(false);
    expect(musicLinkUrl(ok(`spotify:album:${SP}`))).toBe(`https://open.spotify.com/album/${SP}`);
  });
});

describe('parseMusicLink: Spotify', () => {
  it.each([
    `https://open.spotify.com/playlist/${SP}`,
    `https://open.spotify.com/playlist/${SP}?si=abc123&pt=xyz`,
    `open.spotify.com/playlist/${SP}`,
    `https://open.spotify.com/intl-de/playlist/${SP}`,
    `https://open.spotify.com/embed/playlist/${SP}`,
    `  spotify:playlist:${SP}  `,
  ])('playlist: %s', (raw) => {
    expect(ok(raw)).toEqual({ source: 'spotify', kind: 'playlist', id: SP });
  });

  it.each([`https://open.spotify.com/track/${SP}?si=1`, `spotify:track:${SP}`])(
    'track: %s',
    (raw) => {
      expect(ok(raw)).toEqual({ source: 'spotify', kind: 'track', id: SP });
    },
  );

  it('rejects artists, broken ids and short links with a helpful message', () => {
    expect(err(`https://open.spotify.com/artist/${SP}`)).toMatch(/playlist, album or song/);
    expect(err('https://open.spotify.com/playlist/abc')).toMatch(/broken/);
    expect(err('https://spotify.link/AbCdEf')).toMatch(/full link/);
  });
});

describe('parseMusicLink: YouTube', () => {
  it.each([
    `https://www.youtube.com/playlist?list=${YT}`,
    `https://music.youtube.com/playlist?list=${YT}&si=xyz`,
    `https://m.youtube.com/playlist?list=${YT}`,
    `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${YT}&index=3`,
    `https://youtu.be/dQw4w9WgXcQ?list=${YT}`,
  ])('playlist: %s', (raw) => {
    expect(ok(raw)).toEqual({ source: 'youtube', kind: 'playlist', id: YT });
  });

  it('rejects single videos, mixes and personal lists', () => {
    expect(err('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toMatch(
      /only supported for playlists/,
    );
    expect(err('https://music.youtube.com/watch?v=x&list=RDAMVMdQw4w9WgXcQ')).toMatch(/mixes/);
    expect(err('https://www.youtube.com/playlist?list=LL')).toMatch(/mixes/);
  });
});

describe('parseMusicLink: other input', () => {
  it.each(['', 'hello', 'https://soundcloud.com/x/sets/y', 'ftp://open.spotify.com'])(
    'rejects %j',
    (raw) => {
      expect(parseMusicLink(raw).ok).toBe(false);
    },
  );
});

describe('musicLinkUrl', () => {
  it('builds canonical links', () => {
    expect(musicLinkUrl({ source: 'spotify', kind: 'playlist', id: SP })).toBe(
      `https://open.spotify.com/playlist/${SP}`,
    );
    expect(musicLinkUrl({ source: 'youtube', kind: 'playlist', id: YT })).toBe(
      `https://music.youtube.com/playlist?list=${YT}`,
    );
  });
});
