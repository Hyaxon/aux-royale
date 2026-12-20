import { useSyncExternalStore } from 'react';
import type { Track } from '@aux-royale/shared';

/**
 * The game's own audio: one AudioContext for the page, a master volume, and decoded previews.
 * Browsers start audio suspended until the player taps something; `unlockAudio` must run inside
 * that tap. Playing through Web Audio (instead of an <audio> element) gives precise start times
 * for keeping everyone in sync, and a volume control that also works on iPhones.
 */

const VOLUME_KEY = 'aux:volume';

export interface VolumeSetting {
  /** 0 to 1. */
  level: number;
  muted: boolean;
}

const DEFAULT_VOLUME: VolumeSetting = { level: 0.8, muted: false };

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function readVolume(): VolumeSetting {
  try {
    const v = JSON.parse(
      localStorage.getItem(VOLUME_KEY) ?? 'null',
    ) as Partial<VolumeSetting> | null;
    if (v && typeof v.level === 'number' && v.level >= 0 && v.level <= 1) {
      return { level: v.level, muted: v.muted === true };
    }
  } catch {
    // fall through
  }
  return DEFAULT_VOLUME;
}

let volume: VolumeSetting = typeof localStorage === 'undefined' ? DEFAULT_VOLUME : readVolume();

function applyVolume() {
  if (!ctx || !master) return;
  const target = volume.muted ? 0 : volume.level ** 2; // squared: a slider that feels even
  master.gain.setTargetAtTime(target, ctx.currentTime, 0.03);
}

/** The page's AudioContext and master volume, created on first use. */
export function audio(): { ctx: AudioContext; master: GainNode } {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
    ctx.addEventListener('statechange', notify);
    applyVolume();
  }
  return { ctx, master: master! };
}

/** Call from a tap: lets the page play sound. Also plays one silent sample, which iOS needs. */
export function unlockAudio() {
  const { ctx } = audio();
  void ctx.resume();
  const silent = ctx.createBufferSource();
  silent.buffer = ctx.createBuffer(1, 1, 22050);
  silent.connect(ctx.destination);
  silent.start(0);
}

/**
 * Unlock audio on the first tap, click or key press anywhere in the app, so most players never
 * need to do anything special. Stops listening once audio is running. Anyone still locked out
 * when a song plays sees the volume control as muted, and tapping it unlocks audio.
 */
export function unlockOnFirstGesture() {
  const events = ['pointerdown', 'touchend', 'click', 'keydown'] as const;
  const onGesture = () => {
    unlockAudio();
    if (ctx?.state === 'running') stop();
  };
  const stop = () => events.forEach((e) => window.removeEventListener(e, onGesture, true));
  events.forEach((e) => window.addEventListener(e, onGesture, true));
}

export function setVolume(next: Partial<VolumeSetting>) {
  volume = { ...volume, ...next, level: Math.min(1, Math.max(0, next.level ?? volume.level)) };
  localStorage.setItem(VOLUME_KEY, JSON.stringify(volume));
  applyVolume();
  notify();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useVolume = () => useSyncExternalStore(subscribe, () => volume);

/** Whether audio can play right now (the player has tapped to turn sound on). */
export const useAudioRunning = () =>
  useSyncExternalStore(subscribe, () => ctx?.state === 'running');

/* ------------------------------------------------------------------------------------------------
 * Previews
 * --------------------------------------------------------------------------------------------- */

export function previewUrl(track: Pick<Track, 'isrc' | 'title' | 'artists'>): string {
  const q = new URLSearchParams();
  if (track.isrc) q.set('isrc', track.isrc);
  q.set('title', track.title);
  if (track.artists[0]) q.set('artist', track.artists[0]);
  return `/api/preview?${q}`;
}

const decoded = new Map<string, Promise<AudioBuffer | null>>();

/** The song's decoded preview, or null when there isn't one (the caller falls back). */
export function loadPreview(
  track: Pick<Track, 'isrc' | 'title' | 'artists'>,
): Promise<AudioBuffer | null> {
  const url = previewUrl(track);
  let p = decoded.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((bytes) => (bytes ? audio().ctx.decodeAudioData(bytes) : null))
      .catch(() => null);
    // Keep a few recent ones; forget failures so a later round can retry.
    void p.then((b) => {
      if (!b) decoded.delete(url);
    });
    decoded.set(url, p);
    if (decoded.size > 12) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}
