import { describe, expect, it } from 'vitest';
import { DeezerClient } from '../src/music/deezer';
import { previewKey, previewQuery, servePreview } from '../src/music/previewRoute';
import { normalizeTrack } from '../src/music/spotify';

const PREVIEW = 'https://cdnt-preview.dzcdn.net/api/1/1/a/b/c/0/abc.mp3?hdnea=exp=1';

/** Fake Deezer: one song by ISRC, a search that returns a cover and the real thing. */
function fakeDeezer(opts: { failSearch?: boolean } = {}) {
  const calls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.hostname.endsWith('dzcdn.net')) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } });
    }
    if (url.pathname === '/track/isrc:USWB19901214') {
      return Response.json({
        id: 1,
        title: 'Take on Me',
        artist: { name: 'a-ha' },
        preview: PREVIEW,
      });
    }
    if (url.pathname.startsWith('/track/isrc:')) {
      return Response.json({ error: { type: 'DataException', code: 800 } });
    }
    if (url.pathname === '/search/track') {
      if (opts.failSearch) return new Response('busy', { status: 503 });
      return Response.json({
        data: [
          { id: 7, title: 'Mr. Brightside', artist: { name: 'Karaoke Kings' }, preview: PREVIEW },
          { id: 8, title: 'Mr. Brightside', artist: { name: 'The Killers' }, preview: PREVIEW },
        ],
      });
    }
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { client: new DeezerClient(fetchFn), calls };
}

/** In-memory stand-in for the Workers Cache API. */
function fakeCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: async (key: RequestInfo | URL) => store.get(String(key))?.clone(),
    put: async (key: RequestInfo | URL, res: Response) => void store.set(String(key), res.clone()),
  } as unknown as Cache & { store: Map<string, Response> };
}

describe('DeezerClient.findPreview', () => {
  it('finds the exact recording by ISRC', async () => {
    const { client, calls } = fakeDeezer();
    const hit = await client.findPreview({
      isrc: 'USWB19901214',
      title: 'Take On Me',
      artist: 'a-ha',
    });
    expect(hit).toEqual({ deezerId: 1, previewUrl: PREVIEW });
    expect(calls).toEqual(['/track/isrc:USWB19901214']);
  });

  it('falls back to a confident title and artist match, skipping covers', async () => {
    const { client } = fakeDeezer();
    const hit = await client.findPreview({
      isrc: 'USIR20400274',
      title: 'Mr. Brightside',
      artist: 'The Killers',
    });
    expect(hit?.deezerId).toBe(8);
    expect(await client.findPreview({ title: 'Mr. Brightside', artist: 'Nobody' })).toBeNull();
  });
});

describe('previewQuery', () => {
  const q = (s: string) => previewQuery(new URL(`https://x/api/preview?${s}`));
  it('accepts an ISRC or a title, and rejects junk', () => {
    expect(q('isrc=uswb19901214&title=Take%20On%20Me')).toEqual({
      isrc: 'USWB19901214',
      title: 'Take On Me',
      artist: '',
    });
    expect(q('title=Dancing%20Queen&artist=ABBA')).toEqual({
      title: 'Dancing Queen',
      artist: 'ABBA',
    });
    expect(q('isrc=not-an-isrc')).toBeNull();
    expect(q('title=%20%20')).toBeNull();
  });
  it('keys the cache on the lookup inputs', () => {
    expect(previewKey({ isrc: 'USWB19901214', title: 'x', artist: 'y' })).toContain(
      '/isrc/USWB19901214',
    );
    expect(previewKey({ title: 'Café!', artist: 'Beyoncé' })).toBe(
      previewKey({ title: 'cafe', artist: 'BEYONCE' }),
    );
  });
});

describe('servePreview', () => {
  const later: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void later.push(p);

  it('serves the audio, then serves it again from the cache', async () => {
    const { client, calls } = fakeDeezer();
    const cache = fakeCache();
    const q = { isrc: 'USWB19901214', title: 'Take On Me', artist: 'a-ha' };
    const first = await servePreview(q, client, cache, waitUntil);
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('audio/mpeg');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await Promise.all(later);
    const n = calls.length;
    const second = await servePreview(q, client, cache, waitUntil);
    expect(second.status).toBe(200);
    expect(calls.length).toBe(n); // no new Deezer calls
  });

  it('remembers songs without a preview', async () => {
    const { client, calls } = fakeDeezer();
    const cache = fakeCache();
    const q = { title: 'Unknown Song', artist: 'Nobody' };
    expect((await servePreview(q, client, cache, waitUntil)).status).toBe(404);
    await Promise.all(later);
    const n = calls.length;
    expect((await servePreview(q, client, cache, waitUntil)).status).toBe(404);
    expect(calls.length).toBe(n);
  });

  it('says so when Deezer is down', async () => {
    const { client } = fakeDeezer({ failSearch: true });
    const res = await servePreview(
      { title: 'Song', artist: 'Band' },
      client,
      fakeCache(),
      waitUntil,
    );
    expect(res.status).toBe(502);
  });
});

describe('ISRCs from Spotify', () => {
  it('keeps a well-formed ISRC and drops anything else', () => {
    const base = { id: 'abc', name: 'Song', artists: [{ name: 'Band' }] };
    expect(
      normalizeTrack({ track: { ...base, external_ids: { isrc: 'uswb19901214' } } })?.isrc,
    ).toBe('USWB19901214');
    expect(
      normalizeTrack({ track: { ...base, external_ids: { isrc: 'junk' } } })?.isrc,
    ).toBeUndefined();
    expect(normalizeTrack({ track: base })?.isrc).toBeUndefined();
  });
});
