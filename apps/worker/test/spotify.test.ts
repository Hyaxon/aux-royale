import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { normalizeTrack, SpotifyClient } from '../src/music/spotify';

const PL = '1Fh8wz098qGKlPmFZurvTw';

function track(n: number, extra: Record<string, unknown> = {}) {
  return {
    item: {
      type: 'track',
      id: `t${n}`,
      name: `Song ${n}`,
      duration_ms: 200_000,
      artists: [{ name: `Artist ${n}` }],
      album: {
        name: `Album ${n}`,
        images: [
          { url: 'big', width: 640 },
          { url: 'mid', width: 300 },
          { url: 'small', width: 64 },
        ],
      },
      ...extra,
    },
  };
}

/** Fake Spotify: routes by URL and records calls. */
function fakeSpotify(opts: { total?: number; status?: number; expireFirst?: boolean } = {}) {
  const total = opts.total ?? 3;
  const calls: string[] = [];
  let tokens = 0;
  let firstApiCall = true;
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url.replace('https://api.spotify.com/v1', '')}`);
    if (url.includes('accounts.spotify.com')) {
      tokens += 1;
      return Response.json({ access_token: `tok${tokens}`, expires_in: 3600 });
    }
    if (opts.expireFirst && firstApiCall) {
      firstApiCall = false;
      return new Response('expired', { status: 401 });
    }
    if (opts.status) return new Response('nope', { status: opts.status });
    if (url.includes('/search')) {
      const items = [track(1).item, null, { ...track(2).item, type: 'episode' }, track(3).item];
      return Response.json({ tracks: { items } });
    }
    if (url.includes('/tracks/')) return Response.json(track(7).item);
    if (url.includes('/items')) {
      const offset = Number(new URL(url).searchParams.get('offset'));
      const items = Array.from({ length: Math.max(0, Math.min(50, total - offset)) }, (_, i) =>
        track(offset + i),
      );
      return Response.json({ items, next: offset + 50 < total ? 'more' : null });
    }
    return Response.json({
      name: 'Road Trip',
      owner: { display_name: 'someone' },
      images: [{ url: 'cover', width: 640 }],
      items: { total },
    });
  }) as typeof fetch;
  return { fetchFn, calls, tokenCount: () => tokens };
}

describe('SpotifyClient.getPlaylist', () => {
  it('reads metadata and pages through items, reusing one token', async () => {
    const fake = fakeSpotify({ total: 120 });
    const client = new SpotifyClient('id', 'secret', fake.fetchFn);
    const r = await client.getPlaylist(PL);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.playlist).toMatchObject({
      source: 'spotify',
      id: PL,
      name: 'Road Trip',
      owner: 'someone',
      artworkUrl: 'cover',
      totalItems: 120,
      truncated: false,
    });
    expect(r.playlist.tracks).toHaveLength(120);
    expect(r.playlist.tracks[0]).toEqual({
      source: 'spotify',
      id: 't0',
      title: 'Song 0',
      artists: ['Artist 0'],
      album: 'Album 0',
      artworkUrl: 'mid',
      durationMs: 200_000,
    });
    expect(fake.calls.filter((c) => c.includes('/items'))).toHaveLength(3);

    await client.getPlaylist(PL);
    expect(fake.tokenCount()).toBe(1);
  });

  it('stops at the track cap and marks the playlist truncated', async () => {
    const fake = fakeSpotify({ total: 300 });
    const r = await new SpotifyClient('id', 'secret', fake.fetchFn).getPlaylist(PL, 60);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.playlist.tracks).toHaveLength(60);
    expect(r.playlist.truncated).toBe(true);
    expect(fake.calls.filter((c) => c.includes('/items'))).toHaveLength(2);
  });

  it('refreshes the token once on 401', async () => {
    const fake = fakeSpotify({ expireFirst: true });
    const r = await new SpotifyClient('id', 'secret', fake.fetchFn).getPlaylist(PL);
    expect(r.ok).toBe(true);
    expect(fake.tokenCount()).toBe(2);
  });

  it.each([
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'upstream_error'],
  ])('maps HTTP %i to %s', async (status, code) => {
    const r = await new SpotifyClient('id', 'secret', fakeSpotify({ status }).fetchFn).getPlaylist(
      PL,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
  });
});

describe('SpotifyClient.getAlbum', () => {
  it('reads an album like a playlist, paging and giving tracks the album cover', async () => {
    const calls: string[] = [];
    const t = (n: number) => ({ ...track(n).item, album: undefined });
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url.replace('https://api.spotify.com/v1', ''));
      if (url.includes('accounts.spotify.com')) {
        return Response.json({ access_token: 'tok', expires_in: 3600 });
      }
      if (url.includes('/tracks?')) {
        return Response.json({ items: [t(50), t(51), t(1)], next: null });
      }
      return Response.json({
        name: 'Big Album',
        artists: [{ name: 'Band' }, { name: 'Guest' }],
        images: [{ url: 'cover', width: 640 }],
        total_tracks: 53,
        tracks: { items: Array.from({ length: 50 }, (_, i) => t(i)), next: 'more', total: 53 },
      });
    }) as typeof fetch;
    const client = new SpotifyClient('id', 'secret', fetchFn);
    const r = await client.getAlbum(PL);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.playlist).toMatchObject({
      kind: 'album',
      name: 'Big Album',
      owner: 'Band, Guest',
      artworkUrl: 'cover',
      totalItems: 53,
    });
    // 52 distinct: the repeated track is dropped.
    expect(r.playlist.tracks).toHaveLength(52);
    expect(r.playlist.tracks[0]).toMatchObject({ album: 'Big Album', artworkUrl: 'cover' });
    expect(calls.filter((c) => c.startsWith('/albums'))).toEqual([
      `/albums/${PL}`,
      `/albums/${PL}/tracks?limit=50&offset=50`,
    ]);
  });

  it('reports a missing album in plain words', async () => {
    const client = new SpotifyClient('id', 'secret', fakeSpotify({ status: 404 }).fetchFn);
    const r = await client.getAlbum(PL);
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found', message: /album/ } });
  });
});

describe('SpotifyClient default fetch', () => {
  it('calls the global fetch without an illegal invocation', async () => {
    const original = globalThis.fetch;
    let called = false;
    globalThis.fetch = async function (this: unknown) {
      // The runtime's real fetch throws if `this` isn't the global scope.
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      called = true;
      return new Response('nope', { status: 500 });
    } as typeof fetch;
    try {
      const r = await new SpotifyClient('id', 'secret').getPlaylist(PL);
      expect(called).toBe(true);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('upstream_error');
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('normalizeTrack', () => {
  it('skips local files, episodes and missing items', () => {
    expect(normalizeTrack({ item: null })).toBeNull();
    expect(normalizeTrack({ is_local: true, ...track(1) })).toBeNull();
    expect(normalizeTrack(track(1, { type: 'episode' }))).toBeNull();
    expect(normalizeTrack(track(1, { id: null }))).toBeNull();
  });

  it('accepts the pre-2026 `track` field name', () => {
    expect(normalizeTrack({ track: track(7).item })?.id).toBe('t7');
  });
});

describe('GET /api/playlist validation', () => {
  const get = (url: string) =>
    SELF.fetch(`https://example.com/api/playlist?url=${encodeURIComponent(url)}`);

  it('rejects junk, track links and (for now) YouTube without calling Spotify', async () => {
    expect((await get('hello')).status).toBe(400);
    expect((await get(`https://open.spotify.com/track/${PL}`)).status).toBe(400);
    const yt = await get(
      'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
    );
    expect(yt.status).toBe(501);
    expect(await yt.json()).toMatchObject({ error: { code: 'unsupported' } });
  });
});

