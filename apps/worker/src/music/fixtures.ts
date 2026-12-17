/**
 * A pretend Spotify for end-to-end tests: answers the same URLs the real client calls, from
 * fixed data. Only used when the `MUSIC_FIXTURES` variable is "1" (never set in production).
 */

const id = (prefix: string, n: number) => `${prefix}${n}`.padEnd(22, '0').slice(0, 22);

const ARTISTS = ['The Examples', 'Placeholder Band', 'Test Pattern', 'Sample Rate'];
const TITLES = [
  'Morning Commute',
  'Late Checkout',
  'Window Seat',
  'Open Road',
  'Static Bloom',
  'Neon Harbor',
  'Paper Planes Again',
  'Slow Elevator',
  'Night Bus',
  'Second Verse',
  'Quiet Hours',
  'Encore Please',
];

export const FIXTURE_TRACKS = TITLES.map((name, i) => ({
  type: 'track',
  id: id('E2Etrack', i + 1),
  name,
  duration_ms: 180_000 + i * 7_000,
  artists: [{ name: ARTISTS[i % ARTISTS.length]! }],
  album: { name: `${name} (Single)`, images: [] },
  external_ids: { isrc: fixtureIsrc(i) },
}));

/** Made-up but well-formed ISRCs ("QZ" is a real prefix range, "E2E" our registrant). */
export function fixtureIsrc(i: number): string {
  return `QZE2E${String(i + 1).padStart(7, '0')}`;
}

/** A short silent WAV standing in for a Deezer preview in end-to-end tests. */
export function silentWav(seconds = 2, rate = 8000): ArrayBuffer {
  const samples = seconds * rate;
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) =>
    [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + samples * 2, true);
  ascii(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); // PCM chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  v.setUint32(40, samples * 2, true);
  return buf; // samples stay zero: silence
}

export const FIXTURE_PLAYLISTS: Record<string, { name: string; tracks: number[] }> = {
  [id('E2Eplaylist', 1)]: { name: 'Test Drive Mix', tracks: [0, 1, 2, 3, 4, 5, 6, 7] },
  [id('E2Eplaylist', 2)]: { name: 'Second Opinion', tracks: [4, 5, 6, 7, 8, 9, 10, 11] },
  [id('E2Eplaylist', 3)]: { name: 'Third Wheel', tracks: [0, 2, 4, 6, 8, 10] },
};

export const FIXTURE_ALBUMS: Record<string, { name: string; tracks: number[] }> = {
  [id('E2Ealbum', 1)]: { name: 'Fixture Sessions', tracks: [1, 3, 5, 7, 9, 11] },
};

/** A YouTube playlist of messy video titles: most match fixture tracks, a few must not. */
export const FIXTURE_YOUTUBE_ID = 'PLe2eFixtureMix0000000001';
export const FIXTURE_YOUTUBE_VIDEOS = [
  ...TITLES.slice(0, 8).map((name, i) => {
    const artist = ARTISTS[i % ARTISTS.length]!;
    return i % 2 === 0
      ? { id: `vid${i}`, title: `${artist} - ${name} (Official Video)`, channel: `${artist}VEVO` }
      : { id: `vid${i}`, title: `${name} [Lyrics]`, channel: `${artist} - Topic` };
  }),
  { id: 'vidjunk1', title: 'My vacation vlog', channel: 'someone' },
  { id: 'vidgone', title: 'Deleted video', channel: '' },
];

const json = (body: unknown, status = 200) => Response.json(body, { status });

