import { CACHE_ORIGIN, deezerClient } from './client';
import { DeezerClient, DeezerError, type PreviewQuery } from './deezer';
import { norm } from './match';
import { ISRC_PATTERN } from './spotify';

/**
 * GET /api/preview?isrc=<ISRC>&title=<title>&artist=<artist>
 *
 * The song's 30-second preview audio, found on Deezer and served from our own origin, so the game's
 * player can control volume and timing. The cache is keyed on the lookup inputs (never on an id the
 * caller could pair with someone else's song), keeps the audio for a week, and remembers misses
 * for a day so songs without a preview don't hit Deezer on every round.
 */

const AUDIO_TTL = 60 * 60 * 24 * 7;
const MISS_TTL = 60 * 60 * 24;
const TEXT_MAX = 200;

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'No preview for this song.' } },
    { status: 404 },
  );

/** Parse and check the query; null if it can't identify a song. */
export function previewQuery(url: URL): PreviewQuery | null {
  const isrc = (url.searchParams.get('isrc') ?? '').trim().toUpperCase();
  const title = (url.searchParams.get('title') ?? '').trim().slice(0, TEXT_MAX);
  const artist = (url.searchParams.get('artist') ?? '').trim().slice(0, TEXT_MAX);
  if (isrc && !ISRC_PATTERN.test(isrc)) return null;
  if (!isrc && !norm(title)) return null;
  return { ...(isrc && { isrc }), title, artist };
}

/** Cache key for a query: the ISRC when known, else the normalized title and artist. */
export function previewKey(q: PreviewQuery): string {
  const id = q.isrc
    ? `isrc/${q.isrc}`
    : `q/${encodeURIComponent(norm(q.title))}/${encodeURIComponent(norm(q.artist))}`;
  return `${CACHE_ORIGIN}/v1/preview/${id}`;
}

export async function handlePreview(request: Request, env: Env, ctx: ExecutionContext) {
  const q = previewQuery(new URL(request.url));
  if (!q) {
    return Response.json(
      { error: { code: 'invalid_link', message: 'Not a song we can look up.' } },
      { status: 400 },
    );
  }
  return servePreview(q, deezerClient(env), caches.default, (p) => ctx.waitUntil(p));
}

/** The work behind the route, with its dependencies passed in so tests can fake them. */
export async function servePreview(
  q: PreviewQuery,
  deezer: DeezerClient,
  cache: Cache,
  waitUntil: (p: Promise<unknown>) => void,
): Promise<Response> {
  const key = previewKey(q);
  const missKey = `${key}/none`;
  const hit = await cache.match(key);
  if (hit) return audioResponse(hit.body, hit.headers.get('content-type'));
  if (await cache.match(missKey)) return notFound();

  try {
    const found = await deezer.findPreview(q);
    if (!found) {
      waitUntil(
        cache.put(
          missKey,
          new Response('none', { headers: { 'cache-control': `max-age=${MISS_TTL}` } }),
        ),
      );
      return notFound();
    }
    const audio = await deezer.fetchAudio(found.previewUrl);
    const type = audio.headers.get('content-type') ?? 'audio/mpeg';
    const bytes = await audio.arrayBuffer();
    waitUntil(
      cache.put(
        key,
        new Response(bytes, {
          headers: { 'content-type': type, 'cache-control': `max-age=${AUDIO_TTL}` },
        }),
      ),
    );
    return audioResponse(bytes, type);
  } catch (e) {
    if (!(e instanceof DeezerError)) console.error('Preview lookup failed', e);
    return Response.json(
      { error: { code: 'upstream_error', message: 'Couldn’t reach the preview service.' } },
      { status: 502 },
    );
  }
}

function audioResponse(body: BodyInit | null, type: string | null): Response {
  return new Response(body, {
    headers: {
      'content-type': type ?? 'audio/mpeg',
      // Browsers may keep it for the day; the same song often comes up again.
      'cache-control': 'private, max-age=86400',
    },
  });
}
