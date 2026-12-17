import type { Playlist, PlaylistError, Track } from '@aux-royale/shared';

/** Upper bound on tracks read from one playlist, to protect the shared API quota. */
export const MAX_PLAYLIST_TRACKS = 500;
const PAGE_SIZE = 50;
const API = 'https://api.spotify.com/v1';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

type Fetch = typeof fetch;
export type PlaylistResult = { ok: true; playlist: Playlist } | { ok: false; error: PlaylistError };
export type TracksResult = { ok: true; tracks: Track[] } | { ok: false; error: PlaylistError };
export type TrackResult = { ok: true; track: Track } | { ok: false; error: PlaylistError };

/** Spotify caps search pages at 10 results for apps in development mode. */
export const SEARCH_LIMIT = 10;

interface Token {
  value: string;
  expiresAt: number;
}

interface SpotifyImage {
  url: string;
  width?: number | null;
}
interface SpotifyTrackItem {
  type?: string;
  id?: string | null;
  name?: string;
  duration_ms?: number;
  is_local?: boolean;
  artists?: { name: string }[];
  album?: { name?: string; images?: SpotifyImage[] };
  external_ids?: { isrc?: string };
}

/** ISRCs are 12 characters: country, registrant, year, designation (e.g. USWB19901214). */
export const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
interface SpotifyPlaylistItem {
  is_local?: boolean;
  /** Renamed from `track` in Feb 2026; accept both. */
  item?: SpotifyTrackItem | null;
  track?: SpotifyTrackItem | null;
}

class SpotifyHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(`Spotify HTTP ${status}`);
  }
}

/** Smallest image that is still at least `min` px wide, else the largest. */
function pickImage(images: SpotifyImage[] | undefined, min = 300): string | undefined {
  if (!images?.length) return undefined;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= min) ?? sorted.at(-1))?.url;
}

export function normalizeTrack(entry: SpotifyPlaylistItem): Track | null {
  const t = entry.item ?? entry.track;
  if (!t || entry.is_local || t.is_local || !t.id || !t.name) return null;
  if (t.type && t.type !== 'track') return null; // podcasts episodes etc.
  return {
    source: 'spotify',
    id: t.id,
    title: t.name,
    artists: (t.artists ?? []).map((a) => a.name).filter(Boolean),
    ...(t.album?.name && { album: t.album.name }),
    ...(pickImage(t.album?.images) && { artworkUrl: pickImage(t.album?.images) }),
    durationMs: t.duration_ms ?? 0,
    ...(isrcOf(t) && { isrc: isrcOf(t) }),
  };
}

function isrcOf(t: SpotifyTrackItem): string | undefined {
  const isrc = t.external_ids?.isrc?.trim().toUpperCase();
  return isrc && ISRC_PATTERN.test(isrc) ? isrc : undefined;
}

/**
 * Minimal Spotify Web API client using the Client Credentials flow (no user login).
 * The access token is cached per isolate until shortly before it expires.
 */
export class SpotifyClient {
  private token: Token | null = null;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    // Wrapped: calling the global fetch as a method of another object throws "Illegal invocation".
    private readonly fetchFn: Fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  async getPlaylist(id: string, maxTracks = MAX_PLAYLIST_TRACKS): Promise<PlaylistResult> {
    try {
      const meta = await this.get<{
        name: string;
        owner?: { display_name?: string };
        images?: SpotifyImage[];
        items?: { total?: number };
        tracks?: { total?: number };
      }>(`/playlists/${id}?fields=name,owner(display_name),images,items(total),tracks(total)`);
      const totalItems = meta.items?.total ?? meta.tracks?.total ?? 0;

      const tracks: Track[] = [];
      const seen = new Set<string>();
      let offset = 0;
      while (offset < Math.min(totalItems, maxTracks)) {
        const page = await this.get<{ items: SpotifyPlaylistItem[]; next: string | null }>(
          `/playlists/${id}/items?limit=${PAGE_SIZE}&offset=${offset}`,
        );
        for (const entry of page.items) {
          const track = normalizeTrack(entry);
          if (track && !seen.has(track.id) && tracks.length < maxTracks) {
            seen.add(track.id);
            tracks.push(track);
          }
        }
        if (!page.next || page.items.length === 0) break;
        offset += PAGE_SIZE;
      }

      return {
        ok: true,
        playlist: {
          source: 'spotify',
          id,
          name: meta.name,
          ...(meta.owner?.display_name && { owner: meta.owner.display_name }),
          ...(pickImage(meta.images) && { artworkUrl: pickImage(meta.images) }),
          totalItems,
          truncated: totalItems > maxTracks,
          tracks,
        },
      };
    } catch (e) {
      return { ok: false, error: toPlaylistError(e, 'playlist') };
    }
  }

