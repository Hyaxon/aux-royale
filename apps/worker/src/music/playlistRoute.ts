import {
  parseMusicLink,
  type MusicLink,
  type Playlist,
  type PlaylistError,
  type PlaylistErrorCode,
} from '@aux-royale/shared';
import { SpotifyClient, type PlaylistResult } from './spotify';

const CACHE_TTL_SECONDS = 600;
/** Bump when the cached payload shape changes. */
const CACHE_VERSION = 'v2';
const STATUS: Record<PlaylistErrorCode, number> = {
  invalid_link: 400,
  not_found: 404,
  unsupported: 501,
  rate_limited: 429,
  upstream_error: 502,
};

let spotify: SpotifyClient | null = null;
/** One client per isolate so the access token is reused across requests. */
function spotifyClient(env: Env): SpotifyClient | null {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return null;
  spotify ??= new SpotifyClient(env.SPOTIFY_CLIENT_ID, env.SPOTIFY_CLIENT_SECRET);
  return spotify;
}

const failure = (code: PlaylistErrorCode, message: string): PlaylistResult => ({
  ok: false,
  error: { code, message },
});

/**
 * Load a playlist from a pasted link, with a shared 10-minute cache.
 * Used by the HTTP route and by lobbies when a game starts.
 */
export async function loadPlaylist(
  env: Env,
  raw: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<PlaylistResult> {
  const parsed = parseMusicLink(raw);
  if (!parsed.ok) return failure('invalid_link', parsed.error);
  const link: MusicLink = parsed.link;
  if (link.kind !== 'playlist')
    return failure('invalid_link', 'That’s a track link. Paste a playlist.');
  if (link.source === 'youtube')
    return failure('unsupported', 'YouTube playlists are coming soon.');

  const cacheKey = new Request(
    `https://cache.aux-royale.internal/${CACHE_VERSION}/playlist/spotify/${link.id}`,
  );
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const hit = await cache?.match(cacheKey).catch(() => undefined);
  if (hit) {
    const cached = (await hit.json().catch(() => null)) as Playlist | null;
    if (cached && Array.isArray(cached.tracks)) return { ok: true, playlist: cached };
  }

  const client = spotifyClient(env);
  if (!client) return failure('upstream_error', 'Spotify isn’t set up on this server.');
  const result = await client.getPlaylist(link.id);
  if (result.ok && cache) {
    const put = cache
      .put(
        cacheKey,
        Response.json(result.playlist, {
          headers: { 'cache-control': `public, max-age=${CACHE_TTL_SECONDS}` },
        }),
      )
      .catch(() => {});
    if (waitUntil) waitUntil(put);
    else await put;
  }
  return result;
}

const errorResponse = (error: PlaylistError) =>
  Response.json({ error }, { status: STATUS[error.code] });

/** GET /api/playlist?url=<playlist link> */
export async function handlePlaylist(request: Request, env: Env, ctx: ExecutionContext) {
  const raw = new URL(request.url).searchParams.get('url') ?? '';
  const result = await loadPlaylist(env, raw, (p) => ctx.waitUntil(p));
  return result.ok ? Response.json({ playlist: result.playlist }) : errorResponse(result.error);
}
