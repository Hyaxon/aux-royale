import { useEffect, useRef, useState } from 'react';
import type { Track } from '@aux-royale/shared';
import {
  audio,
  loadPreview,
  previewUrl,
  setVolume,
  unlockAudio,
  useAudioRunning,
  useVolume,
} from './audio';
import { useLeadInTicks } from './leadIn';
import { loadSpotifyIFrameApi, spotifyTrackUri, type SpotifyEmbedController } from './spotifyEmbed';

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
 * Plays the current song: its Deezer preview through the game's own audio (volume, mute, precise
 * sync), or Spotify's embedded player when Deezer has no preview for it. Either way playback starts
 * at the server-scheduled time so everyone hears it together, and late joiners pick up mid-song.
 */
export function SongPlayer(props: Props) {
  const { track } = props;
  // A metronome count-in during the pause before the song, whichever player plays it.
  useLeadInTicks(props.startsAt, props.active, props.serverNow);
  const url = previewUrl(track);
  // The loaded preview, tagged with the song it belongs to; anything else means still loading.
  const [result, setResult] = useState<{ url: string; buffer: AudioBuffer | null } | null>(null);
  useEffect(() => {
    let live = true;
    void loadPreview(track).then((buffer) => live && setResult({ url, buffer }));
    return () => {
      live = false;
    };
  }, [track, url]);

  const loaded = result?.url === url ? result : null;
  if (loaded && !loaded.buffer) return <SpotifyEmbedPlayer {...props} />;
  return <PreviewPlayer {...props} buffer={loaded?.buffer ?? null} />;
}

/** Schedules the preview against the server clock; rescheduled when sound gets turned on. */
/**
 * Plays the preview once, starting on the server's schedule. It plays the whole preview, not just
 * the round: when the round is shorter (15-second clips of a 30-second preview), the music keeps
 * going through the reveal until the preview ends or the next song's countdown takes over (this
 * player is unmounted then, which stops it).
 */
function PreviewPlayer({
  buffer,
  startsAt,
  serverNow,
  active,
}: Props & { buffer: AudioBuffer | null }) {
  const running = useAudioRunning();
  const playing = useRef<{ startsAt: number; src: AudioBufferSourceNode; fade: GainNode } | null>(
    null,
  );

  useEffect(() => {
    // Only starting depends on `active`; the round ending doesn't stop the music.
    if (!buffer || !active || !running || startsAt === 0) return;
    if (playing.current?.startsAt === startsAt) return; // already playing this one
    const { ctx, master } = audio();
    const lead = (startsAt - serverNow()) / 1000;
    const offset = Math.max(0, -lead);
    const length = buffer.duration - offset;
    if (length <= 0.05) return;
    const when = ctx.currentTime + Math.max(0, lead);
    const end = when + length;
    // A short fade at each end avoids clicks.
    const fade = ctx.createGain();
    fade.connect(master);
    fade.gain.setValueAtTime(0, when);
    fade.gain.linearRampToValueAtTime(1, when + 0.04);
    fade.gain.setValueAtTime(1, Math.max(when + 0.04, end - 0.6));
    fade.gain.linearRampToValueAtTime(0, end);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(fade);
    src.start(when, offset);
    src.stop(end);
    playing.current = { startsAt, src, fade };
  }, [buffer, active, running, startsAt, serverNow]);

  // Stop when this song's player goes away (the next song is starting, or the game ended).
  useEffect(
    () => () => {
      const p = playing.current;
      playing.current = null;
      if (!p) return;
      const { ctx } = audio();
      // Fade out quickly rather than cutting off.
      p.fade.gain.cancelScheduledValues(ctx.currentTime);
      p.fade.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      try {
        p.src.stop(ctx.currentTime + 0.3);
      } catch {
        // already stopped
      }
    },
    [],
  );

  return (
    <div className="player preview-player">
      <VolumeControl />
      <a
        className="muted small preview-credit"
        href="https://www.deezer.com"
        target="_blank"
        rel="noreferrer"
      >
        Previews by Deezer
      </a>
    </div>
  );
}

function VolumeControl() {
  const { level, muted } = useVolume();
  // The browser hasn't allowed sound yet (no tap on the page so far): show it as muted, so the
  // natural tap on "unmute" is the one that turns sound on.
  const locked = !useAudioRunning();
  const pct = locked ? 0 : Math.round((muted ? 0 : level) * 100);
  const toggle = () => {
    if (locked) {
      unlockAudio();
      if (muted || level === 0) setVolume({ muted: false, level: level || 0.5 });
      return;
    }
    // Unmuting at zero would stay silent, so come back at half volume.
    setVolume(muted || level === 0 ? { muted: false, level: level || 0.5 } : { muted: true });
  };
  return (
    <div className="volume">
      <button
        type="button"
        className="icon-btn"
        aria-label={locked ? 'Turn on sound' : pct === 0 ? 'Unmute' : 'Mute'}
        aria-pressed={pct === 0}
        title={locked ? 'Turn on sound' : pct === 0 ? 'Unmute' : 'Mute'}
        onClick={toggle}
      >
        <VolumeIcon pct={pct} />
      </button>
      <input
        type="range"
        className="volume-range"
        min={0}
        max={100}
        value={pct}
        aria-label="Volume"
        aria-valuetext={`${pct}%`}
        style={{ '--fill': `${pct}%` } as React.CSSProperties}
        onChange={(e) => {
          if (locked) unlockAudio();
          setVolume({ level: Number(e.target.value) / 100, muted: false });
        }}
      />
    </div>
  );
}

/** Speaker with no, one or two waves (or a cross when silent). */
function VolumeIcon({ pct }: { pct: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
      {pct === 0 ? (
        <path d="M16 9.5l5 5M21 9.5l-5 5" />
      ) : (
        <>
          <path d="M15.5 9.2a4 4 0 0 1 0 5.6" />
          {pct >= 50 && <path d="M18.3 6.6a7.6 7.6 0 0 1 0 10.8" />}
        </>
      )}
    </svg>
  );
}

/**
 * Fallback: Spotify's embedded player, for songs without a Deezer preview. Clips are 30 seconds at
 * most, so Spotify's preview (what everyone gets without signing in) covers the whole round.
 */
function SpotifyEmbedPlayer({ track, startsAt, serverNow, active }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<SpotifyEmbedController | null>(null);
  const [failed, setFailed] = useState(false);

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
            if (!canceled) setController(c);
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
  // starting on schedule. Like the preview player it plays through past the round's end, and
  // stops when it's unmounted (the embed is destroyed).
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
    return () => clearTimeout(startTimer);
  }, [controller, startsAt, active, serverNow]);

  return (
    <div className="player">
      <div ref={host} className="player-embed" />
      {failed && (
        <p className="muted small">
          The Spotify player couldn’t load. Check your connection or ad blocker.
        </p>
      )}
    </div>
  );
}

/** The embed throws if poked before its track has loaded; a missed play/pause is harmless. */
function safely(fn: () => void) {
  try {
    fn();
  } catch {
    // ignore
  }
}