describe('SpotifyClient.searchTracks / getTrack', () => {
  it('searches with the dev-mode limit, encodes the query and normalizes results', async () => {
    const fake = fakeSpotify();
    const client = new SpotifyClient('id', 'secret', fake.fetchFn);
    const r = await client.searchTracks('mr brightside & co');
    expect(r.ok && r.tracks.map((t) => t.id)).toEqual(['t1', 't3']);
    expect(fake.calls.at(-1)).toBe('GET /search?type=track&limit=10&q=mr%20brightside%20%26%20co');
  });

  it('looks up a single track', async () => {
    const client = new SpotifyClient('id', 'secret', fakeSpotify().fetchFn);
    const r = await client.getTrack('t7');
    expect(r).toMatchObject({ ok: true, track: { id: 't7', title: 'Song 7', artworkUrl: 'mid' } });
  });

  it('reports a missing track in plain words', async () => {
    const client = new SpotifyClient('id', 'secret', fakeSpotify({ status: 404 }).fetchFn);
    expect(await client.getTrack('nope')).toEqual({
      ok: false,
      error: { code: 'not_found', message: "Couldn't find that song." },
    });
  });
});

describe('GET /api/spotify/search and /track validation', () => {
  const get = (path: string) => SELF.fetch(`https://aux.test${path}`);

  it('rejects empty and overlong searches without calling Spotify', async () => {
    expect((await get('/api/spotify/search?q=%20%20')).status).toBe(400);
    expect((await get(`/api/spotify/search?q=${'a'.repeat(101)}`)).status).toBe(400);
  });

  it('only resolves Spotify track links', async () => {
    const pl = await get(`/api/spotify/track?url=https://open.spotify.com/playlist/${PL}`);
    expect(pl.status).toBe(400);
    const yt = await get(
      '/api/spotify/track?url=' +
        encodeURIComponent(
          'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
        ),
    );
    expect(yt.status).toBe(501);
    expect((await get('/api/spotify/track?url=junk')).status).toBe(400);
  });

  it('only allows GET', async () => {
    const r = await SELF.fetch('https://aux.test/api/spotify/search?q=x', { method: 'POST' });
    expect(r.status).toBe(405);
  });
});

