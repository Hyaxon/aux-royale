import type { PlaylistError } from '@aux-royale/shared';

/**
 * Minimal YouTube Data API v3 client (API key, no sign-in). Only reads playlists: their title and
 * the titles of their videos, which are then matched to Spotify tracks. Nothing plays on YouTube.
 * Quota: 1 unit per call, so a 500-video playlist costs 11 of the 10,000 free daily units.
 */

const API = 'https://www.googleapis.com/youtube/v3';
const PAGE_SIZE = 50;
/** Upper bound on videos read from one playlist. */
export const MAX_YOUTUBE_VIDEOS = 500;

type Fetch = typeof fetch;

export interface YouTubeVideo {
  videoId: string;
  title: string;
  /** The uploader's channel, used as an artist hint. */
  channel: string;
}

export interface YouTubePlaylist {
  id: string;
  name: string;
  owner?: string;
  artworkUrl?: string;
  totalItems: number;
  videos: YouTubeVideo[];
}

export type YouTubeResult =
  { ok: true; playlist: YouTubePlaylist } | { ok: false; error: PlaylistError };

interface Thumbs {
  medium?: { url?: string };
  high?: { url?: string };
  default?: { url?: string };
}

class YouTubeHttpError extends Error {
  constructor(
    readonly status: number,
    readonly reason?: string,
  ) {
    super(`YouTube HTTP ${status}${reason ? ` (${reason})` : ''}`);
  }
}

/** Videos that can't be read show up with these placeholder titles. */
const GONE = new Set(['Deleted video', 'Private video']);

export class YouTubeClient {
  constructor(
    private readonly apiKey: string,
    // Wrapped: calling the global fetch as a method of another object throws "Illegal invocation".
    private readonly fetchFn: Fetch = (input, init) => fetch(input, init),
  ) {}

  /** Title, owner and cover only (one call). */
  async getPlaylistInfo(id: string): Promise<YouTubeResult> {
    try {
      return { ok: true, playlist: { ...(await this.info(id)), videos: [] } };
    } catch (e) {
      return { ok: false, error: toError(e) };
    }
  }

  /** The playlist and its readable videos, in playlist order. */
  async getPlaylist(id: string, maxVideos = MAX_YOUTUBE_VIDEOS): Promise<YouTubeResult> {
    try {
      const info = await this.info(id);
      const videos: YouTubeVideo[] = [];
      const seen = new Set<string>();
      let pageToken = '';
      let total = info.totalItems;
      do {
        const page = await this.get<{
          items?: {
            snippet?: {
              title?: string;
              videoOwnerChannelTitle?: string;
              resourceId?: { videoId?: string };
            };
            status?: { privacyStatus?: string };
          }[];
          nextPageToken?: string;
          pageInfo?: { totalResults?: number };
        }>(
          `/playlistItems?part=snippet,status&maxResults=${PAGE_SIZE}&playlistId=${encodeURIComponent(id)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
        );
        total = page.pageInfo?.totalResults ?? total;
        for (const item of page.items ?? []) {
          const s = item.snippet;
          const videoId = s?.resourceId?.videoId;
          const title = s?.title?.trim();
          if (!videoId || !title || GONE.has(title) || seen.has(videoId)) continue;
          if (item.status?.privacyStatus === 'private') continue;
          seen.add(videoId);
          videos.push({ videoId, title, channel: s?.videoOwnerChannelTitle ?? '' });
          if (videos.length >= maxVideos) break;
        }
        pageToken = page.nextPageToken ?? '';
      } while (pageToken && videos.length < maxVideos);
      return { ok: true, playlist: { ...info, totalItems: total, videos } };
    } catch (e) {
      return { ok: false, error: toError(e) };
    }
  }

  private async info(id: string): Promise<Omit<YouTubePlaylist, 'videos'>> {
    const body = await this.get<{
      items?: {
        snippet?: { title?: string; channelTitle?: string; thumbnails?: Thumbs };
        contentDetails?: { itemCount?: number };
      }[];
    }>(`/playlists?part=snippet,contentDetails&id=${encodeURIComponent(id)}`);
    const item = body.items?.[0];
    if (!item?.snippet?.title) throw new YouTubeHttpError(404);
    const t = item.snippet.thumbnails;
    const art = t?.high?.url ?? t?.medium?.url ?? t?.default?.url;
    return {
      id,
      name: item.snippet.title,
      ...(item.snippet.channelTitle && { owner: item.snippet.channelTitle }),
      ...(art && { artworkUrl: art }),
      totalItems: item.contentDetails?.itemCount ?? 0,
    };
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${API}${path}&key=${encodeURIComponent(this.apiKey)}`);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: { errors?: { reason?: string }[] };
      } | null;
      throw new YouTubeHttpError(res.status, body?.error?.errors?.[0]?.reason);
    }
    return (await res.json()) as T;
  }
}

function toError(e: unknown): PlaylistError {
  if (!(e instanceof YouTubeHttpError)) console.error('YouTube request failed', e);
  if (e instanceof YouTubeHttpError) {
    if (e.status === 404 || e.reason === 'playlistNotFound') {
      return {
        code: 'not_found',
        message: "Couldn't find that YouTube playlist. Make sure it's public or unlisted.",
      };
    }
    if (e.status === 403 && /quota/i.test(e.reason ?? '')) {
      return {
        code: 'rate_limited',
        message: 'YouTube playlists are out of their daily allowance. Try a Spotify playlist.',
      };
    }
    if (e.status === 403 && e.reason === 'playlistItemsNotAccessible') {
      return { code: 'not_found', message: 'That YouTube playlist is private.' };
    }
  }
  return { code: 'upstream_error', message: "Couldn't reach YouTube. Try again shortly." };
}
