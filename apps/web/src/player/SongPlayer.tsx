import { useEffect, useRef, useState } from 'react';
import type { Track } from '@aux-royale/shared';
import {
  isPreview,
  loadSpotifyIFrameApi,
  spotifyTrackUri,
  type SpotifyEmbedController,
} from './spotifyEmbed';

interface Props {
  track: Track;
  /** Server-clock times for this clip. */
  startsAt: number;
  endsAt: number;
  serverNow: () => number;
  /** False after the clip: keep the embed visible but stop playback. */
  active: boolean;
}

/**
 * Plays the current song in an embedded Spotify player, starting at the server-scheduled time so
 * everyone hears it together. Late joiners seek to the right position. Logged-out listeners get
 * Spotify's 30-second preview; anyone logged into Spotify in this browser hears the full track.
 */
export function SongPlayer({ track, startsAt, endsAt, serverNow, active }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<SpotifyEmbedController | null>(null);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(previewDetected);

  // Create the embed once.
  useEffect(() => {
    let canceled = false;
    let created: SpotifyEmbedController | null = null;
    loadSpotifyIFrameApi()
      .then((api) => {
        if (canceled || !host.current) return;
        const el = document.createElement('div');
        host.current.replaceChildren(el);
        api.createController(
          el,
          { uri: spotifyTrackUri(track.id), width: '100%', height: 80 },
          (c) => {
            created = c;
            if (canceled) return;
            c.addListener('playback_update', ({ data }) => {
              if (isPreview(data.duration, track.durationMs)) {
                previewDetected = true;
                setPreview(true);
              }
            });
            setController(c);
          },
        );
      })
      .catch(() => setFailed(true));
    return () => {
      canceled = true;
      created?.destroy();
    };
    // The embed is created once; track changes go through loadUri below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The embed is created with this round's track (one player per round), so it only needs
  // starting on schedule and stopping when the clip ends.
  const started = useRef(false);
  useEffect(() => {
    if (!controller || !active) return;
    // Start once per round. If this effect runs again mid-song, leave playback alone: calling
    // play() and seeking again would make the audio skip.
    const start = () => {
      if (started.current) return;
      const lateBy = Math.max(0, serverNow() - startsAt);
      safely(() => controller.play());
      if (lateBy > 1000) safely(() => controller.seek(lateBy / 1000));
      started.current = true;
    };
    const startTimer = setTimeout(start, Math.max(0, startsAt - serverNow()));
    const stopTimer = setTimeout(
      () => started.current && safely(() => controller.pause()),
      Math.max(0, endsAt - serverNow()),
    );
    return () => {
      clearTimeout(startTimer);
      clearTimeout(stopTimer);
    };
  }, [controller, startsAt, endsAt, active, serverNow]);

  useEffect(() => {
    if (controller && !active && started.current) safely(() => controller.pause());
  }, [controller, active]);

  return (
    <div className="player">
      <div ref={host} className="player-embed" />
      {preview && !failed && (
        <p className="muted small">
          You’re hearing Spotify’s short preview. For full songs, log in at{' '}
          <a href="https://open.spotify.com" target="_blank" rel="noreferrer">
            open.spotify.com
          </a>{' '}
          in this browser, then come back.
        </p>
      )}
      {failed && (
        <p className="muted small">
          The Spotify player couldn’t load. Check your connection or ad blocker.
        </p>
      )}
    </div>
  );
}

/**
 * Logged-out listeners get a clip of under 30 seconds instead of the song. Once spotted, the hint
 * stays up for the rest of the session (each round's player starts fresh).
 */
let previewDetected = false;

/** The embed throws if poked before its track has loaded; a missed play/pause is harmless. */
function safely(fn: () => void) {
  try {
    fn();
  } catch {
    // ignore
  }
}
