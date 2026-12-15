export type MusicSource = 'spotify' | 'youtube';

export type MusicLink =
  | { source: 'spotify'; kind: SpotifyKind; id: string }
  | { source: 'youtube'; kind: 'playlist'; id: string };

type SpotifyKind = 'playlist' | 'album' | 'track';

export type LinkResult = { ok: true; link: MusicLink } | { ok: false; error: string };

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const YOUTUBE_PLAYLIST_ID = /^[A-Za-z0-9_-]{12,64}$/;
const SPOTIFY_HOSTS = new Set(['open.spotify.com', 'play.spotify.com']);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const fail = (error: string): LinkResult => ({ ok: false, error });
const UNSUPPORTED = 'Paste a Spotify playlist or album link, or a YouTube Music playlist.';

/** Links that hold a list of songs (what a playlist field accepts). */
export function isSongList(link: MusicLink): boolean {
  return link.kind === 'playlist' || link.kind === 'album';
}

/** Error for a single-song link pasted where a list of songs is needed. */
export const NOT_A_LIST = 'That’s a song link. Paste a playlist or album.';

/**
 * Parse anything a player might paste: share links (with tracking params), locale-prefixed
 * Spotify URLs, `spotify:` URIs, and YouTube / YouTube Music playlist links.
 * YouTube is playlist-only; single tracks are Spotify-only.
 */
export function parseMusicLink(raw: string): LinkResult {
  const input = raw.trim();
  if (!input) return fail(UNSUPPORTED);

  const uri = /^spotify:(playlist|album|track):([A-Za-z0-9]+)$/.exec(input);
  if (uri) return spotify(uri[1] as SpotifyKind, uri[2]!);

  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return fail(UNSUPPORTED);
  }
  const host = url.hostname.toLowerCase();

  if (host === 'spotify.link' || host.endsWith('.app.link')) {
    return fail('Short links don’t work here. Open it in Spotify and copy the full link.');
  }

  if (SPOTIFY_HOSTS.has(host)) {
    // Paths look like /playlist/ID, /album/ID, /intl-de/track/ID, /embed/playlist/ID
    const parts = url.pathname.split('/').filter(Boolean);
    const i = parts.findIndex((p) => p === 'playlist' || p === 'album' || p === 'track');
    if (i === -1 || !parts[i + 1]) {
      return fail('That Spotify link isn’t a playlist, album or song.');
    }
    return spotify(parts[i] as SpotifyKind, parts[i + 1]!);
  }

  if (YOUTUBE_HOSTS.has(host)) {
    const list = url.searchParams.get('list');
    if (!list) {
      return fail(
        'YouTube is only supported for playlists. Use a link with “list=” in it, or a Spotify track.',
      );
    }
    if (/^(RD|LL|WL|LM)/.test(list)) {
      return fail('Auto-generated mixes and personal lists can’t be read. Use a regular playlist.');
    }
    if (!YOUTUBE_PLAYLIST_ID.test(list)) return fail('That YouTube playlist link looks broken.');
    return { ok: true, link: { source: 'youtube', kind: 'playlist', id: list } };
  }

  return fail(UNSUPPORTED);
}

function spotify(kind: SpotifyKind, id: string): LinkResult {
  if (!SPOTIFY_ID.test(id)) return fail('That Spotify link looks broken.');
  return { ok: true, link: { source: 'spotify', kind, id } };
}

/** Canonical URL for a parsed link, e.g. for saving to a profile. */
export function musicLinkUrl(link: MusicLink): string {
  return link.source === 'spotify'
    ? `https://open.spotify.com/${link.kind}/${link.id}`
    : `https://music.youtube.com/playlist?list=${link.id}`;
}
