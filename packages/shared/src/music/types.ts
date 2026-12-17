import type { MusicSource } from './links';

/** A playable song, normalized across Spotify and YouTube. */
export interface Track {
  source: MusicSource;
  /** Spotify track id or YouTube video id. */
  id: string;
  title: string;
  artists: string[];
  album?: string;
  artworkUrl?: string;
  durationMs: number;
  /** International Standard Recording Code, when Spotify gives one: finds the same recording on Deezer. */
  isrc?: string;
}

export interface Playlist {
  source: MusicSource;
  /** Albums load like playlists; this only changes the wording. Missing means playlist. */
  kind?: 'playlist' | 'album';
  id: string;
  name: string;
  owner?: string;
  artworkUrl?: string;
  /** Total items in the source playlist, including ones we skipped. */
  totalItems: number;
  /** True when the playlist was longer than we read. */
  truncated: boolean;
  tracks: Track[];
}

export type PlaylistErrorCode =
  'invalid_link' | 'not_found' | 'unsupported' | 'rate_limited' | 'upstream_error';

export interface PlaylistError {
  code: PlaylistErrorCode;
  message: string;
}
