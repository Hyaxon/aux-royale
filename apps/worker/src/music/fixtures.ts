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
}));

export const FIXTURE_PLAYLISTS: Record<string, { name: string; tracks: number[] }> = {
  [id('E2Eplaylist', 1)]: { name: 'Test Drive Mix', tracks: [0, 1, 2, 3, 4, 5, 6, 7] },
  [id('E2Eplaylist', 2)]: { name: 'Second Opinion', tracks: [4, 5, 6, 7, 8, 9, 10, 11] },
  [id('E2Eplaylist', 3)]: { name: 'Third Wheel', tracks: [0, 2, 4, 6, 8, 10] },
};

export const FIXTURE_ALBUMS: Record<string, { name: string; tracks: number[] }> = {
  [id('E2Ealbum', 1)]: { name: 'Fixture Sessions', tracks: [1, 3, 5, 7, 9, 11] },
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

export const fixtureFetch = (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url);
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
    const items = FIXTURE_TRACKS.filter(
      (t) => t.name.toLowerCase().includes(q) || t.artists[0]!.name.toLowerCase().includes(q),
    );
    return Promise.resolve(json({ tracks: { items: items.slice(0, 10) } }));
  }
  if ((m = /^\/tracks\/([^/]+)$/.exec(path))) {
    const t = FIXTURE_TRACKS.find((t) => t.id === m![1]);
    return Promise.resolve(t ? json(t) : json({ error: { status: 404 } }, 404));
  }
  return Promise.resolve(json({ error: { status: 404 } }, 404));
};
