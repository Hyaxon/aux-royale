import { fixtureFetch } from './fixtures';
import { DeezerClient } from './deezer';
import { SpotifyClient } from './spotify';
import { YouTubeClient } from './youtube';

let spotify: SpotifyClient | null = null;
let fixtures: SpotifyClient | null = null;
let youtube: YouTubeClient | null = null;
let youtubeFixtures: YouTubeClient | null = null;
let deezer: DeezerClient | null = null;
let deezerFixtures: DeezerClient | null = null;

/** Deezer needs no key, so this is always available (fixtures in end-to-end tests). */
export function deezerClient(env: Env): DeezerClient {
  if (env.MUSIC_FIXTURES === '1') return (deezerFixtures ??= new DeezerClient(fixtureFetch));
  return (deezer ??= new DeezerClient());
}

/** One client per isolate so the access token is reused across requests. */
export function spotifyClient(env: Env): SpotifyClient | null {
  if (env.MUSIC_FIXTURES === '1')
    return (fixtures ??= new SpotifyClient('e2e', 'e2e', fixtureFetch));
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return null;
  spotify ??= new SpotifyClient(env.SPOTIFY_CLIENT_ID, env.SPOTIFY_CLIENT_SECRET);
  return spotify;
}

/** YouTube Data API client, or null when no API key is configured. */
export function youtubeClient(env: Env): YouTubeClient | null {
  if (env.MUSIC_FIXTURES === '1')
    return (youtubeFixtures ??= new YouTubeClient('e2e', fixtureFetch));
  if (!env.YOUTUBE_API_KEY) return null;
  youtube ??= new YouTubeClient(env.YOUTUBE_API_KEY);
  return youtube;
}

export const CACHE_ORIGIN = 'https://cache.aux-royale.internal';

/** Read a JSON value from the edge cache; null on a miss or anywhere without one. */
export async function cacheGet<T>(key: string): Promise<T | null> {
  if (typeof caches === 'undefined') return null;
  const hit = await caches.default.match(new Request(`${CACHE_ORIGIN}${key}`)).catch(() => null);
  return hit ? ((await hit.json().catch(() => null)) as T | null) : null;
}

/** Store a JSON value in the edge cache for `ttlSeconds`. */
export function cachePut(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  if (typeof caches === 'undefined') return Promise.resolve();
  return caches.default
    .put(
      new Request(`${CACHE_ORIGIN}${key}`),
      Response.json(value, { headers: { 'cache-control': `public, max-age=${ttlSeconds}` } }),
    )
    .catch(() => {});
}
