import type { Track } from '@aux-royale/shared';
import { describe, expect, it } from 'vitest';
import { FIXTURE_YOUTUBE_ID } from '../src/music/fixtures';
import { cleanTitle, isConfidentMatch, videoHint } from '../src/music/match';
import { YouTubeClient } from '../src/music/youtube';
import {
  isDone,
  jobPlaylist,
  runMatchStep,
  startMatchJob,
  type MatchJob,
} from '../src/music/youtubeMatch';

const track = (title: string, ...artists: string[]): Track => ({
  source: 'spotify',
  id: `${title}-${artists.join()}`,
  title,
  artists,
  durationMs: 1,
});

describe('reading video titles', () => {
  it.each([
    ['Artist - Song (Official Video)', 'Artist - Song'],
    ['Song [Official Music Video] [HD]', 'Song'],
    ['Song (Lyrics) | Some Show', 'Song'],
    ['Song (Acoustic)', 'Song (Acoustic)'],
    ['"Song" Official Video', 'Song'],
  ])('cleans %s', (raw, clean) => {
    expect(cleanTitle(raw)).toBe(clean);
  });

  it('takes the artist from the title, else from the channel', () => {
    expect(videoHint('Daft Punk - One More Time (Official Video)', 'Whoever')).toEqual({
      artist: 'Daft Punk',
      title: 'One More Time',
    });
    expect(videoHint('Harder Better [Lyrics]', 'Daft Punk - Topic')).toEqual({
      artist: 'Daft Punk',
      title: 'Harder Better',
    });
    expect(videoHint('Rolling in the Deep', 'AdeleVEVO').artist).toBe('Adele');
  });
});

describe('confident matches only', () => {
  const hint = { title: 'One More Time', artist: 'Daft Punk' };
  it('accepts the same song, ignoring case, accents, feat. credits and remaster suffixes', () => {
    expect(isConfidentMatch(hint, track('One More Time', 'Daft Punk'))).toBe(true);
    expect(isConfidentMatch(hint, track('One More Time - Radio Edit', 'Daft Punk'))).toBe(true);
    expect(
      isConfidentMatch(
        { title: 'Despacito ft. Daddy Yankee', artist: 'Luis Fonsi' },
        track('Despacito', 'Luis Fonsi', 'Daddy Yankee'),
      ),
    ).toBe(true);
    expect(isConfidentMatch({ title: 'Cafe', artist: 'Beyonce' }, track('Café', 'Beyoncé'))).toBe(
      true,
    );
  });
  it('keeps "with" in titles', () => {
    const stay = { title: 'Stay With Me', artist: 'Sam Smith' };
    expect(isConfidentMatch(stay, track('Stay', 'Sam Smith'))).toBe(false);
    expect(isConfidentMatch(stay, track('Stay With Me', 'Sam Smith'))).toBe(true);
  });
  it('rejects a different song or a cover by someone else', () => {
    expect(isConfidentMatch(hint, track('Around the World', 'Daft Punk'))).toBe(false);
    expect(isConfidentMatch(hint, track('One More Time', 'Karaoke Kings'))).toBe(false);
    expect(
      isConfidentMatch({ title: 'One More Time', artist: '' }, track('One More Time', 'X')),
    ).toBe(false);
  });
});

