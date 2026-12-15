import { useSyncExternalStore } from 'react';

/**
 * What this browser's Spotify player gets: the full song, or only Spotify's short preview
 * (logged out, or a privacy browser hiding the spotify.com login from embedded players).
 * Unknown until the first song plays. Remembered for the tab, so a reload doesn't forget it.
 */
export type AudioMode = 'full' | 'preview' | null;

const KEY = 'aux:audio';
const listeners = new Set<() => void>();
let mode: AudioMode = read();

function read(): AudioMode {
  try {
    const v = sessionStorage.getItem(KEY);
    return v === 'full' || v === 'preview' ? v : null;
  } catch {
    return null;
  }
}

export function setAudioMode(next: Exclude<AudioMode, null>) {
  if (next === mode) return;
  mode = next;
  try {
    sessionStorage.setItem(KEY, next);
  } catch {
    // private mode: keep it in memory only
  }
  for (const l of listeners) l();
}

export function useAudioMode(): AudioMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mode,
    () => null,
  );
}
