import { parseMusicLink, type Track } from '@aux-royale/shared';
import { cacheGet, cachePut, spotifyClient } from './client';
import { errorResponse, failure, NOT_CONFIGURED } from './playlistRoute';
import type { TrackResult } from './spotify';

export const SEARCH_MAX_LENGTH = 100;
const SEARCH_TTL_SECONDS = 60 * 60;
const TRACK_TTL_SECONDS = 24 * 60 * 60;

/** GET /api/spotify/search?q=<text>: up to 10 tracks. */
export async function handleSearch(request: Request, env: Env, ctx: ExecutionContext) {
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ');
  if (!q) return errorResponse(failure('invalid_link', 'Type something to search for.').error);
  if (q.length > SEARCH_MAX_LENGTH) {
    return errorResponse(failure('invalid_link', 'That search is too long.').error);
  }
  const key = `/v1/search/${encodeURIComponent(q.toLowerCase())}`;
  const cached = await cacheGet<Track[]>(key);
  if (Array.isArray(cached)) return Response.json({ tracks: cached });

  const client = spotifyClient(env);
  if (!client) return errorResponse(failure('upstream_error', NOT_CONFIGURED).error);
  const result = await client.searchTracks(q);
  if (!result.ok) return errorResponse(result.error);
  ctx.waitUntil(cachePut(key, result.tracks, SEARCH_TTL_SECONDS));
  return Response.json({ tracks: result.tracks });
}

/** Resolve a pasted Spotify track link. Used by the HTTP route and by lobbies. */
export async function loadTrack(
  env: Env,
  raw: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<TrackResult> {
  const parsed = parseMusicLink(raw);
  if (!parsed.ok) return failure('invalid_link', parsed.error);
  const link = parsed.link;
  if (link.source !== 'spotify') {
    return failure('unsupported', 'Only Spotify songs work in this game.');
  }
  if (link.kind !== 'track')
    return failure('invalid_link', 'That’s a playlist. Paste a song link.');

  const key = `/v1/track/spotify/${link.id}`;
  const cached = await cacheGet<Track>(key);
  if (cached?.id) return { ok: true, track: cached };

  const client = spotifyClient(env);
  if (!client) return failure('upstream_error', NOT_CONFIGURED);
  const result = await client.getTrack(link.id);
  if (result.ok) {
    const put = cachePut(key, result.track, TRACK_TTL_SECONDS);
    if (waitUntil) waitUntil(put);
    else await put;
  }
  return result;
}

/** GET /api/spotify/track?url=<track link> */
export async function handleTrack(request: Request, env: Env, ctx: ExecutionContext) {
  const raw = new URL(request.url).searchParams.get('url') ?? '';
  const result = await loadTrack(env, raw, (p) => ctx.waitUntil(p));
  return result.ok ? Response.json({ track: result.track }) : errorResponse(result.error);
}
