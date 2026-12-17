import {
  isSongList,
  NOT_A_LIST,
  parseMusicLink,
  type Playlist,
  type PlaylistError,
  type PlaylistErrorCode,
} from '@aux-royale/shared';
import { cacheGet, cachePut, spotifyClient, youtubeClient } from './client';
import { NO_YOUTUBE } from './youtubeMatch';
import type { PlaylistResult } from './spotify';

const CACHE_TTL_SECONDS = 600;
/** Bump when the cached payload shape changes. */
const CACHE_VERSION = 'v3'; // v3: tracks carry ISRCs

export const STATUS: Record<PlaylistErrorCode, number> = {
  invalid_link: 400,
  not_found: 404,
  unsupported: 501,
  rate_limited: 429,
  upstream_error: 502,
};

export const failure = (code: PlaylistErrorCode, message: string) => ({
  ok: false as const,
  error: { code, message },
});

export const errorResponse = (error: PlaylistError) =>
  Response.json({ error }, { status: STATUS[error.code] });

export const NOT_CONFIGURED = 'Spotify isn’t set up on this server.';

/**
 * Load a playlist or album from a pasted link, with a shared 10-minute cache.
 * Used by the HTTP route and by lobbies when a game starts.
 */
export async function loadPlaylist(
  env: Env,
  raw: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<PlaylistResult> {
  const parsed = parseMusicLink(raw);
  if (!parsed.ok) return failure('invalid_link', parsed.error);
  const link = parsed.link;
  if (!isSongList(link)) return failure('invalid_link', NOT_A_LIST);
  if (link.source === 'youtube') {
    // Title and cover only: a Lobby matches the songs to Spotify, in steps (youtubeMatch.ts).
    const yt = youtubeClient(env);
    if (!yt) return failure('unsupported', NO_YOUTUBE);
    const r = await yt.getPlaylistInfo(link.id);
    if (!r.ok) return r;
    const { id, name, owner, artworkUrl, totalItems } = r.playlist;
    const playlist: Playlist = {
      source: 'youtube',
      id,
      name,
      ...(owner && { owner }),
      ...(artworkUrl && { artworkUrl }),
      totalItems,
      truncated: false,
      tracks: [],
    };
    return { ok: true, playlist };
  }

  const key = `/${CACHE_VERSION}/${link.kind}/spotify/${link.id}`;
  const cached = await cacheGet<Playlist>(key);
  if (cached && Array.isArray(cached.tracks)) return { ok: true, playlist: cached };

  const client = spotifyClient(env);
  if (!client) return failure('upstream_error', NOT_CONFIGURED);
  const result =
    link.kind === 'album' ? await client.getAlbum(link.id) : await client.getPlaylist(link.id);
  if (result.ok) {
    const put = cachePut(key, result.playlist, CACHE_TTL_SECONDS);
    if (waitUntil) waitUntil(put);
    else await put;
  }
  return result;
}

/** GET /api/playlist?url=<playlist or album link> */
export async function handlePlaylist(request: Request, env: Env, ctx: ExecutionContext) {
  const raw = new URL(request.url).searchParams.get('url') ?? '';
  const result = await loadPlaylist(env, raw, (p) => ctx.waitUntil(p));
  return result.ok ? Response.json({ playlist: result.playlist }) : errorResponse(result.error);
}
