import { parseMusicLink, type PlaylistError, type PlaylistErrorCode } from '@aux-royale/shared';
import { SpotifyClient } from './spotify';

const CACHE_TTL_SECONDS = 600;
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

const errorResponse = (error: PlaylistError) =>
  Response.json({ error }, { status: STATUS[error.code] });

/** GET /api/playlist?url=<playlist link> */
export async function handlePlaylist(request: Request, env: Env, ctx: ExecutionContext) {
  const raw = new URL(request.url).searchParams.get('url') ?? '';
  const parsed = parseMusicLink(raw);
  if (!parsed.ok) return errorResponse({ code: 'invalid_link', message: parsed.error });
  const { link } = parsed;
  if (link.kind !== 'playlist') {
    return errorResponse({
      code: 'invalid_link',
      message: 'That’s a track link. Paste a playlist.',
    });
  }
  if (link.source === 'youtube') {
    return errorResponse({ code: 'unsupported', message: 'YouTube playlists are coming soon.' });
  }

  const cacheKey = new Request(`https://cache.aux-royale.internal/playlist/spotify/${link.id}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const client = spotifyClient(env);
  if (!client) {
    return errorResponse({
      code: 'upstream_error',
      message: 'Spotify isn’t set up on this server.',
    });
  }
  const result = await client.getPlaylist(link.id);
  if (!result.ok) return errorResponse(result.error);

  const response = Response.json(
    { playlist: result.playlist },
    { headers: { 'cache-control': `public, max-age=${CACHE_TTL_SECONDS}` } },
  );
  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