/** Fake YouTube API: two pages, with a deleted and a private video. */
function fakeYouTube(opts: { status?: number; reason?: string } = {}) {
  const calls: string[] = [];
  const item = (id: string, title: string, privacyStatus = 'public') => ({
    snippet: { title, videoOwnerChannelTitle: 'Band - Topic', resourceId: { videoId: id } },
    status: { privacyStatus },
  });
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}?${url.searchParams.get('pageToken') ?? ''}`);
    if (opts.status) {
      return Response.json(
        { error: { errors: [{ reason: opts.reason }] } },
        { status: opts.status },
      );
    }
    if (url.pathname.endsWith('/playlists')) {
      return Response.json({
        items: [
          {
            snippet: { title: 'Mix', channelTitle: 'Me', thumbnails: { high: { url: 'cover' } } },
            contentDetails: { itemCount: 5 },
          },
        ],
      });
    }
    if (url.searchParams.get('pageToken') === 'p2') {
      return Response.json({
        items: [item('c', 'Song C'), item('a', 'Song A again')],
        pageInfo: { totalResults: 5 },
      });
    }
    return Response.json({
      items: [item('a', 'Song A'), item('x', 'Deleted video'), item('p', 'Secret', 'private')],
      nextPageToken: 'p2',
      pageInfo: { totalResults: 5 },
    });
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('YouTubeClient', () => {
  it('pages through a playlist, skipping deleted, private and repeated videos', async () => {
    const yt = fakeYouTube();
    const r = await new YouTubeClient('key', yt.fetchFn).getPlaylist('PL1');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.playlist).toMatchObject({
      name: 'Mix',
      owner: 'Me',
      artworkUrl: 'cover',
      totalItems: 5,
    });
    expect(r.playlist.videos.map((v) => v.videoId)).toEqual(['a', 'c']);
    expect(yt.calls).toEqual([
      '/youtube/v3/playlists?',
      '/youtube/v3/playlistItems?',
      '/youtube/v3/playlistItems?p2',
    ]);
  });

  it('explains missing playlists and a used-up quota', async () => {
    const missing = new YouTubeClient('k', fakeYouTube({ status: 404 }).fetchFn);
    expect(await missing.getPlaylist('PL1')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    const quota = new YouTubeClient(
      'k',
      fakeYouTube({ status: 403, reason: 'quotaExceeded' }).fetchFn,
    );
    expect(await quota.getPlaylist('PL1')).toMatchObject({
      ok: false,
      error: { code: 'rate_limited', message: /daily allowance/ },
    });
  });
});

describe('matching a YouTube playlist in steps (fixtures)', () => {
  const env = { MUSIC_FIXTURES: '1' } as Env;
  const start = async (need: number) => {
    const r = await startMatchJob(env, {
      playerId: 'alice',
      url: 'yt',
      playlistId: FIXTURE_YOUTUBE_ID,
      need,
      seed: 'seed',
    });
    if (!r.ok) throw new Error(r.error.message);
    return r.job;
  };

  it('matches the real songs and leaves out the rest', async () => {
    let job: MatchJob = await start(50);
    expect(job.queue).toHaveLength(9); // the deleted video never makes it in
    job = await runMatchStep(env, job, 40);
    expect(isDone(job)).toBe(true);
    expect(job.matched).toHaveLength(8);
    const playlist = jobPlaylist(job);
    expect(playlist).toMatchObject({ source: 'youtube', name: 'Fixture Tube Mix' });
    expect(playlist.tracks.every((t) => t.source === 'spotify')).toBe(true);
  });

  it('stops at the budget and carries on in the next step, and stops once it has enough', async () => {
    // Fresh video ids under another playlist id, so nothing is cached yet.
    const warm = await start(50);
    let job: MatchJob = {
      ...warm,
      playlistId: 'PLbudgetTest',
      need: 5,
      queue: warm.queue.map((v) => ({ ...v, videoId: `b-${v.videoId}` })),
    };
    job = await runMatchStep(env, job, 2);
    expect(job.queue).toHaveLength(7);
    expect(isDone(job)).toBe(false);
    for (let i = 0; i < 5 && !isDone(job); i++) job = await runMatchStep(env, job, 2);
    expect(job.matched).toHaveLength(5);
    expect(isDone(job)).toBe(true);
  });

  it('says so when YouTube isn’t set up', async () => {
    const r = await startMatchJob({} as Env, {
      playerId: 'a',
      url: 'yt',
      playlistId: 'PL1',
      need: 3,
      seed: 's',
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'unsupported', message: /set up/ } });
  });
});