  /**
   * An album, read like a playlist. Album track lists leave out the album itself, so each track
   * gets the album's name and cover.
   */
  async getAlbum(id: string, maxTracks = MAX_PLAYLIST_TRACKS): Promise<PlaylistResult> {
    try {
      type Page = { items?: (SpotifyTrackItem | null)[]; next?: string | null; total?: number };
      const meta = await this.get<{
        name: string;
        artists?: { name: string }[];
        images?: SpotifyImage[];
        total_tracks?: number;
        tracks?: Page;
      }>(`/albums/${id}`);
      const album = { name: meta.name, images: meta.images };
      const totalItems = meta.total_tracks ?? meta.tracks?.total ?? 0;
      const tracks: Track[] = [];
      const seen = new Set<string>();
      const add = (page: Page | undefined) => {
        for (const t of page?.items ?? []) {
          const track = t && normalizeTrack({ track: { ...t, album } });
          if (track && !seen.has(track.id) && tracks.length < maxTracks) {
            seen.add(track.id);
            tracks.push(track);
          }
        }
      };
      add(meta.tracks);
      let offset = meta.tracks?.items?.length ?? 0;
      let more = Boolean(meta.tracks?.next);
      while (more && offset < Math.min(totalItems, maxTracks)) {
        const page = await this.get<Page>(
          `/albums/${id}/tracks?limit=${PAGE_SIZE}&offset=${offset}`,
        );
        add(page);
        const n = page.items?.length ?? 0;
        more = Boolean(page.next) && n > 0;
        offset += n;
      }
      const artists = (meta.artists ?? []).map((a) => a.name).filter(Boolean);
      return {
        ok: true,
        playlist: {
          source: 'spotify',
          kind: 'album',
          id,
          name: meta.name,
          ...(artists.length > 0 && { owner: artists.join(', ') }),
          ...(pickImage(meta.images) && { artworkUrl: pickImage(meta.images) }),
          totalItems,
          truncated: totalItems > maxTracks,
          tracks,
        },
      };
    } catch (e) {
      return { ok: false, error: toPlaylistError(e, 'album') };
    }
  }

  /** Track search, best matches first. */
  async searchTracks(query: string, limit = SEARCH_LIMIT): Promise<TracksResult> {
    try {
      const q = encodeURIComponent(query);
      const body = await this.get<{ tracks?: { items?: (SpotifyTrackItem | null)[] } }>(
        `/search?type=track&limit=${Math.min(limit, SEARCH_LIMIT)}&q=${q}`,
      );
      const tracks = (body.tracks?.items ?? [])
        .map((t) => normalizeTrack({ track: t }))
        .filter((t): t is Track => t !== null);
      return { ok: true, tracks };
    } catch (e) {
      return { ok: false, error: toPlaylistError(e, 'search') };
    }
  }

  async getTrack(id: string): Promise<TrackResult> {
    try {
      const t = await this.get<SpotifyTrackItem>(`/tracks/${id}`);
      const track = normalizeTrack({ track: t });
      if (!track) throw new SpotifyHttpError(404);
      return { ok: true, track };
    } catch (e) {
      return { ok: false, error: toPlaylistError(e, 'track') };
    }
  }

  private async get<T>(path: string, retried = false): Promise<T> {
    const token = await this.getToken();
    const res = await this.fetchFn(`${API}${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (res.status === 401 && !retried) {
      this.token = null; // expired or revoked: refresh once
      return this.get<T>(path, true);
    }
    if (!res.ok) {
      const retryAfter = Number(res.headers.get('retry-after')) || undefined;
      throw new SpotifyHttpError(res.status, retryAfter);
    }
    return (await res.json()) as T;
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now()) return this.token.value;
    const res = await this.fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${btoa(`${this.clientId}:${this.clientSecret}`)}`,
      },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) throw new SpotifyHttpError(res.status);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    // Refresh a minute early to avoid racing the expiry.
    this.token = {
      value: body.access_token,
      expiresAt: this.now() + (body.expires_in - 60) * 1000,
    };
    return this.token.value;
  }
}

const NOT_FOUND = {
  playlist: "Couldn't find that playlist. Make sure it's public.",
  album: "Couldn't find that album.",
  track: "Couldn't find that song.",
  search: "Couldn't search for that.",
};

function toPlaylistError(e: unknown, what: keyof typeof NOT_FOUND): PlaylistError {
  if (!(e instanceof SpotifyHttpError)) console.error('Spotify request failed', e);
  if (e instanceof SpotifyHttpError) {
    if (e.status === 404 || e.status === 400) {
      return { code: 'not_found', message: NOT_FOUND[what] };
    }
    if (e.status === 429) {
      return { code: 'rate_limited', message: 'Spotify is busy right now. Try again in a minute.' };
    }
  }
  return { code: 'upstream_error', message: "Couldn't reach Spotify. Try again shortly." };
}