describe('fixture Spotify (end-to-end tests only)', () => {
  it('serves playlists, search and tracks through the real client', async () => {
    const { fixtureFetch, FIXTURE_PLAYLISTS } = await import('../src/music/fixtures');
    const { SpotifyClient } = await import('../src/music/spotify');
    const client = new SpotifyClient('e2e', 'e2e', fixtureFetch);
    const id = Object.keys(FIXTURE_PLAYLISTS)[0]!;
    const playlist = await client.getPlaylist(id);
    expect(playlist.ok && playlist.playlist.tracks).toHaveLength(8);
    const search = await client.searchTracks('night bus');
    expect(search.ok && search.tracks.map((t) => t.title)).toEqual(['Night Bus']);
    if (!search.ok) throw new Error();
    const track = await client.getTrack(search.tracks[0]!.id);
    expect(track.ok && track.track.title).toBe('Night Bus');
    expect((await client.getPlaylist('E2Emissing000000000000')).ok).toBe(false);
  });

  it('serves albums', async () => {
    const { fixtureFetch, FIXTURE_ALBUMS } = await import('../src/music/fixtures');
    const client = new SpotifyClient('e2e', 'e2e', fixtureFetch);
    const album = await client.getAlbum(Object.keys(FIXTURE_ALBUMS)[0]!);
    if (!album.ok) throw new Error(album.error.message);
    expect(album.playlist).toMatchObject({ kind: 'album', name: 'Fixture Sessions' });
    expect(album.playlist.tracks).toHaveLength(6);
    expect(album.playlist.tracks.every((t) => t.album === 'Fixture Sessions')).toBe(true);
  });
});
