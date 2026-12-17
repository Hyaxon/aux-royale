import type { Track } from '@aux-royale/shared';
import { isConfidentMatch } from './match';

/**
 * Deezer's public API, used only to find 30-second preview MP3s for songs we already know from
 * Spotify. No key or account: track lookups are open. Preview links expire after about 15
 * minutes, so they are looked up when needed, never stored.
 *
 * Matching: by ISRC first (the same recording, exactly), then by title and artist through the
 * same confident-match rules as YouTube playlists. A song with no confident match has no preview.
 */

const API = 'https://api.deezer.com';

type Fetch = typeof fetch;

export interface DeezerPreview {
  deezerId: number;
  /** Signed MP3 link, valid for minutes. */
  previewUrl: string;
}

/** What we know about a song when asking for its preview. */
export interface PreviewQuery {
  isrc?: string;
  title: string;
  artist: string;
}

interface DeezerTrack {
  id?: number;
  title?: string;
  title_short?: string;
  preview?: string;
  readable?: boolean;
  artist?: { name?: string };
  error?: { code?: number; message?: string };
}

export class DeezerError extends Error {
  constructor(readonly status: number) {
    super(`Deezer HTTP ${status}`);
  }
}

export class DeezerClient {
  constructor(
    // Wrapped: calling the global fetch as a method of another object throws "Illegal invocation".
    private readonly fetchFn: Fetch = (input, init) => fetch(input, init),
  ) {}

  /** The song's preview, or null when Deezer has no confident match with a preview. */
  async findPreview(q: PreviewQuery): Promise<DeezerPreview | null> {
    if (q.isrc) {
      const t = await this.get<DeezerTrack>(`/track/isrc:${encodeURIComponent(q.isrc)}`);
      const hit = playable(t);
      if (hit) return hit;
    }
    if (!q.title) return null;
    const hint = { title: q.title, artist: q.artist };
    const text = q.artist ? `artist:"${q.artist}" track:"${q.title}"` : q.title;
    const page = await this.get<{ data?: DeezerTrack[] }>(
      `/search/track?limit=10&q=${encodeURIComponent(text)}`,
    );
    for (const t of page.data ?? []) {
      const candidate: Track = {
        source: 'spotify',
        id: String(t.id ?? ''),
        title: t.title ?? '',
        artists: t.artist?.name ? [t.artist.name] : [],
        durationMs: 0,
      };
      const hit = playable(t);
      if (hit && isConfidentMatch(hint, candidate)) return hit;
    }
    return null;
  }

  /** Download a preview found by `findPreview`. */
  async fetchAudio(previewUrl: string): Promise<Response> {
    const res = await this.fetchFn(previewUrl);
    if (!res.ok || !res.body) throw new DeezerError(res.status);
    return res;
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${API}${path}`);
    if (!res.ok) throw new DeezerError(res.status);
    return (await res.json()) as T;
  }
}

/** A track we can play: found (Deezer reports "no data" as a 200 with an error body) with a preview. */
function playable(t: DeezerTrack): DeezerPreview | null {
  if (t.error || !t.id || !t.preview || t.readable === false) return null;
  if (!/^https:\/\/[a-z0-9.-]+\.dzcdn\.net\//.test(t.preview)) return null;
  return { deezerId: t.id, previewUrl: t.preview };
}
