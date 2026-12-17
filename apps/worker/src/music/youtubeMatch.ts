import { createRng, type Playlist, type PlaylistError, type Track } from '@aux-royale/shared';
import { cacheGet, cachePut, spotifyClient, youtubeClient } from './client';
import { isConfidentMatch, searchQuery, videoHint } from './match';
import type { YouTubePlaylist, YouTubeVideo } from './youtube';

/**
 * Turning a YouTube playlist into Spotify tracks, a batch at a time. Each video needs one Spotify
 * search, and the free Workers plan allows about 50 outgoing requests per invocation, so a Lobby
 * runs a job in steps (its first step when the link is submitted, the rest on its alarm) until it
 * has enough songs or runs out of videos. Videos are tried in a seeded random order, so the songs
 * come from all over the playlist, and results are cached per playlist so a replay is cheap.
 */

export interface MatchJob {
  playerId: string;
  url: string;
  playlistId: string;
  /** Matches wanted (the game's draw for this player). */
  need: number;
  info: Omit<YouTubePlaylist, 'videos'>;
  /** Videos not tried yet, in the order they'll be tried. */
  queue: YouTubeVideo[];
  matched: Track[];
}

/** Searches per step after the first, leaving room for the token and cache calls. */
export const SEARCHES_PER_STEP = 38;
/** Total outgoing requests we allow ourselves in the first step (YouTube pages included). */
const FIRST_STEP_BUDGET = 42;

const VIDEOS_TTL = 600;
const MATCHES_TTL = 60 * 60 * 24 * 7;
const videosKey = (id: string) => `/v1/youtube/videos/${id}`;
const matchesKey = (id: string) => `/v2/youtube/matches/${id}`;

/** Video id → matched track (null: tried, no confident match). */
type MatchCache = Record<string, Track | null>;

export const NO_YOUTUBE =
  'YouTube playlists aren’t set up on this server yet. Try a Spotify playlist.';

export type StartResult =
  { ok: true; job: MatchJob; used: number } | { ok: false; error: PlaylistError };

/** Read the playlist (cached for 10 minutes) and queue its videos. `used`: requests spent. */
export async function startMatchJob(
  env: Env,
  args: { playerId: string; url: string; playlistId: string; need: number; seed: string },
): Promise<StartResult> {
  const yt = youtubeClient(env);
  if (!yt) return { ok: false, error: { code: 'unsupported', message: NO_YOUTUBE } };
  let used = 1;
  let playlist = await cacheGet<YouTubePlaylist>(videosKey(args.playlistId));
  if (!playlist?.videos) {
    const result = await yt.getPlaylist(args.playlistId);
    if (!result.ok) return result;
    playlist = result.playlist;
    used += 1 + Math.ceil(playlist.videos.length / 50) + 1;
    await cachePut(videosKey(args.playlistId), playlist, VIDEOS_TTL);
  }
  const { videos, ...info } = playlist;
  const rng = createRng(args.seed, 'youtube', args.playerId);
  return {
    ok: true,
    used,
    job: {
      playerId: args.playerId,
      url: args.url,
      playlistId: args.playlistId,
      need: args.need,
      info,
      queue: rng.shuffle(videos),
      matched: [],
    },
  };
}

/** End-to-end tests use tiny steps, so a small playlist still goes through several of them. */
export const stepSize = (env: Env, searches: number) =>
  env.MUSIC_FIXTURES === '1' ? Math.min(searches, 3) : searches;

/** Budget for the first step, given what starting the job used. */
export const firstStepSearches = (used: number) => Math.max(8, FIRST_STEP_BUDGET - used - 3);

/** Try up to `searches` more videos. Returns the updated job (the input is not changed). */
export async function runMatchStep(env: Env, job: MatchJob, searches: number): Promise<MatchJob> {
  const spotify = spotifyClient(env);
  if (!spotify) return { ...job, queue: [] };
  const cache = (await cacheGet<MatchCache>(matchesKey(job.playlistId))) ?? {};
  const matched = [...job.matched];
  const seen = new Set(matched.map((t) => t.id));
  const queue = [...job.queue];
  let spent = 0;
  let learned = false;
  while (queue.length > 0 && matched.length < job.need) {
    const video = queue[0]!;
    let track: Track | null | undefined = cache[video.videoId];
    if (track === undefined) {
      if (spent >= searches) break;
      spent += 1;
      const hint = videoHint(video.title, video.channel);
      const found = await spotify.searchTracks(searchQuery(hint), 5);
      if (!found.ok) break; // rate limited or down: try again next step
      track = found.tracks.find((t) => isConfidentMatch(hint, t)) ?? null;
      cache[video.videoId] = track;
      learned = true;
    }
    queue.shift();
    if (track && !seen.has(track.id)) {
      seen.add(track.id);
      matched.push(track);
    }
  }
  if (learned) await cachePut(matchesKey(job.playlistId), cache, MATCHES_TTL);
  return { ...job, queue, matched };
}

export const isDone = (job: MatchJob) => job.matched.length >= job.need || job.queue.length === 0;

/** The finished job as a playlist of Spotify tracks (its source stays YouTube for wording). */
export function jobPlaylist(job: MatchJob): Playlist {
  return {
    source: 'youtube',
    id: job.info.id,
    name: job.info.name,
    ...(job.info.owner && { owner: job.info.owner }),
    ...(job.info.artworkUrl && { artworkUrl: job.info.artworkUrl }),
    totalItems: job.info.totalItems,
    truncated: false,
    tracks: job.matched,
  };
}