export const fixtureFetch = (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url);
  if (url.pathname === '/youtube/v3/playlists') {
    if (url.searchParams.get('id') !== FIXTURE_YOUTUBE_ID)
      return Promise.resolve(json({ items: [] }));
    return Promise.resolve(
      json({
        items: [
          {
            snippet: {
              title: 'Fixture Tube Mix',
              channelTitle: 'Aux Royale tests',
              thumbnails: {},
            },
            contentDetails: { itemCount: FIXTURE_YOUTUBE_VIDEOS.length },
          },
        ],
      }),
    );
  }
  if (url.pathname === '/youtube/v3/playlistItems') {
    if (url.searchParams.get('playlistId') !== FIXTURE_YOUTUBE_ID) {
      return Promise.resolve(json({ error: { errors: [{ reason: 'playlistNotFound' }] } }, 404));
    }
    return Promise.resolve(
      json({
        items: FIXTURE_YOUTUBE_VIDEOS.map((v) => ({
          snippet: {
            title: v.title,
            videoOwnerChannelTitle: v.channel,
            resourceId: { videoId: v.id },
          },
          status: { privacyStatus: 'public' },
        })),
        pageInfo: { totalResults: FIXTURE_YOUTUBE_VIDEOS.length },
      }),
    );
  }
  // Deezer: fixture tracks are found by ISRC and get a silent preview; anything else has none.
  const isrcMatch = /^\/track\/isrc:(.+)$/.exec(decodeURIComponent(url.pathname));
  if (isrcMatch) {
    const i = FIXTURE_TRACKS.findIndex((t) => t.external_ids.isrc === isrcMatch[1]);
    const t = FIXTURE_TRACKS[i];
    if (!t) return Promise.resolve(json({ error: { type: 'DataException', code: 800 } }));
    return Promise.resolve(
      json({
        id: 9000 + i,
        title: t.name,
        artist: { name: t.artists[0]!.name },
        readable: true,
        preview: `https://cdnt-preview.dzcdn.net/fixture/${i}.wav`,
      }),
    );
  }
  if (url.pathname === '/search/track') return Promise.resolve(json({ data: [] }));
  if (url.pathname.startsWith('/fixture/') && url.pathname.endsWith('.wav')) {
    return Promise.resolve(new Response(silentWav(), { headers: { 'content-type': 'audio/wav' } }));
  }
  if (url.pathname === '/api/token') {
    return Promise.resolve(json({ access_token: 'e2e', expires_in: 3600 }));
  }
  const path = url.pathname.replace(/^\/v1/, '');
  let m: RegExpExecArray | null;

  if ((m = /^\/playlists\/([^/]+)$/.exec(path))) {
    const p = FIXTURE_PLAYLISTS[m[1]!];
    if (!p) return Promise.resolve(json({ error: { status: 404 } }, 404));
    return Promise.resolve(
      json({
        name: p.name,
        owner: { display_name: 'Aux Royale tests' },
        images: [],
        items: { total: p.tracks.length },
      }),
    );
  }
  if ((m = /^\/playlists\/([^/]+)\/items$/.exec(path))) {
    const p = FIXTURE_PLAYLISTS[m[1]!];
    if (!p) return Promise.resolve(json({ error: { status: 404 } }, 404));
    return Promise.resolve(
      json({ items: p.tracks.map((i) => ({ item: FIXTURE_TRACKS[i] })), next: null }),
    );
  }
  if ((m = /^\/albums\/([^/]+)$/.exec(path))) {
    const a = FIXTURE_ALBUMS[m[1]!];
    if (!a) return Promise.resolve(json({ error: { status: 404 } }, 404));
    // Album track lists leave out the album itself.
    const items = a.tracks.map((i) => ({ ...FIXTURE_TRACKS[i]!, album: undefined }));
    return Promise.resolve(
      json({
        name: a.name,
        artists: [{ name: 'The Examples' }],
        images: [],
        total_tracks: items.length,
        tracks: { items, next: null, total: items.length },
      }),
    );
  }
  if (path === '/search') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    // Every word of the query must appear in the title or artist, like a real search.
    const words = q.split(/\s+/).filter(Boolean);
    const items = FIXTURE_TRACKS.filter((t) => {
      const text = `${t.name} ${t.artists[0]!.name}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return Promise.resolve(json({ tracks: { items: items.slice(0, 10) } }));
  }
  if ((m = /^\/tracks\/([^/]+)$/.exec(path))) {
    const t = FIXTURE_TRACKS.find((t) => t.id === m![1]);
    return Promise.resolve(t ? json(t) : json({ error: { status: 404 } }, 404));
  }
  return Promise.resolve(json({ error: { status: 404 } }, 404));
};
